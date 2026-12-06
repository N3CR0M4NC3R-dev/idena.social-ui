import { getAddressTxsWithIdenaIndexerApi, getTxEventsWithIdenaIndexerApi, type RpcClient } from './asyncUtils';
import { decodeModerationEvent, deriveModerationState, emptyModerationState, moderationConfig, normalizeHex, updateModerationSnapshot, type ModerationEvent, type ModerationState } from './moderation';
import { clearModerationCache, loadModerationCache, newModerationMeta, saveModerationMeta, saveModerationSync, type ModerationMeta, type PendingReport } from './moderationStore';

// Replays the moderation contract's events into the live moderation snapshot. The history comes from the indexer
// (syncModeration): a node can't list a contract's transactions without walking every block since the deploy. A
// contract with a history index (moderationConfig.historyIndex) lists the blocks its events are in, so when posts
// are found with RPC the history comes from the node instead (syncModerationFromNode): the contract's state and the
// blocks after it for visitors, every block for moderators. Either way, when posts are found
// with RPC, the block scanner already reads every transaction's receipt, so new moderation transactions are applied
// from those (applyScannedTransaction) and App stops polling once the replay has caught up.

type IndexerTx = { hash: string, type: string, from?: string, timestamp?: string, txReceipt?: { success: boolean, method?: string } };
type IndexerEvent = { eventName: string, data?: string[] };
// complete: false when a node replay has more of the history to read.
type SyncResult = { changed: boolean, error?: unknown, complete?: boolean };

const TXS_PAGE_LIMIT = 100;
const TXS_POLL_LIMIT = 10;
const EVENTS_LIMIT = 100; // banTransactions emits one event per transaction it bans, at most 100
const EPOCH_REFRESH_MS = 10 * 60 * 1000;
const EPOCH_REFRESH_AFTER_VALIDATION_MS = 60 * 1000;

// Only these methods' events are fetched, one request per transaction. Adding one needs a MODERATION_REPLAY_VERSION
// bump, so older caches are replayed.
const REPLAYED_METHODS = new Set(['ban', 'unban', 'banTransaction', 'banTransactions', 'unbanTransaction', 'vouch', 'withdrawVouch', 'revokeVouches']);
// Reports are cheap and anyone can send them, so their events never hold up the rest: the replay only notes each
// report transaction, and syncModerationReports fetches the events later, every report's for moderators and only
// your own for everyone else.
const REPORT_METHODS = new Set(['report', 'reportTransaction']);
const REPORTS_PER_SYNC = 20;

let events: ModerationEvent[] = [];
let meta: ModerationMeta | undefined;
let syncInFlight: Promise<SyncResult> | undefined;
let reportSyncInFlight: Promise<boolean> | undefined;
let epochRefreshInFlight: Promise<boolean> | undefined;
let epochFetchedAt = 0;
// Bumped when the cache is cleared, so a sync already in flight doesn't apply or save onto the cleared cache.
let generation = 0;
// Set when a save failed: the next save rewrites every event instead of adding the new ones.
let unsaved = false;

// Transactions confirmed from their receipts that the indexer hasn't listed yet: their events are applied on top of
// the replayed ones, so the app shows an action as soon as it's mined. Each is dropped when the indexer lists its
// transaction. One confirmed after a moderator's own call also expires after a few minutes, so a stray one can't
// outlast the replay; one the RPC block scanner read doesn't, since the indexer may no longer be polled.
type ConfirmedTransaction = { txHash: string, events: ModerationEvent[], confirmedAt: number, expires: boolean };
let confirmedTransactions: ConfirmedTransaction[] = [];
const CONFIRMED_TTL_MS = 3 * 60 * 1000;

// Scanned transactions come after every replayed one (the scanner reads new blocks only), in the order it read them.
const SCANNED_SEQ_BASE = 2 ** 50;
let scannedCount = 0;

type ReceiptEvent = { contract?: string, event: string, args?: string[] };

// Reading from a node: map entries per contract_iterateMap call, blocks per page of an index, pages per sync.
const ITERATE_LIMIT = 100;
const BLOCKS_PER_PAGE = 20;
const PAGES_PER_SYNC = 10;
const RECEIPTS_AT_ONCE = 20;
// The contract's h: and r: keys are block numbers with this many digits, zero-padded.
const BLOCK_KEY_DIGITS = 12;
// A node replay orders events by block, then by transaction: seq = height * BLOCK_SEQ + transaction index.
const BLOCK_SEQ = 10_000;
// The contract's state replayed as events (see stateEvents) has keys starting with this.
const STATE_KEY_PREFIX = 'state:';

