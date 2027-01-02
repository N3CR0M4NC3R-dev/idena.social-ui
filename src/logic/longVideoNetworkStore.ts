import Decimal from 'decimal.js';
import { storeCidToIpfs, type RpcClient } from './asyncUtils';
import type { LongVideoList, LongVideoPiece } from './longVideo';
import { fetchPieceWithRetries, type FetchPiece } from './longVideoPlayer';
import { getMostNeeded } from './postCost';
import { recheckSentNonces, type TxSigner } from './signedTx';
import { estimateStoreFee, sendStoreTx } from './storeFile';
import { DROPPED_TX, estimateStoreSeconds, getFeePerGas, NODE_STOPPED, waitForStoreRoom, waitUntilMined, type UnminedPiece } from './storePacing';

// A long video posted without network storage (hosted: 'poster', longVideo.ts) plays only while some node keeps its
// pieces. Anyone logged in with a key or their node can store it on the network later: a storeToIpfs transaction holds
// only a CID and a size, both in piece 1, and nodes check nothing else. Once one is mined, about 20% of nodes load that
// CID, up to that size, from whichever node has it, so each piece is loaded through the node in use first: that checks
// it can still be had (none is paid for otherwise), and leaves a copy on that node for the others to load. Pieces are
// sent a few per block, as when posting (storePacing.ts). Who stored a video isn't tracked, and whether someone did
// can't be told, so the modal says someone may have. Storing it again still adds copies: each transaction has every node
// that processes it load the CID with a fresh 20% chance.

// Piece 1 first, then the others.
export const getNetworkStorePieces = (firstCid: string, firstSize: number, list: LongVideoList): LongVideoPiece[] =>
    [{ cid: firstCid, size: firstSize }, ...list.pieces];

export type NetworkStoreQuote = {
    // How many pieces are left to store.
    pieces: number,
    total: Decimal,
    // What the balance must hold for every transaction to be taken (getMostNeeded).
    most: Decimal,
    balance: Decimal,
    seconds: number,
};

// What storing pieces[startAt] on costs, without sending anything. Pieces of one size cost the same, so each size is
// estimated once.
export const quoteNetworkStore = async (rpcClient: RpcClient, from: string, pieces: LongVideoPiece[], startAt = 0): Promise<NetworkStoreQuote> => {
    const sizes = pieces.slice(startAt).map((piece) => piece.size);
    const feeBySize = new Map<number, Decimal>();

    for (const size of new Set(sizes)) {
        feeBySize.set(size, await estimateStoreFee(rpcClient, from, size));
    }

    const fees = sizes.map((size) => feeBySize.get(size)!);
    const { result: balance } = await rpcClient('dna_getBalance', [from], true);

    if (balance?.balance === undefined || balance?.balance === null) {
        throw new Error('The node did not give your balance.');
    }

    return {
        pieces: sizes.length,
        total: fees.reduce((sum, fee) => sum.add(fee), new Decimal(0)),
        most: getMostNeeded(fees, new Decimal(0), new Decimal(0), true),
        balance: new Decimal(balance.balance),
        seconds: estimateStoreSeconds(sizes.length),
    };
};

// txHash: the transaction's, when this browser signed it. maybeSent: its answer was lost, and storing the piece again
// looks for it first (sendStoreTx).
export type StorePiece = (piece: LongVideoPiece) => Promise<{ error?: string, txHash?: string, maybeSent?: boolean }>;

// How each piece is paid for. Logged in with your node, the node signs (dna_storeToIpfs loads the CID, which it just
// did, and gives the size). Nothing is pinned: keeping a copy is a choice of its own (longVideoKeepCopy.ts). Logged in
// with a key, this browser signs, with twice the fee as max fee, as a node does. Logged in with an address, each piece
// would have to be signed in the Idena Web App: undefined.
export const getStorePiece = (rpcClient: RpcClient, address: string, signer: TxSigner): StorePiece | undefined => {
    if (signer.loginMethod === 'rpc') {
        return async (piece) => ({ error: (await storeCidToIpfs(rpcClient, piece.cid, address)).error });
    }

    if (signer.loginMethod === 'key') {
        return (piece) => sendStoreTx(rpcClient, address, signer.unlockKey, piece);
    }

    return undefined;
};

export type StorePiecesResult = { done: number, error?: string, stopped?: boolean };

