import Decimal from 'decimal.js';
import { privateKeyToAddress, StoreToIpfsAttachment, Transaction } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { readLongVideo } from './longVideo';
import { holdsPaidPieces, storeLongVideo } from './longVideoPost';
import type { PreparedLongVideo } from './longVideoPrepare';
import { forgetSentNonces, getNextNonce, type TxSigner } from './signedTx';
import { cidToBytes, forgetUnsureStores } from './storeFile';

const privateKey = `0x${'11'.repeat(32)}`;
const from = privateKeyToAddress(privateKey);
const key: TxSigner = { loginMethod: 'key', unlockKey: async () => privateKey };

const POLLS_PER_BLOCK = 7;
const NO_BLOCK = `0x${'0'.repeat(64)}`;

const box = (type: string, size: number) => {
    const bytes = new Uint8Array(size);
    new DataView(bytes.buffer).setUint32(0, size);
    bytes.set(new TextEncoder().encode(type), 4);
    return bytes;
};

const makeLongVideo = (others: number, hostedByPoster = false): PreparedLongVideo => ({
    file: new File([new Uint8Array(10)], 'video.mp4', { type: 'video/mp4' }),
    // Piece sizes tell the pieces apart.
    cut: { head: new Uint8Array([...box('ftyp', 16), ...box('moov', 16), ...box('moof', 16), ...box('mdat', 16)]), rest: Array.from({ length: others }, (_, index) => new Uint8Array(1000 + index)) },
    details: { codecs: 'avc1.64001e, mp4a.40.2', duration: 60, index: [[0, 32]] },
    stored: [],
    unmined: [],
    hostedByPoster,
});

const base32 = 'abcdefghijklmnopqrstuvwxyz234567';
// A CID of its own for each size.
const cidOfSize = (size: number) => `bafkrei${String(size).split('').map((digit) => base32[Number(digit)]).join('').padStart(52, 'a')}`;
const sizeOf = (hexData: string) => (hexData.length - 2) / 2;

// signedHash: the transaction's own, as it's looked up by when the answer to sending it is lost.
type PendingTx = { hash: string, signedHash?: string, nonce: number, size: number };