// For a moderator's history replay: the contract's state, read from a node when the replay starts (and the head block
// then). Until the replay reaches that block, it stands in for the replayed events, so content is hidden from the first
// sync however long the history is.
let nodeState: { state: ModerationState, block: number } | undefined;

// The account you're logged in with, whose reports a visitor's state replay keeps (see keepOwnReports).
let ownReporter: string | undefined;

export const setOwnReporter = (address: string) => {
    ownReporter = address ? normalizeHex(address) : undefined;
};

const isReportEvent = (event: ModerationEvent): event is Extract<ModerationEvent, { name: 'report' | 'reportTransaction' }> =>
    event.name === 'report' || event.name === 'reportTransaction';

const applyState = () => {
    const confirmedEvents = confirmedTransactions.flatMap((confirmed) => confirmed.events);
    const replayed = deriveModerationState([...events, ...confirmedEvents]);
    // Reports are only events, so they come from the replay either way.
    const contract = nodeState ? { ...deriveModerationState(confirmedEvents, nodeState.state), reports: replayed.reports } : replayed;
    updateModerationSnapshot({ contract });
};

// The replayed events in chain order, then those confirmed or scanned since: the moderation log and vouches read them.
// The contract's state replayed as events isn't history, so it's left out.
export const getModerationEvents = () => [...events, ...confirmedTransactions.flatMap((confirmed) => confirmed.events)].filter((event) => !event.key.startsWith(STATE_KEY_PREFIX));

// Report transactions whose events haven't been fetched yet: the Reports tab says the queue is still loading.
export const getPendingReportCount = () => meta?.pendingReports?.length ?? 0;

const decodeReceiptEvents = (hash: string, receiptEvents: ReceiptEvent[], timestamp: number, seq: number) => {
    const contract = normalizeHex(moderationConfig!.contractAddress);
    return receiptEvents
        .map((event, eventIndex) => (!event.contract || normalizeHex(event.contract) === contract)
            ? decodeModerationEvent(event.event, event.args ?? [], { key: `${hash}:${eventIndex}`, txHash: hash, timestamp, seq, eventIndex })
            : undefined)
        .filter((event): event is ModerationEvent => !!event);
};

// Applies a mined moderation transaction's events (from its receipt, after a moderator's own call) until the indexer
// lists it.
export const applyConfirmedTransaction = (txHash: string, receiptEvents: ReceiptEvent[]) => {
    const hash = normalizeHex(txHash);
    if (!moderationConfig || events.some((event) => event.txHash === hash) || confirmedTransactions.some((confirmed) => confirmed.txHash === hash)) return;

    const decoded = decodeReceiptEvents(hash, receiptEvents, Math.floor(Date.now() / 1000), Number.MAX_SAFE_INTEGER);
    confirmedTransactions = [...confirmedTransactions, { txHash: hash, events: decoded, confirmedAt: Date.now(), expires: true }];
    applyState();
    keepOwnReports(decoded);
};

// A visitor's state replay reads no reports, so the reports sent from this browser are kept with the replayed events:
// the report sheet's "You reported this" still finds them after a reload. Another browser won't know about them.
const keepOwnReports = (decoded: ModerationEvent[]) => {
    if (meta?.source !== 'node' || meta.nodeMode !== 'state' || !ownReporter) return;

    const own = decoded.filter((event) => isReportEvent(event) && event.reporter === ownReporter);
    if (!own.length) return;

    events = [...events, ...own];
    meta = { ...meta, eventCount: events.length };
    pruneConfirmedTransactions();
    void save(own, false);
};

// A successful call to the moderation contract whose events the replay keeps.
export const isModerationContractCall = (contract?: string, method?: string) =>
    !!moderationConfig && !!contract && !!method && normalizeHex(contract) === normalizeHex(moderationConfig.contractAddress) && (REPLAYED_METHODS.has(method) || REPORT_METHODS.has(method));

