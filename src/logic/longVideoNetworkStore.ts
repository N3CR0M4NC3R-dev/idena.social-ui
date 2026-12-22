import Decimal from 'decimal.js';
import { StoreToIpfsAttachment, transactionType } from 'idena-sdk-js-lite';
import { storeCidToIpfs, type RpcClient } from './asyncUtils';
import { PLACEHOLDER_CID, type LongVideoList, type LongVideoPiece } from './longVideo';
import { fetchPieceWithRetries, type FetchPiece } from './longVideoPlayer';
import { cidToBytes, getMostNeeded } from './postCost';
import { estimateTxFee, sendSignedTx, type TxFields, type TxSigner } from './signedTx';
import { estimateStoreSeconds, getFeePerGas, waitForStoreRoom } from './storePacing';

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

const getStoreTxFields = (piece: LongVideoPiece): TxFields => ({
    type: transactionType.StoreToIpfsTx,
    // No recipient.
    to: '',
    amount: new Decimal(0),
    payload: new StoreToIpfsAttachment({ cid: cidToBytes(piece.cid), size: piece.size }).toBytes(),
});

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
        feeBySize.set(size, await estimateTxFee(rpcClient, from, getStoreTxFields({ cid: PLACEHOLDER_CID, size })));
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

export type StorePiece = (piece: LongVideoPiece) => Promise<{ error?: string }>;

// How each piece is paid for. Logged in with your node, the node signs (dna_storeToIpfs loads the CID, which it just
// did, and gives the size). Nothing is pinned: keeping a copy is a choice of its own (longVideoKeepCopy.ts). Logged in
// with a key, this browser signs, with twice the fee as max fee, as a node does. Logged in with an address, each piece
// would have to be signed in the Idena Web App: undefined.
export const getStorePiece = (rpcClient: RpcClient, address: string, signer: TxSigner): StorePiece | undefined => {
    if (signer.loginMethod === 'rpc') {
        return (piece) => storeCidToIpfs(rpcClient, piece.cid, address);
    }

    if (signer.loginMethod === 'key') {
        return async (piece) => {
            const fields = getStoreTxFields(piece);
            const fee = await estimateTxFee(rpcClient, address, fields);

            return sendSignedTx(rpcClient, address, signer.unlockKey, fields, fee.mul(2));
        };
    }

    return undefined;
};

export type StorePiecesResult = { done: number, error?: string, stopped?: boolean };

// Loads and pays for pieces[startAt] on, one after another: each one loaded (the node in use keeps it a while), then,
// once there's room (storePacing.ts), paid for. Stops at the first piece that can't be loaded or isn't taken, or once
// stopped() says so; done is how many pieces are stored by then, so going on later starts there.
export const storePieces = async ({ pieces, startAt, fetchPiece, storePiece, waitForRoom, onProgress, stopped }: {
    pieces: LongVideoPiece[],
    startAt: number,
    fetchPiece: FetchPiece,
    storePiece: StorePiece,
    waitForRoom: () => Promise<void>,
    onProgress: (done: number) => void,
    stopped: () => boolean,
}): Promise<StorePiecesResult> => {
    for (let index = startAt; index < pieces.length; index++) {
        onProgress(index);

        if (stopped()) return { done: index, stopped: true };

        try {
            await fetchPieceWithRetries(fetchPiece, pieces[index].cid, pieces[index].size);
        } catch {
            return { done: index, error: `Piece ${index + 1} could not be loaded, so it wasn't paid for. The nodes keeping it may be offline` };
        }

        try {
            await waitForRoom();
        } catch {
            return { done: index, error: 'The node stopped answering' };
        }

        if (stopped()) return { done: index, stopped: true };

        const { error } = await storePiece(pieces[index]);

        // The node's words for a CID it couldn't load, wherever from.
        const reason = error?.includes('cannot read ipfs content') ? 'your node could not load it' : error?.replace(/\.$/, '');

        if (error) return { done: index, error: `Piece ${index + 1} wasn't taken: ${reason}` };
    }

    onProgress(pieces.length);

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
const listeners = new Set<() => void>();

export const subscribeNetworkStoreJobs = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

export const getNetworkStoreJob = (firstCid: string) => jobs.get(firstCid);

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

    setJob(firstCid, { state: 'storing', done: startAt, total });

    let result: StorePiecesResult;

    try {
        const startFeePerGas = await getFeePerGas(rpcClient);

        result = await storePieces({
            pieces,
            startAt,
            fetchPiece,
            storePiece,
            waitForRoom: () => waitForStoreRoom(rpcClient, address, startFeePerGas, wait),
            onProgress: (done) => setJob(firstCid, { ...jobs.get(firstCid)!, done }),
            stopped: () => !!jobs.get(firstCid)?.stopRequested,
        });
    } catch {
        result = { done: jobs.get(firstCid)?.done ?? startAt, error: 'The node stopped answering' };
    }

    setJob(firstCid, {
        state: result.done === total ? 'stored' : result.stopped ? 'stopped' : 'failed',
        done: result.done,
        total,
        error: result.error,
    });
};

// For tests.
export const resetNetworkStoreJobs = () => jobs.clear();
