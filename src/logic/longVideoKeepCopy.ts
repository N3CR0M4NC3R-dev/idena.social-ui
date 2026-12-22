import type { RpcClient } from './asyncUtils';
import type { LongVideoList } from './longVideo';

// A long video posted without network storage (hosted: 'poster', longVideo.ts) plays only while a node keeping its
// pieces is online: at first, only the poster's. A viewer logged in with their own node can keep a copy on it, for free:
// each piece is loaded with ipfs_get, then added back with ipfs_add, pinned. A node gives the same bytes the same CID, so
// the copy is the very piece the video lists, and players anywhere can then load it from that node too. The node's RPC
// can't unpin, so a copy stays. Which videos an account kept a copy of is remembered in localStorage.

// Piece 1 first, then the others (a repeated CID once).
export const getLongVideoCids = (firstCid: string, list: LongVideoList) =>
    [...new Set([firstCid, ...list.pieces.map((piece) => piece.cid)])];

export type KeepCopyJob = {
    state: 'keeping' | 'kept' | 'failed',
    // Pieces kept so far, in order.
    done: number,
    total: number,
    error?: string,
};

// By piece 1's CID: one job per video, wherever it shows, for as long as the page is open.
const jobs = new Map<string, KeepCopyJob>();
const listeners = new Set<() => void>();

const setJob = (firstCid: string, job: KeepCopyJob) => {
    jobs.set(firstCid, job);
    listeners.forEach((listener) => listener());
};

export const subscribeKeepCopyJobs = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getKeepCopyJob = (firstCid: string) => jobs.get(firstCid);

export const resetKeepCopyJobs = () => {
    jobs.clear();
    keptStore = undefined;
};

const KEPT_KEY = 'keptVideoCopies';

// Piece 1 CIDs of the videos each account (lowercase address) kept a copy of. Parsed once, then written through.
let keptStore: Record<string, string[]> | undefined;

const readKept = () => {
    if (!keptStore) {
        try {
            const parsed = JSON.parse(localStorage.getItem(KEPT_KEY) ?? '{}');
            keptStore = parsed && typeof parsed === 'object' ? parsed as Record<string, string[]> : {};
        } catch {
            keptStore = {};
        }
    }
    return keptStore;
};

const writeKept = (store: Record<string, string[]>) => {
    keptStore = store;

    if (Object.keys(store).length) {
        localStorage.setItem(KEPT_KEY, JSON.stringify(store));
    } else {
        localStorage.removeItem(KEPT_KEY);
    }
};

export const isCopyKept = (address: string, firstCid: string) => {
    const kept = readKept()[address.toLowerCase()];
    return Array.isArray(kept) && kept.includes(firstCid);
};

const rememberKept = (address: string, firstCid: string) => {
    const store = readKept();
    const key = address.toLowerCase();
    const kept = Array.isArray(store[key]) ? store[key] : [];
    writeKept({ ...store, [key]: [...kept.filter((cid) => cid !== firstCid), firstCid] });
};

// On log out (accountData.ts).
export const forgetKeptCopies = (address: string) => {
    const store = { ...readKept() };
    delete store[address.toLowerCase()];
    writeKept(store);
};

// Pins one piece on the node: loaded (from the node's cache if it played there, else from a node keeping it), then
// added back. Gives why not.
const keepPiece = async (rpcClient: RpcClient, cid: string): Promise<string | undefined> => {
    const { result: data } = await rpcClient('ipfs_get', [cid], true);

    if (typeof data !== 'string' || data.length <= 2) {
        return 'it could not be loaded. The poster\'s node may be offline';
    }

    const { result: added, error } = await rpcClient('ipfs_add', [data, true], true);

    if (added === cid) return;

    return typeof added === 'string' && added
        ? 'your node gave it a different CID'
        : (typeof error?.message === 'string' && error.message) || 'your node did not add it';
};

// Keeps every piece of a video on the node, in order. Trying again after a failure goes on from the piece that failed.
export const keepCopy = async ({ firstCid, cids, rpcClient, address }: { firstCid: string, cids: string[], rpcClient: RpcClient, address: string }) => {
    const previous = jobs.get(firstCid);

    if (previous?.state === 'keeping' || previous?.state === 'kept') return;

    const total = cids.length;
    let done = previous?.state === 'failed' ? previous.done : 0;

    setJob(firstCid, { state: 'keeping', done, total });

    for (; done < total; done++) {
        const reason = await keepPiece(rpcClient, cids[done]);

        if (reason) {
            setJob(firstCid, { state: 'failed', done, total, error: `Piece ${done + 1} of ${total} was not kept: ${reason}` });
            return;
        }

        setJob(firstCid, { state: 'keeping', done: done + 1, total });
    }

    rememberKept(address, firstCid);
    setJob(firstCid, { state: 'kept', done: total, total });
};