// Applies a moderation transaction the RPC block scanner read, with its block's time, until the indexer lists it.
// Called for new blocks only, in chain order. Returns true when the state changed.
export const applyScannedTransaction = (txHash: string, timestamp: number, receiptEvents: ReceiptEvent[]) => {
    const hash = normalizeHex(txHash);
    if (!moderationConfig || events.some((event) => event.txHash === hash) || confirmedTransactions.some((confirmed) => confirmed.txHash === hash && !confirmed.expires)) return false;

    // A moderator's own transaction, confirmed after their call, is replaced: kept like the rest, in its place.
    const decoded = decodeReceiptEvents(hash, receiptEvents, timestamp, SCANNED_SEQ_BASE + scannedCount++);
    confirmedTransactions = [...confirmedTransactions.filter((confirmed) => confirmed.txHash !== hash), { txHash: hash, events: decoded, confirmedAt: Date.now(), expires: false }];
    applyState();
    keepOwnReports(decoded);
    return true;
};

// Drops confirmed transactions the indexer has listed, or that expired. Returns true when the state changed.
export const pruneConfirmedTransactions = () => {
    const listed = new Set(events.map((event) => event.txHash));
    const remaining = confirmedTransactions.filter((confirmed) => !listed.has(confirmed.txHash) && (!confirmed.expires || Date.now() - confirmed.confirmedAt < CONFIRMED_TTL_MS));
    if (remaining.length === confirmedTransactions.length) return false;

    confirmedTransactions = remaining;
    applyState();
    return true;
};

export const loadModeration = async () => {
    if (!moderationConfig) return;

    const cache = await loadModerationCache(normalizeHex(moderationConfig.contractAddress));
    events = cache.events;
    meta = cache.meta;
    updateModerationSnapshot({ contract: deriveModerationState(events), epoch: meta.epoch, nextValidation: meta.nextValidation });
};

const save = async (newEvents: ModerationEvent[], replaceAll: boolean) => {
    const rewrite = replaceAll || unsaved;
    unsaved = !(await saveModerationSync(rewrite ? events : newEvents, meta!, rewrite));
};

// Fetches the contract transactions the cache hasn't seen, newest first, and applies their events oldest first.
// Nothing is applied unless every page and event list arrived, so an interrupted sync simply runs again.
// changed is true when new events were applied. A call made while a sync runs gets that sync's result.
export const syncModeration = (indexerApiUrl: string): Promise<SyncResult> => {
    if (!moderationConfig || !meta) return Promise.resolve({ changed: false });

    syncInFlight ??= runSync(indexerApiUrl).finally(() => {
        syncInFlight = undefined;
    });

    return syncInFlight;
};

const runSync = async (indexerApiUrl: string): Promise<SyncResult> => {
    const syncGeneration = generation;
    const contractAddress = normalizeHex(moderationConfig!.contractAddress);
    // A cache replayed from a node numbers events differently: replay everything from the indexer.
    const fromNode = meta!.source === 'node';
    const head = fromNode ? undefined : meta!.headTxHash;
    const newTxs: IndexerTx[] = [];
    let continuationToken: string | undefined;
    let reachedHead = false;

    do {
        const limit = head && !continuationToken ? TXS_POLL_LIMIT : TXS_PAGE_LIMIT;
        const response = await getAddressTxsWithIdenaIndexerApi(indexerApiUrl, contractAddress, limit, continuationToken);
        if (response.error) return { changed: false, error: response.error };

        for (const tx of (response.result ?? []) as IndexerTx[]) {
            // The first page starts with mempool transactions, which have no timestamp or receipt yet. They're
            // picked up once mined; one must never become the head.
            if (!tx.timestamp || !tx.txReceipt) continue;

            if (normalizeHex(tx.hash) === head) {
                reachedHead = true;
                break;
            }
            newTxs.push(tx);
        }

        continuationToken = response.continuationToken;
    } while (!reachedHead && continuationToken);

    if (!newTxs.length) return { changed: false };

    // The last applied transaction is no longer listed: replay everything that is.
    const replaceAll = fromNode || (!!head && !reachedHead);
    const newestTxHash = normalizeHex(newTxs[0].hash);
    const newEvents: ModerationEvent[] = [];
    const newPendingReports: PendingReport[] = [];
    let seq = replaceAll ? 0 : meta!.nextSeq;

    for (const tx of newTxs.reverse()) {
        const method = tx.txReceipt?.method ?? '';
        const txHash = normalizeHex(tx.hash);
        const timestamp = Math.floor(new Date(tx.timestamp!).getTime() / 1000);

        // A callback that rejects an action still leaves success: true, but emits no event: the events are the truth.
        // A rejection inside the call fails the transaction, which is skipped.
        if (tx.type === 'CallContract' && tx.txReceipt?.success === true && REPLAYED_METHODS.has(method)) {
            const response = await getTxEventsWithIdenaIndexerApi(indexerApiUrl, txHash, EVENTS_LIMIT);
            if (response.error) return { changed: false, error: response.error };
            newEvents.push(...decodeEvents(response.result, { txHash, timestamp, seq }));
        } else if (tx.type === 'CallContract' && tx.txReceipt?.success === true && REPORT_METHODS.has(method)) {
            newPendingReports.push({ txHash, from: normalizeHex(tx.from ?? ''), timestamp, seq });
        }
        seq++;
    }

    if (syncGeneration !== generation) return { changed: false };

    // A replay that starts over drops the reports already fetched: their transactions are pending again.
    events = replaceAll ? newEvents : [...events, ...newEvents];
    meta = {
        ...meta!,
        headTxHash: newestTxHash,
        nextSeq: seq,
        eventCount: events.length,
        pendingReports: replaceAll ? newPendingReports : [...meta!.pendingReports ?? [], ...newPendingReports],
        source: undefined,
        nodeMode: undefined,
        historyNextBlock: undefined,
        reportsNextBlock: undefined,
        historyThrough: undefined,
    };
    nodeState = undefined;
    if (!pruneConfirmedTransactions()) applyState();
    await save(newEvents, replaceAll);

    return { changed: newEvents.length > 0 || newPendingReports.length > 0 || replaceAll };
};