// The public node and its chain: a block every 7 polls takes up to 2 pieces, in the order of their nonces. Its mempool
// nonce misses what's pending, as the public node's can for some seconds, unless countsPending.
const fakeChain = ({ countsPending = false, pollsPerBlock = POLLS_PER_BLOCK } = {}) => {
    const chain = {
        nonce: 6,
        fee: new Decimal(100),
        pending: [] as PendingTx[],
        mined: [] as (PendingTx & { block: number })[],
        block: 1,
        mostPending: 0,
        sent: [] as PendingTx[],
        added: [] as number[],
        // How many files it takes before the balance runs out.
        refuseAfter: Infinity,
        down: false,
        polls: 0,
        now: 0,
    };

    const mine = () => {
        chain.block++;
        let taken = 0;

        for (const tx of [...chain.pending].sort((a, b) => a.nonce - b.nonce)) {
            if (taken === 2 || tx.nonce !== chain.nonce + 1) break;
            chain.pending = chain.pending.filter((other) => other !== tx);
            chain.mined.push({ ...tx, block: chain.block });
            chain.nonce++;
            taken++;
        }

        chain.fee = chain.fee.mul(taken === 2 ? 1.05 : 0.96);
    };

    const answer = (method: string, params: unknown[]): unknown => {
        if (chain.down) return { error: new Error('Failed to fetch') };

        switch (method) {
        case 'dna_getBalance': return { result: { balance: '1000', nonce: chain.nonce, mempoolNonce: chain.nonce + (countsPending ? chain.pending.length : 0) } };
        case 'dna_epoch': return { result: { epoch: 248 } };
        case 'bcn_feePerGas': return { result: chain.fee.toFixed(0) };
        case 'bcn_estimateRawTx': return { result: { txFee: '1' } };
        case 'ipfs_cid': return { result: cidOfSize(sizeOf(params[0] as string)) };
        case 'ipfs_add':
            chain.added.push(sizeOf(params[0] as string));
            return { result: cidOfSize(sizeOf(params[0] as string)) };
        case 'dna_storeToIpfs': {
            const { nonce } = params[0] as { nonce: number };
            chain.pending.push({ hash: `0x${nonce}`, nonce, size: chain.added.at(-1)! });
            chain.mostPending = Math.max(chain.mostPending, chain.pending.length);
            return { result: `0x${nonce}` };
        }
        case 'dna_sendToIpfs': {
            if (chain.sent.length >= chain.refuseAfter) return { error: { message: 'insufficient funds' } };

            const { tx: hex, data } = params[0] as { tx: string, data: string };
            const tx = Transaction.fromHex(hex);
            const size = sizeOf(data);
            expect([...new StoreToIpfsAttachment().fromBytes(tx.payload!).cid]).toEqual([...cidToBytes(cidOfSize(size))]);

            const sent = { hash: `0x${tx.nonce}f${chain.sent.length}`, signedHash: `0x${tx.hash}`, nonce: tx.nonce!, size };
            chain.pending.push(sent);
            chain.sent.push(sent);
            chain.mostPending = Math.max(chain.mostPending, chain.pending.length);
            return { result: sent.hash };
        }
        case 'bcn_transaction': {
            const isIt = ({ hash, signedHash }: PendingTx) => hash === params[0] || signedHash === params[0];
            const mined = chain.mined.find(isIt);
            if (mined) return { result: { blockHash: `0x${mined.block}` } };
            return { result: chain.pending.some(isIt) ? { blockHash: NO_BLOCK } : null };
        }
        default: return { error: { message: `unexpected ${method}` } };
        }
    };

    const wait = async (ms: number) => {
        vi.advanceTimersByTime(ms);
        // Nothing awaits a real timer here, so a transaction that can never be mined would hang the tests.
        if (chain.polls > 2000) throw new Error('Still waiting after 2000 polls');
        if (++chain.polls % pollsPerBlock === 0) mine();
        onPoll.current?.(chain.polls);
    };

    const onPoll: { current?: (polls: number) => void } = {};
    // As the node does once the balance no longer holds a transaction's max fee: the ones after it go too.
    const drop = (nonce: number) => { chain.pending = chain.pending.filter((tx) => tx.nonce < nonce); };
    const rpcClient = (async (method: string, params: unknown[]) => answer(method, params)) as unknown as RpcClient;

    return { chain, rpcClient, wait, onPoll, drop };
};

const store = (node: ReturnType<typeof fakeChain>, longVideo: PreparedLongVideo, signer: TxSigner = key) => {
    const progress: number[] = [];
    const stored = storeLongVideo({ rpcClient: node.rpcClient, address: from, signer, longVideo, onProgress: (done) => progress.push(done), wait: node.wait });

    return stored.then((result) => ({ result, progress }));
};

