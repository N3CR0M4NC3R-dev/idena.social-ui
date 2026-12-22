import { toHexString } from 'idena-sdk-js-lite';
import { discussPrefix, thisChannelId } from '../App.exports';
import { CONTRACT_ADDRESS, contractMethods, findEvent, findIdentityEvent, lowerAddress, readId, readIdentityDetails, readIndexerEvents, readPostContent, readPostIdText, readRpcTxPayload, readText, type ContractEvent } from '../logic/contract';
import { readPostPlace } from '../logic/contractScan';
import { isAddressBanned, getTransactionBan, moderationConfig } from '../logic/moderation';
import { isStoredBanActive, readModerationMap } from '../logic/moderationActions';
import { MAX_POST_MEDIA_ITEMS } from '../logic/media';
import { getTopicFromChannelId } from '../logic/topics';
import { LookupFailedError, type Sources } from './sources';

// Finds one post from its id. The app gets a post by scanning blocks; a server answering a crawler can't. The indexer
// lists the contract's latest transactions, where a post that was just shared usually is. For an older one, the contract
// says who made it, and the indexer lists that account's transactions.

const contract = CONTRACT_ADDRESS.toLowerCase();

const POST_ID_REGEX = /^[1-9]\d{0,18}$/;
const TXS_PER_PAGE = 100;
const MAX_PAGES = 30;
// How many of a page's posts are looked at first, together.
const FIRST_PROBES = 4;
const MAX_REMEMBERED_TXS = 1000;

export type PostMediaItem = { media: string, mediaType: string };
export type FoundPost = { postId: string, poster: string, isHuman: boolean, topic?: string, message: string, media: PostMediaItem[] };

type IndexerTx = { hash: string, to?: string, txReceipt?: { method?: string, success?: boolean } };
type PostTx = { txHash: string, events: ContractEvent[] };

export const isPostId = (postId: string) => POST_ID_REGEX.test(postId);

const isNil = (error: unknown) => String((error as { message?: unknown } | undefined)?.message ?? '').includes('data is nil');

// The post's poster, or undefined when there's no such post, which includes deleted ones.
export const readPoster = async ({ rpcClient }: Sources, postId: string) => {
    const key = new Uint8Array(8);
    new DataView(key.buffer).setBigUint64(0, BigInt(postId), true);

    const { result, error } = await rpcClient('contract_readMap', [contract, 'p:', toHexString(key, true), 'hex']);
    if (isNil(error)) return;

    const poster = lowerAddress(result);
    if (!poster) throw new LookupFailedError('node: the post\'s poster');
    return poster;
};

const parseStoredBan = (json: string) => {
    try {
        return JSON.parse(json);
    } catch {
        return;
    }
};

// Whether moderators, or this UI's own list, banned the account. Throws when the contract can't be read, so that nobody
// is shown by mistake.
export const isAccountHidden = async ({ rpcClient }: Sources, address: string) => {
    if (isAddressBanned(address)) return true;
    if (!moderationConfig) return false;

    const json = await readModerationMap(rpcClient, 'b:', address);
    if (json === undefined) throw new LookupFailedError('node: the account\'s ban');
    if (!json) return false;

    const ban = parseStoredBan(json);
    if (!ban || ban.permanent) return true;

    // As in the app, a ban counts while the epoch isn't known.
    const { result } = await rpcClient('dna_epoch', []);
    return typeof result?.epoch === 'number' ? isStoredBanActive(ban, result.epoch) : true;
};

const isTransactionHidden = async ({ rpcClient }: Sources, txHash: string) => {
    if (getTransactionBan(txHash)) return true;
    if (!moderationConfig) return false;

    const json = await readModerationMap(rpcClient, 't:', txHash);
    if (json === undefined) throw new LookupFailedError('node: the post\'s ban');
    return !!json;
};

const readEvents = async ({ getFromIndexer }: Sources, txHash: string) =>
    readIndexerEvents((await getFromIndexer(`/api/Transaction/${txHash}/Events?limit=10`)).result);

type Probe = { place: number, txHash: string, events: ContractEvent[], id: bigint };

// Evenly spread places, both ends included.
const spreadOver = (length: number) => [...new Set(Array.from({ length: FIRST_PROBES }, (_, index) => Math.round(index * (length - 1) / (FIRST_PROBES - 1))))];

// Where the post is by its id's distance from its neighbours', which is exact in the contract's own list: its posts' ids
// have no gaps. The middle too, so that each round leaves at most half when they do.
const placesBetween = (newer: Probe, older: Probe, postId: bigint) => {
    const likely = newer.place + Math.round((older.place - newer.place) * Number(newer.id - postId) / Number(newer.id - older.id));
    const middle = Math.floor((newer.place + older.place) / 2);

    return [...new Set([likely - 1, likely, likely + 1, middle])].filter((place) => place > newer.place && place < older.place).sort((a, b) => a - b);
};