// From a node, with a contract that has a history index. A visitor (fullHistory false) reads the contract's current
// state, then follows only the h: blocks after it: what's banned needs no history, and reports aren't read at all. A
// moderator (fullHistory true) replays every h: and r: block, for the moderation log, the reports queue and vouches;
// the contract's state stands in until the replay reaches it (nodeState). Each call reads at most PAGES_PER_SYNC pages
// of each index; complete is false when there's more. Nothing is applied unless every read succeeded. A call made
// while a sync runs gets that sync's result.
export const syncModerationFromNode = (rpcClient: RpcClient, fullHistory: boolean): Promise<SyncResult> => {
    if (!moderationConfig || !meta) return Promise.resolve({ changed: false });

    syncInFlight ??= runNodeSync(rpcClient, fullHistory).finally(() => {
        syncInFlight = undefined;
    });

    return syncInFlight;
};

const toHexKey = (key: string) => `0x${Array.from(new TextEncoder().encode(key), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;

const hasMore = (continuationToken: unknown) => typeof continuationToken === 'string' && continuationToken !== '' && continuationToken !== '0x';

type MapItem = { key: string, value: string };

// Every entry of one of the contract's maps, keys without the map prefix. undefined when a read failed.
const readContractMap = async (rpcClient: RpcClient, map: string, valueFormat: 'string' | 'hex') => {
    const items: MapItem[] = [];
    let token: string | null = null;

    do {
        const { result, error } = await rpcClient('contract_iterateMap', [moderationConfig!.contractAddress, map, token, 'string', valueFormat, ITERATE_LIMIT], true);
        if (error || !result) return undefined;
        items.push(...(result.items ?? []) as MapItem[]);
        const next: string | null = hasMore(result.continuationToken) ? result.continuationToken : null;
        // A node that hands back the token it was given would never finish.
        if (next && next === token) return undefined;
        token = next;
    } while (token);

    return items;
};

const parseJson = (value: string) => {
    try {
        return JSON.parse(value) as Record<string, unknown>;
    } catch {
        return undefined;
    }
};

// The contract's current state from its maps (see its README, "Reading state"): bans (b:, with since and bannedAt),
// transaction bans (t:, which don't store when they were made: bannedAt 0) and vouchers (m:, address lists). Reports
// are only events.
export const moderationStateFromMaps = (bans: MapItem[], transactionBans: MapItem[], vouchers: MapItem[]): ModerationState => {
    const state = emptyModerationState();

    for (const { key, value } of bans) {
        const ban = parseJson(value);
        if (typeof ban?.moderator !== 'string' || !ban.moderator) continue;
        state.addressBans.set(normalizeHex(key), {
            moderator: normalizeHex(ban.moderator),
            epoch: Number(ban.epoch) || 0,
            permanent: ban.permanent === true,
            endEpoch: Number(ban.endEpoch) || 0,
            reason: typeof ban.reason === 'string' ? ban.reason : '',
            since: Number(ban.since) || 0,
            bannedAt: Number(ban.bannedAt) || 0,
        });
    }

    for (const { key, value } of transactionBans) {
        const ban = parseJson(value);
        if (typeof ban?.moderator !== 'string' || !ban.moderator) continue;
        state.transactionBans.set(normalizeHex(key), { moderator: normalizeHex(ban.moderator), epoch: Number(ban.epoch) || 0, reason: typeof ban.reason === 'string' ? ban.reason : '', bannedAt: 0 });
    }

    for (const { key, value } of vouchers) {
        const list = (value.startsWith('0x') ? value.slice(2) : value).match(/.{40}/g)?.map((address) => `0x${address.toLowerCase()}`) ?? [];
        if (list.length) state.vouchers.set(normalizeHex(key), new Set(list));
    }

    return state;
};

const readModerationStateFromNode = async (rpcClient: RpcClient) => {
    const [bans, transactionBans, vouchers] = await Promise.all([
        readContractMap(rpcClient, 'b:', 'string'),
        readContractMap(rpcClient, 't:', 'string'),
        readContractMap(rpcClient, 'm:', 'hex'),
    ]);
    return bans && transactionBans && vouchers ? moderationStateFromMaps(bans, transactionBans, vouchers) : undefined;
};

// The contract's state as events, ordered before every replayed one (seq from 0), so that newer blocks apply on top of
// it. A ban keeps when it started (since).
const stateEvents = (state: ModerationState): ModerationEvent[] => {
    let seq = 0;
    const order = (key: string, timestamp: number) => ({ key: STATE_KEY_PREFIX + key, txHash: '', timestamp, seq: seq++, eventIndex: 0 });

    return [
        ...[...state.addressBans].map(([address, ban]): ModerationEvent => ({ ...order(`b:${address}`, ban.bannedAt), name: 'ban', address, moderator: ban.moderator, epoch: ban.epoch, permanent: ban.permanent, endEpoch: ban.endEpoch, reason: ban.reason, since: ban.since })),
        ...[...state.transactionBans].map(([hash, ban]): ModerationEvent => ({ ...order(`t:${hash}`, ban.bannedAt), name: 'banTransaction', hash, moderator: ban.moderator, epoch: ban.epoch, reason: ban.reason })),
        ...[...state.vouchers].flatMap(([address, addressVouchers]) => [...addressVouchers].map((voucher, index): ModerationEvent => ({ ...order(`m:${address}:${voucher}`, 0), name: 'vouch', address, voucher, count: index + 1 }))),
    ];
};

// The moderation contract's events in one block, in chain order, from its transactions' receipts. undefined when a
// read failed.
const readBlockEvents = async (rpcClient: RpcClient, height: number) => {
    const { result: block, error } = await rpcClient('bcn_blockAt', [height], true);
    if (error || !block) return undefined;

    const hashes: string[] = block.transactions ?? [];
    const blockEvents: ModerationEvent[] = [];

    for (let start = 0; start < hashes.length; start += RECEIPTS_AT_ONCE) {
        const receipts = await Promise.all(hashes.slice(start, start + RECEIPTS_AT_ONCE).map((hash) => rpcClient('bcn_txReceipt', [hash], true)));
        if (receipts.some((receipt) => receipt.error)) return undefined;

        receipts.forEach(({ result: receipt }, offset) => {
            const txIndex = start + offset;
            if (receipt?.success === true && isModerationContractCall(receipt.contract, receipt.method)) {
                blockEvents.push(...decodeReceiptEvents(normalizeHex(hashes[txIndex]), receipt.events ?? [], block.timestamp, height * BLOCK_SEQ + txIndex));
            }
        });
    }

    return blockEvents;
};

// Reads the blocks one of the contract's indexes lists (h:, or r: for reports) from `startBlock`, at most
// PAGES_PER_SYNC pages, and the events of the kind it indexes from their receipts: a block can be in both. undefined
// when a read failed.
const readIndex = async (rpcClient: RpcClient, map: 'h:' | 'r:', startBlock: number) => {
    const reports = map === 'r:';
    const indexEvents: ModerationEvent[] = [];
    let nextBlock = startBlock;

    for (let page = 0; page < PAGES_PER_SYNC; page++) {
        // contract_iterateMap starts at the continuation token, a whole key: the map's prefix and the padded block number.
        const token = nextBlock ? toHexKey(`${map}${String(nextBlock).padStart(BLOCK_KEY_DIGITS, '0')}`) : null;
        const { result, error } = await rpcClient('contract_iterateMap', [moderationConfig!.contractAddress, map, token, 'string', 'hex', BLOCKS_PER_PAGE], true);
        if (error || !result) return undefined;

        const blocks = ((result.items ?? []) as MapItem[]).map((item) => Number(item.key)).filter((height) => Number.isSafeInteger(height) && height >= nextBlock);
        for (const height of blocks) {
            const blockEvents = await readBlockEvents(rpcClient, height);
            if (!blockEvents) return undefined;
            indexEvents.push(...blockEvents.filter((event) => isReportEvent(event) === reports));
        }

        if (blocks.length) nextBlock = blocks[blocks.length - 1] + 1;
        if (!hasMore(result.continuationToken)) return { events: indexEvents, nextBlock, complete: true };
    }

    return { events: indexEvents, nextBlock, complete: false };
};

// Whether a history replay has read every h: entry up to `block`.
const replayReaches = (block: number) => (meta!.historyNextBlock ?? 0) > block || (meta!.historyThrough ?? -1) >= block;

const runNodeSync = async (rpcClient: RpcClient, fullHistory: boolean): Promise<SyncResult> => {
    const syncGeneration = generation;
    const contractAddress = normalizeHex(moderationConfig!.contractAddress);
    const nodeFailed = { changed: false, error: 'node did not answer' };
    // A history replay also serves a visitor, but a state replay can't serve a moderator, and a cache replayed from the
    // indexer numbers events differently: those start over.
    const cachedMode = meta!.source === 'node' ? meta!.nodeMode ?? 'history' : undefined;
    const mode = fullHistory || cachedMode === 'history' ? 'history' : 'state';
    const fresh = cachedMode !== mode;

    const { result: head, error: headError } = await rpcClient('bcn_lastBlock', [], true);
    if (headError || typeof head?.height !== 'number') return { changed: false, error: headError ?? 'no head block' };

    let stateReplay: ModerationEvent[] = [];
    if (fresh && mode === 'state') {
        const state = await readModerationStateFromNode(rpcClient);
        if (!state) return nodeFailed;
        stateReplay = stateEvents(state);
    } else if (fresh && !nodeState) {
        const state = await readModerationStateFromNode(rpcClient);
        if (!state) return nodeFailed;
        if (syncGeneration !== generation) return { changed: false };
        nodeState = { state, block: head.height };
        applyState();
    }

    // A state replay only needs the blocks after the state was read.
    const historyStart = !fresh ? meta!.historyNextBlock ?? 0 : mode === 'state' ? head.height + 1 : 0;
    const history = await readIndex(rpcClient, 'h:', historyStart);
    if (!history) return nodeFailed;
    const reports = mode === 'history' ? await readIndex(rpcClient, 'r:', fresh ? 0 : meta!.reportsNextBlock ?? 0) : { events: [], nextBlock: undefined, complete: true };
    if (!reports) return nodeFailed;

    if (syncGeneration !== generation) return { changed: false };

    const previous = meta!;
    const newEvents = [...stateReplay, ...history.events, ...reports.events];
    events = fresh ? newEvents : [...events, ...newEvents];
    meta = {
        ...(fresh ? newModerationMeta(contractAddress) : previous),
        epoch: previous.epoch,
        nextValidation: previous.nextValidation,
        eventCount: events.length,
        source: 'node',
        nodeMode: mode,
        historyNextBlock: history.nextBlock,
        reportsNextBlock: reports.nextBlock,
        historyThrough: history.complete ? head.height : fresh ? undefined : previous.historyThrough,
    };
    if (mode === 'state' || (nodeState && replayReaches(nodeState.block))) nodeState = undefined;
    if (!pruneConfirmedTransactions()) applyState();

    if (fresh || newEvents.length || meta.historyNextBlock !== previous.historyNextBlock || meta.reportsNextBlock !== previous.reportsNextBlock || meta.historyThrough !== previous.historyThrough) {
        await save(newEvents, fresh);
    }

    return { changed: fresh || newEvents.length > 0, complete: history.complete && reports.complete };
};

const decodeEvents = (result: unknown, { txHash, timestamp, seq }: Pick<PendingReport, 'txHash' | 'timestamp' | 'seq'>) =>
    ((result ?? []) as IndexerEvent[])
        .map((event, eventIndex) => decodeModerationEvent(event.eventName, event.data ?? [], { key: `${txHash}:${eventIndex}`, txHash, timestamp, seq, eventIndex }))
        .filter((event): event is ModerationEvent => !!event);

// Fetches the events of report transactions the replay noted, oldest first, at most REPORTS_PER_SYNC per call: all of
// them when allReports (moderators), otherwise only those `reporter` sent, for "You reported this". Returns true when
// reports were added. A call made while one runs gets its result.
export const syncModerationReports = (indexerApiUrl: string, reporter: string, allReports: boolean): Promise<boolean> => {
    if (!moderationConfig || !meta) return Promise.resolve(false);

    reportSyncInFlight ??= runReportSync(indexerApiUrl, normalizeHex(reporter), allReports).finally(() => {
        reportSyncInFlight = undefined;
    });

    return reportSyncInFlight;
};

const runReportSync = async (indexerApiUrl: string, reporter: string, allReports: boolean) => {
    const syncGeneration = generation;
    const due = (meta!.pendingReports ?? []).filter((pending) => allReports || pending.from === reporter).slice(0, REPORTS_PER_SYNC);
    const fetched = new Map<string, unknown>();

    for (const pending of due) {
        const response = await getTxEventsWithIdenaIndexerApi(indexerApiUrl, pending.txHash, EVENTS_LIMIT);
        // Keep what arrived: the rest waits for the next call.
        if (response.error) break;
        fetched.set(pending.txHash, response.result);
    }

    if (!fetched.size || syncGeneration !== generation) return false;

    // Applied to the state as it is now: a sync may have run meanwhile, and one that started over renumbered the
    // pending transactions.
    const pendingReports = meta!.pendingReports ?? [];
    const newEvents = pendingReports.filter((pending) => fetched.has(pending.txHash)).flatMap((pending) => decodeEvents(fetched.get(pending.txHash), pending));
    events = [...events, ...newEvents];
    meta = { ...meta!, eventCount: events.length, pendingReports: pendingReports.filter((pending) => !fetched.has(pending.txHash)) };
    if (!pruneConfirmedTransactions()) applyState();
    await save(newEvents, false);

    return true;
};

// Keeps the current epoch, which decides when address bans expire. Refreshes every 10 minutes, and every minute
// once the next validation is due. Returns true when the epoch or the next validation time changed. A call made
// while a refresh runs gets that refresh's result.
export const refreshModerationEpoch = (rpcClient: RpcClient): Promise<boolean> => {
    if (!moderationConfig || !meta) return Promise.resolve(false);

    epochRefreshInFlight ??= runEpochRefresh(rpcClient).finally(() => {
        epochRefreshInFlight = undefined;
    });

    return epochRefreshInFlight;
};

const runEpochRefresh = async (rpcClient: RpcClient) => {
    const now = Date.now();
    const validationDue = meta!.nextValidation !== undefined && now >= meta!.nextValidation;
    if (now - epochFetchedAt < (validationDue ? EPOCH_REFRESH_AFTER_VALIDATION_MS : EPOCH_REFRESH_MS)) return false;

    const refreshGeneration = generation;
    const { result } = await rpcClient('dna_epoch', [], true);
    if (typeof result?.epoch !== 'number' || refreshGeneration !== generation) return false;

    epochFetchedAt = now;
    const nextValidation = result.nextValidation ? new Date(result.nextValidation).getTime() : undefined;
    if (result.epoch === meta!.epoch && nextValidation === meta!.nextValidation) return false;

    meta = { ...meta!, epoch: result.epoch, nextValidation };
    updateModerationSnapshot({ epoch: result.epoch, nextValidation });

    if (unsaved) {
        await save([], true);
    } else {
        await saveModerationMeta(meta);
    }

    return true;
};

// Settings' "clear cached content": forget the replay so the next sync replays the contract from its first
// transaction. The current bans stay in effect until then, so nothing hidden flashes up.
export const clearModeration = async () => {
    generation++;

    if (moderationConfig) {
        events = [];
        meta = newModerationMeta(normalizeHex(moderationConfig.contractAddress));
        nodeState = undefined;
        epochFetchedAt = 0;
        unsaved = false;
    }

    await clearModerationCache();
};