beforeEach(() => {
    forgetSentNonces();
    forgetUnsureStores();
    vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => vi.useRealTimers());

describe('holdsPaidPieces', () => {
    it('is so from the first piece stored by the network on, as a reload would forget it', async () => {
        const longVideo = makeLongVideo(3);
        const attachments = [{}, { longVideo }];

        expect(holdsPaidPieces()).toBe(false);
        expect(holdsPaidPieces(attachments)).toBe(false);

        const node = fakeChain();
        // The node goes silent once two pieces are sent.
        await store({ ...node, rpcClient: (async (method: string, params: unknown[]) => node.chain.sent.length === 2 ? { error: new Error('down') } : node.rpcClient(method, params)) as RpcClient }, longVideo);

        expect(longVideo.stored).toHaveLength(2);
        expect(holdsPaidPieces(attachments)).toBe(true);

        await store(node, longVideo);

        expect(longVideo.firstCid).toBeDefined();
        expect(holdsPaidPieces(attachments)).toBe(true);
    });

    it('is never so when it\'s kept on the poster\'s node, for free', () => {
        expect(holdsPaidPieces([{ longVideo: { ...makeLongVideo(3, true), stored: [cidOfSize(1000)], firstCid: cidOfSize(1) } }])).toBe(false);
    });
});

describe('storeLongVideo with a private key', () => {
    it('sends at most 2 pieces a block though the mempool nonce misses them, piece 1 last, and ends once all are mined', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(9);

        const { result, progress } = await store(node, longVideo);

        expect(node.chain.mostPending).toBe(2);
        expect(node.chain.sent.map(({ nonce }) => nonce)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
        expect(node.chain.sent.slice(0, 9).map(({ size }) => size)).toEqual([1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008]);
        expect(node.chain.mined).toHaveLength(10);
        expect(node.chain.pending).toEqual([]);
        expect(result).toEqual({ ipfsUrl: `ipfs://${cidOfSize(node.chain.sent[9].size)}` });
        expect(progress).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        // 2 or 1 a block, so the fee stays within about 10% of where it started.
        expect(node.chain.fee.toNumber()).toBeLessThan(111);
    });

    // Seen on mainnet (2026-12-27): seconds after a block, some of the public node's answers are from before it.
    it('leaves nothing counted as pending for the post, though a node that lags answers first', async () => {
        const node = fakeChain();
        await store(node, makeLongVideo(3));
        vi.useRealTimers();
        vi.useFakeTimers();

        let lagging = 2;
        const rpcClient = (async (method: string, params: unknown[]) => method === 'dna_getBalance' && lagging-- > 0
            ? { result: { balance: '1000', nonce: 8, mempoolNonce: 10 } }
            : node.rpcClient(method, params)) as RpcClient;

        const next = getNextNonce(rpcClient, from);
        await vi.runAllTimersAsync();

        expect(await next).toMatchObject({ nonce: 11, pendingCost: new Decimal(0) });
        expect(lagging).toBe(-1);
    });

    it('lists the other pieces in piece 1', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(2);
        let piece1: Uint8Array | undefined;

        const rpcClient = (async (method: string, params: unknown[]) => {
            if (method === 'dna_sendToIpfs') piece1 = Uint8Array.from((params[0] as { data: string }).data.slice(2).match(/../g)!, (byte) => parseInt(byte, 16));
            return node.rpcClient(method, params);
        }) as RpcClient;

        await store({ ...node, rpcClient }, longVideo);

        expect(readLongVideo(piece1!)?.list.pieces).toEqual([{ cid: cidOfSize(1000), size: 1000 }, { cid: cidOfSize(1001), size: 1001 }]);
    });

    it('keeps its nonces when blocks take minutes', async () => {
        // 50 polls: 2.5 minutes.
        const node = fakeChain({ pollsPerBlock: 50 });

        const { result } = await store(node, makeLongVideo(4));

        expect(result.ipfsUrl).toBeDefined();
        expect(node.chain.sent.map(({ nonce }) => nonce)).toEqual([7, 8, 9, 10, 11]);
        expect(node.chain.mined).toHaveLength(5);
    });

    it('stops at a piece the node dropped, and stores it and those after it again when posting again', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(5);

        // Pieces 0 and 1 are mined at poll 7. Of the next ones, 2 and 3, the first is dropped, so both are.
        node.onPoll.current = (polls) => polls === 9 && node.drop(9);

        expect((await store(node, longVideo)).result).toEqual({ done: 2, error: 'The next one\'s transaction was dropped before it was in a block' });
        expect(longVideo.stored).toEqual([cidOfSize(1000), cidOfSize(1001)]);
        expect(longVideo.unmined).toEqual([]);

        const { result, progress } = await store(node, longVideo);

        expect(result.ipfsUrl).toBeDefined();
        expect(progress[0]).toBe(2);
        // Each paid for once.
        expect(node.chain.mined.slice(0, 5).map(({ size }) => size)).toEqual([1000, 1001, 1002, 1003, 1004]);
        expect(node.chain.mined).toHaveLength(6);
    });

    it('finds piece 1 dropped as well, and only sends that one again', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(1);
        node.onPoll.current = (polls) => polls === 1 && node.drop(8);

        expect((await store(node, longVideo)).result).toMatchObject({ done: 1 });
        expect(longVideo.firstCid).toBeUndefined();

        const { result } = await store(node, longVideo);

        expect(result).toEqual({ ipfsUrl: `ipfs://${longVideo.firstCid}` });
        expect(node.chain.mined).toHaveLength(2);
        expect(node.chain.sent).toHaveLength(3);
    });

    it('says why a piece was refused, and still finds the one before it dropped when posting again', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(4);
        node.chain.refuseAfter = 1;

        expect((await store(node, longVideo)).result).toEqual({ done: 1, error: 'The next one wasn\'t: there isn\'t enough iDNA to store it on IPFS' });
        expect(longVideo.unmined).toHaveLength(1);

        node.drop(7);
        node.chain.refuseAfter = Infinity;

        expect((await store(node, longVideo)).result).toMatchObject({ done: 0 });
        expect((await store(node, longVideo)).result.ipfsUrl).toBeDefined();
        expect(node.chain.mined.slice(0, 4).map(({ size }) => size)).toEqual([1000, 1001, 1002, 1003]);
        expect(node.chain.mined).toHaveLength(5);
    });

    it.each([['another piece', 3], ['piece 1', 5]])('doesn\'t pay for %s again when the answer to its upload was lost', async (_, upload) => {
        vi.useRealTimers();
        vi.useFakeTimers();

        const node = fakeChain({ countsPending: true });
        const longVideo = makeLongVideo(4);
        const storeSettled = async () => {
            let settled = false;
            const stored = store({ ...node, rpcClient }, longVideo).finally(() => { settled = true; });
            while (!settled) await vi.advanceTimersByTimeAsync(3000);
            return stored;
        };
        // The upload arrives, and the connection drops right after.
        const rpcClient = (async (method: string, params: unknown[]) => {
            const answer = await node.rpcClient(method, params);
            if (method !== 'dna_sendToIpfs' || node.chain.sent.length !== upload || node.chain.down) return answer;

            node.chain.down = true;
            return { error: new Error('Failed to fetch') };
        }) as RpcClient;

        expect((await storeSettled()).result).toEqual({ done: upload - 1, error: 'The next one may have been stored: the node did not answer' });

        node.chain.down = false;
        const { result } = await storeSettled();

        expect(result).toEqual({ ipfsUrl: `ipfs://${longVideo.firstCid}` });
        expect(node.chain.sent.map(({ nonce }) => nonce)).toEqual([7, 8, 9, 10, 11]);
        expect(node.chain.mined.slice(0, 4).map(({ size }) => size)).toEqual([1000, 1001, 1002, 1003]);
        expect(node.chain.mined).toHaveLength(5);
    });

    it('doesn\'t pay for piece 1 again when the node goes silent before it\'s in a block', async () => {
        const node = fakeChain();
        const longVideo = makeLongVideo(1);
        node.onPoll.current = (polls) => { node.chain.down = polls >= 1 && polls < 25; };

        expect((await store(node, longVideo)).result).toEqual({ done: 2, error: 'The node stopped answering' });

        node.chain.down = false;
        node.onPoll.current = undefined;
        const { result } = await store(node, longVideo);

        expect(result).toEqual({ ipfsUrl: `ipfs://${longVideo.firstCid}` });
        expect(node.chain.sent).toHaveLength(2);
    });
});

describe('storeLongVideo with your own node', () => {
    const rpc: TxSigner = { loginMethod: 'rpc' };

    it('paces by the node\'s own count, and waits until every piece is in a block', async () => {
        const node = fakeChain({ countsPending: true });
        const { result } = await store(node, makeLongVideo(5), rpc);

        expect(result.ipfsUrl).toBeDefined();
        expect(node.chain.mostPending).toBe(2);
        expect(node.chain.added).toHaveLength(6);
        expect(node.chain.pending).toEqual([]);
        expect(node.chain.mined).toHaveLength(6);
    });

    it('only adds the pieces, for free, when kept on it', async () => {
        const node = fakeChain();
        const { result } = await store(node, makeLongVideo(5, true), rpc);

        expect(result.ipfsUrl).toBeDefined();
        expect(node.chain.added).toHaveLength(6);
        expect(node.chain.pending).toEqual([]);
        expect(node.chain.polls).toBe(0);
    });
});