// txs: posts, newest first, so their ids go down. 'older' when the post comes after them all.
const findInPage = async (sources: Sources, txs: IndexerTx[], postId: bigint): Promise<PostTx | 'older' | undefined> => {
    let places = spreadOver(txs.length);
    let newer: Probe | undefined;
    let older: Probe | undefined;

    while (places.length) {
        const probes = await Promise.all(places.map(async (place): Promise<Probe> => {
            const txHash = txs[place].hash;
            const events = await readEvents(sources, txHash);
            const id = readId(findEvent(events, contractMethods.makePost)?.args[1]);
            if (!id) throw new LookupFailedError(`indexer: no events for ${txHash}`);
            return { place, txHash, events, id: BigInt(id) };
        }));

        const found = probes.find(({ id }) => id === postId);
        if (found) return { txHash: found.txHash, events: found.events };

        newer = probes.filter(({ id }) => id > postId).at(-1) ?? newer;
        older = probes.find(({ id }) => id < postId) ?? older;
        if (!newer) return;
        if (!older) return 'older';

        places = placesBetween(newer, older, postId);
    }
};

// Which transaction made a post never changes, so it's remembered while the server runs: the picture is asked for right
// after the page. Whether the post still shows is checked every time.
const rememberedTxs = new Map<string, PostTx>();

// Looks through an address's transactions: the poster's, or the contract's own.
const findInTxsOf = async (sources: Sources, address: string, postId: string, maxPages: number) => {
    let continuationToken: string | undefined;

    for (let page = 0; page < maxPages; page++) {
        const params = new URLSearchParams({ limit: String(TXS_PER_PAGE), ...(continuationToken && { continuationToken }) });
        const response = await sources.getFromIndexer(`/api/Address/${address}/Txs?${params}`);
        const txs: IndexerTx[] = Array.isArray(response.result) ? response.result : [];
        const posts = txs.filter(({ to, txReceipt }) => to?.toLowerCase() === contract && txReceipt?.method === contractMethods.makePost && txReceipt.success);

        const found = posts.length ? await findInPage(sources, posts, BigInt(postId)) : 'older';
        if (found !== 'older') return found;

        continuationToken = response.continuationToken;
        if (!continuationToken) return;
    }
};

const findPostTx = async (sources: Sources, postId: string, posterPromise: Promise<string | undefined>) => {
    const remembered = rememberedTxs.get(postId);
    if (remembered) return remembered;

    let found = await findInTxsOf(sources, contract, postId, 1);

    if (!found) {
        const poster = await posterPromise;
        if (!poster) return;
        found = await findInTxsOf(sources, poster, postId, MAX_PAGES);
    }

    if (found) {
        if (rememberedTxs.size >= MAX_REMEMBERED_TXS) rememberedTxs.clear();
        rememberedTxs.set(postId, found);
    }
    return found;
};

export const forgetRememberedTxs = () => rememberedTxs.clear();

// A post as the app would show it, or undefined when it wouldn't: deleted, hidden, by a banned account, or not one of
// the app's. Throws LookupFailedError when that can't be found out.
export const findPost = async (sources: Sources, postId: string, posterPromise = readPoster(sources, postId)): Promise<FoundPost | undefined> => {
    const [ poster, accountHidden, postTx ] = await Promise.all([
        posterPromise,
        posterPromise.then((address) => !!address && isAccountHidden(sources, address)),
        findPostTx(sources, postId, posterPromise),
    ]);
    if (!poster || accountHidden) return;
    // The contract knows the post, so the indexer is behind, or it's too far back.
    if (!postTx) throw new LookupFailedError(`indexer: post ${postId} not found`);

    const { txHash, events } = postTx;

    const event = findEvent(events, contractMethods.makePost);
    const channelId = readText(event?.args[2]);
    const replyToPostId = readPostIdText(event?.args[3]);
    if (channelId === undefined || replyToPostId === undefined) return;
    if (!readPostPlace(postId, channelId, replyToPostId, thisChannelId, discussPrefix)) return;

    const [ transactionHidden, { result: tx, error } ] = await Promise.all([isTransactionHidden(sources, txHash), sources.rpcClient('bcn_transaction', [txHash])]);
    if (transactionHidden) return;

    const args = error ? undefined : readRpcTxPayload(tx, { txHash, contract, method: contractMethods.makePost, sender: poster });
    const content = readPostContent(args?.[0]);
    if (!content) throw new LookupFailedError(`node: post ${postId}'s content`);

    return {
        postId,
        poster,
        isHuman: readIdentityDetails(findIdentityEvent(events, poster)).state === 'Human',
        topic: getTopicFromChannelId(channelId),
        message: content.message,
        media: content.media.map((media, index) => ({ media, mediaType: content.mediaType[index] })).filter(({ media }) => media).slice(0, MAX_POST_MEDIA_ITEMS),
    };
};