// Loads and pays for pieces[startAt] on, one after another: each one loaded (the node in use keeps it a while), then,
// once there's room (storePacing.ts), paid for. Stops at the first piece that can't be loaded or isn't taken, or once
// stopped() says so; done is how many pieces are stored by then, so going on later starts there. When this browser signs
// (unmined then holds the pieces not in a block yet), it ends once every piece is in a block, or stops at one whose
// transaction was dropped: waitForRoom and waitForMined give its index.
export const storePieces = async ({ pieces, startAt, unmined = [], fetchPiece, storePiece, waitForRoom, waitForMined, onProgress, stopped }: {
    pieces: LongVideoPiece[],
    startAt: number,
    unmined?: UnminedPiece[],
    fetchPiece: FetchPiece,
    storePiece: StorePiece,
    waitForRoom: () => Promise<number | undefined>,
    waitForMined: () => Promise<number | undefined>,
    onProgress: (done: number) => void,
    stopped: () => boolean,
}): Promise<StorePiecesResult> => {
    const dropped = (index: number) => {
        recheckSentNonces();

        return { done: index, error: `Piece ${index + 1}'s ${DROPPED_TX}` };
    };

    for (let index = startAt; index < pieces.length; index++) {
        onProgress(index);

        if (stopped()) return { done: index, stopped: true };

        try {
            await fetchPieceWithRetries(fetchPiece, pieces[index].cid, pieces[index].size);
        } catch {
            return { done: index, error: `Piece ${index + 1} could not be loaded, so it wasn't paid for. The nodes keeping it may be offline` };
        }

        try {
            const droppedIndex = await waitForRoom();

            if (droppedIndex !== undefined) return dropped(droppedIndex);
        } catch {
            return { done: index, error: NODE_STOPPED };
        }

        if (stopped()) return { done: index, stopped: true };

        const { error, txHash, maybeSent } = await storePiece(pieces[index]);

        if (maybeSent) return { done: index, error: `Piece ${index + 1} may have been paid for: the node did not answer. Storing the rest looks for it first` };

        // The node's words for a CID it couldn't load, wherever from.
        const reason = error?.includes('cannot read ipfs content') ? 'your node could not load it' : error?.replace(/\.$/, '');

        if (error) return { done: index, error: `Piece ${index + 1} wasn't taken: ${reason}` };

        if (txHash) unmined.push({ index, txHash });
    }

    onProgress(pieces.length);

    try {
        const droppedIndex = await waitForMined();

        if (droppedIndex !== undefined) return dropped(droppedIndex);
    } catch {
        return { done: pieces.length, error: `${NODE_STOPPED} before the last ones were in a block` };
    }

    return { done: pieces.length };
};

// Storing a video, kept by piece 1's CID for the whole visit, so that it carries on, and shows, wherever the video is.
export type NetworkStoreJob = {
    state: 'storing' | 'stored' | 'stopped' | 'failed',
    done: number,
    total: number,
    stopRequested?: boolean,
    error?: string,
};

const jobs = new Map<string, NetworkStoreJob>();
// The pieces each job sent that aren't in a block yet, for when it goes on after stopping.
const unminedByJob = new Map<string, UnminedPiece[]>();
const listeners = new Set<() => void>();

export const subscribeNetworkStoreJobs = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

export const getNetworkStoreJob = (firstCid: string) => jobs.get(firstCid);

// A reload would forget which pieces are paid for.
export const isStoringOnNetwork = () => [...jobs.values()].some(({ state }) => state === 'storing');

const setJob = (firstCid: string, job: NetworkStoreJob) => {
    jobs.set(firstCid, job);
    listeners.forEach((listener) => listener());
};

// The rest of the current piece is still paid for, if it's already on its way.
export const stopNetworkStore = (firstCid: string) => {
    const job = jobs.get(firstCid);

    if (job?.state === 'storing') setJob(firstCid, { ...job, stopRequested: true });
};

// Stores the video's pieces, going on from where a stopped or failed attempt got to.
export const runNetworkStore = async ({ firstCid, pieces, rpcClient, address, storePiece, fetchPiece, wait }: {
    firstCid: string,
    pieces: LongVideoPiece[],
    rpcClient: RpcClient,
    address: string,
    storePiece: StorePiece,
    fetchPiece: FetchPiece,
    wait?: (ms: number) => Promise<void>,
}) => {
    const earlier = jobs.get(firstCid);

    if (earlier?.state === 'storing' || earlier?.state === 'stored') return;

    const startAt = earlier?.done ?? 0;
    const total = pieces.length;

    const unmined = unminedByJob.get(firstCid) ?? [];

    unminedByJob.set(firstCid, unmined);
    setJob(firstCid, { state: 'storing', done: startAt, total });

    let result: StorePiecesResult;

    try {
        const startFeePerGas = await getFeePerGas(rpcClient);

        result = await storePieces({
            pieces,
            startAt,
            unmined,
            fetchPiece,
            storePiece,
            waitForRoom: () => waitForStoreRoom(rpcClient, address, startFeePerGas, { unmined, wait }),
            waitForMined: () => waitUntilMined(rpcClient, unmined, wait),
            onProgress: (done) => setJob(firstCid, { ...jobs.get(firstCid)!, done }),
            stopped: () => !!jobs.get(firstCid)?.stopRequested,
        });
    } catch {
        result = { done: jobs.get(firstCid)?.done ?? startAt, error: NODE_STOPPED };
    }

    setJob(firstCid, {
        state: result.error ? 'failed' : result.stopped ? 'stopped' : 'stored',
        done: result.done,
        total,
        error: result.error,
    });
};

// For tests.
export const resetNetworkStoreJobs = () => {
    jobs.clear();
    unminedByJob.clear();
};
