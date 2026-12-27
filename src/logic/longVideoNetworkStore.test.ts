import Decimal from 'decimal.js';
import { privateKeyToAddress, StoreToIpfsAttachment, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import type { LongVideoList, LongVideoPiece } from './longVideo';
import {
    getNetworkStoreJob,
    getNetworkStorePieces,
    getStorePiece,
    quoteNetworkStore,
    resetNetworkStoreJobs,
    runNetworkStore,
    stopNetworkStore,
    storePieces,
    type StorePiece,
} from './longVideoNetworkStore';
import { forgetSentNonces } from './signedTx';
import { cidToBytes, forgetUnsureStores } from './storeFile';
import { estimateStoreSeconds, type UnminedPiece } from './storePacing';

const privateKey = `0x${'11'.repeat(32)}`;
const from = privateKeyToAddress(privateKey);
const unlockKey = async () => privateKey;
const dnaBase = new Decimal('1e18');

const cid = (n: number) => `bafybei${String(n).padStart(52, 'a')}`;
const pieces: LongVideoPiece[] = [
    { cid: cid(1), size: 500_000 },
    { cid: cid(2), size: 900_000 },
    { cid: cid(3), size: 900_000 },
    { cid: cid(4), size: 300_000 },
];

type Answers = Partial<Record<string, (params: unknown[]) => unknown>>;

// About what mainnet charges: 0.00027 iDNA a byte stored.
const feeForSize = (size: number) => new Decimal(size).mul('0.00027');

const decodeStoreTx = (hex: string) => {
    const tx = Transaction.fromHex(hex);
    return { tx, attachment: new StoreToIpfsAttachment().fromBytes(tx.payload!) };
};

const fakeNode = (answers: Answers = {}) => {
    const calls: { method: string, params: unknown[] }[] = [];

    const defaults: Answers = {
        dna_getBalance: () => ({ result: { balance: '1000', nonce: 7, mempoolNonce: 7 } }),
        dna_epoch: () => ({ result: { epoch: 247 } }),
        bcn_feePerGas: () => ({ result: '135135135135100' }),
        bcn_estimateRawTx: (params) => ({ result: { receipt: null, txFee: feeForSize(decodeStoreTx(params[0] as string).attachment.size).toFixed() } }),
        bcn_sendRawTx: () => ({ result: '0xhash' }),
        dna_storeToIpfs: () => ({ result: '0xhash' }),
    };

    const rpcClient = (async (method: string, params: unknown[]) => {
        calls.push({ method, params });
        const answer = answers[method] ?? defaults[method];
        return answer ? answer(params) : { error: { message: `unexpected ${method}` } };
    }) as unknown as RpcClient;

    return { rpcClient, calls };
};

const bytesFor = (piece: LongVideoPiece) => new Uint8Array(piece.size);

beforeEach(() => {
    resetNetworkStoreJobs();
    forgetSentNonces();
    forgetUnsureStores();
    vi.useRealTimers();
});

describe('getNetworkStorePieces', () => {
    it('gives piece 1, then the pieces its list holds', () => {
        const list = { pieces: pieces.slice(1) } as LongVideoList;

        expect(getNetworkStorePieces(cid(1), 500_000, list)).toEqual(pieces);
    });
});

describe('quoteNetworkStore', () => {
    it('estimates each size once, unsigned and as the sender, then sums the fees and works out what the balance must hold', async () => {
        const { rpcClient, calls } = fakeNode();

        const quote = await quoteNetworkStore(rpcClient, from, pieces);

        const estimates = calls.filter((call) => call.method === 'bcn_estimateRawTx');
        expect(estimates).toHaveLength(3);

        for (const estimate of estimates) {
            const { tx } = decodeStoreTx(estimate.params[0] as string);
            expect(estimate.params[1]).toBe(from);
            expect(tx.type).toBe(transactionType.StoreToIpfsTx);
            expect(tx.to).toBeNull();
            expect(tx.signature?.length ?? 0).toBe(0);
        }

        expect(estimates.map((estimate) => decodeStoreTx(estimate.params[0] as string).attachment.size)).toEqual([500_000, 900_000, 300_000]);

        const total = feeForSize(500_000 + 900_000 * 2 + 300_000);
        expect(quote.pieces).toBe(4);
        expect(quote.total.toFixed()).toBe(total.toFixed());
        expect(quote.most.toFixed()).toBe(total.add(feeForSize(900_000)).mul('1.1').toFixed());
        expect(quote.balance.toFixed()).toBe('1000');
        expect(quote.seconds).toBe(estimateStoreSeconds(4));
    });

    it('leaves out the pieces already stored', async () => {
        const { rpcClient } = fakeNode();

        const quote = await quoteNetworkStore(rpcClient, from, pieces, 2);

        expect(quote.pieces).toBe(2);
        expect(quote.total.toFixed()).toBe(feeForSize(900_000 + 300_000).toFixed());
    });

    it('throws when the node gives no fee or no balance', async () => {
        await expect(quoteNetworkStore(fakeNode({ bcn_estimateRawTx: () => ({ error: { message: 'busy' } }) }).rpcClient, from, pieces)).rejects.toThrow('busy');
        await expect(quoteNetworkStore(fakeNode({ dna_getBalance: () => ({}) }).rpcClient, from, pieces)).rejects.toThrow('balance');
    });
});

describe('getStorePiece', () => {
    it('logged in with your node: has it pay for the CID in the list, pinning nothing', async () => {
        const { rpcClient, calls } = fakeNode();
        const storePiece = getStorePiece(rpcClient, from, { loginMethod: 'rpc' })!;

        expect(await storePiece(pieces[1])).toEqual({});

        expect(calls.map((call) => call.method)).toEqual(['dna_getBalance', 'dna_epoch', 'dna_storeToIpfs']);
        expect(calls[2].params).toEqual([{ cid: cid(2), nonce: 8, epoch: 247 }]);
    });

    it('logged in with your node: gives the reason the node refused', async () => {
        const { rpcClient } = fakeNode({ dna_storeToIpfs: () => ({ error: { message: 'insufficient funds' } }) });

        expect(await getStorePiece(rpcClient, from, { loginMethod: 'rpc' })!(pieces[1])).toEqual({ error: 'insufficient funds' });
    });

    it('logged in with a key: signs a storeToIpfs for the CID and size, without recipient or amount, with twice the fee as max fee', async () => {
        const { rpcClient, calls } = fakeNode();
        const storePiece = getStorePiece(rpcClient, from, { loginMethod: 'key', unlockKey })!;

        expect(await storePiece(pieces[1])).toEqual({ txHash: '0xhash' });

        const sent = calls.filter((call) => call.method === 'bcn_sendRawTx');
        expect(sent).toHaveLength(1);

        const { tx, attachment } = decodeStoreTx(sent[0].params[0] as string);
        expect(tx.type).toBe(transactionType.StoreToIpfsTx);
        expect(tx.sender?.toLowerCase()).toBe(from.toLowerCase());
        expect(tx.to).toBeNull();
        expect(tx.amount?.toString() ?? '0').toBe('0');
        expect(tx.nonce).toBe(8);
        expect(tx.epoch).toBe(247);
        expect(tx.maxFee?.toString()).toBe(feeForSize(900_000).mul(2).mul(dnaBase).toFixed(0));
        expect([...attachment.cid]).toEqual([...cidToBytes(cid(2))]);
        expect(attachment.size).toBe(900_000);
        expect(calls.some((call) => call.method === 'ipfs_add' || call.method === 'dna_storeToIpfs')).toBe(false);
    });

    it('logged in with an address: none, as each piece would be signed in the Idena Web App', () => {
        expect(getStorePiece(fakeNode().rpcClient, from, { loginMethod: 'address', webAppUrl: 'https://app.idena.io' })).toBeUndefined();
    });
});

describe('storePieces', () => {
    const run = (overrides: Partial<Parameters<typeof storePieces>[0]> = {}) => {
        const events: string[] = [];
        const progress: number[] = [];

        const promise = storePieces({
            pieces,
            startAt: 0,
            fetchPiece: async (pieceCid) => {
                events.push(`fetch ${pieceCid.slice(-1)}`);
                return bytesFor(pieces.find((piece) => piece.cid === pieceCid)!);
            },
            storePiece: async (piece) => {
                events.push(`store ${piece.cid.slice(-1)}`);
                return {};
            },
            waitForRoom: async () => {
                events.push('wait');
                return undefined;
            },
            waitForMined: async () => undefined,
            onProgress: (done) => progress.push(done),
            stopped: () => false,
            ...overrides,
        });

        return { promise, events, progress };
    };

    it('loads each piece, waits for room, then pays for it, piece 1 first', async () => {
        const { promise, events, progress } = run();

        expect(await promise).toEqual({ done: 4 });
        expect(events).toEqual(['fetch 1', 'wait', 'store 1', 'fetch 2', 'wait', 'store 2', 'fetch 3', 'wait', 'store 3', 'fetch 4', 'wait', 'store 4']);
        expect(progress).toEqual([0, 1, 2, 3, 4]);
    });

    it('goes on from startAt', async () => {
        const { promise, events } = run({ startAt: 2 });

        expect(await promise).toEqual({ done: 4 });
        expect(events.filter((event) => event.startsWith('store'))).toEqual(['store 3', 'store 4']);
    });

    it("doesn't pay for a piece that can't be loaded, nor go on", async () => {
        vi.useFakeTimers();

        const { promise, events } = run({
            fetchPiece: async (pieceCid) => {
                if (pieceCid === cid(3)) throw new Error('offline');
                return bytesFor(pieces.find((piece) => piece.cid === pieceCid)!);
            },
        });

        await vi.runAllTimersAsync();
        const result = await promise;

        expect(result.done).toBe(2);
        expect(result.error).toContain('Piece 3 could not be loaded');
        expect(events.filter((event) => event.startsWith('store'))).toEqual(['store 1', 'store 2']);
    });

    it("doesn't pay for a piece whose size isn't the list's", async () => {
        vi.useFakeTimers();

        const { promise, events } = run({ fetchPiece: async () => new Uint8Array(10) });

        await vi.runAllTimersAsync();

        expect((await promise).done).toBe(0);
        expect(events.some((event) => event.startsWith('store'))).toBe(false);
    });

    it('stops at a piece the node refuses, with its reason', async () => {
        const storePiece: StorePiece = async (piece) => piece.cid === cid(2) ? { error: 'insufficient funds.' } : {};

        expect(await run({ storePiece }).promise).toEqual({ done: 1, error: "Piece 2 wasn't taken: insufficient funds" });
    });

    it('says plainly when the node could not load a piece it was asked to store', async () => {
        const storePiece: StorePiece = async () => ({ error: 'cannot read ipfs content from local storage' });

        expect(await run({ storePiece }).promise).toEqual({ done: 0, error: "Piece 1 wasn't taken: your node could not load it" });
    });

    it('stops when the node stops answering while waiting for room', async () => {
        expect(await run({ waitForRoom: async () => { throw new Error('gone'); } }).promise).toEqual({ done: 0, error: 'The node stopped answering' });
    });

    it('stops at a piece whose transaction was dropped, found before sending the next one or at the end', async () => {
        let waits = 0;
        const early = run({ waitForRoom: async () => ++waits === 3 ? 1 : undefined });

        expect(await early.promise).toEqual({ done: 1, error: "Piece 2's transaction was dropped before it was in a block" });
        expect(early.events.filter((event) => event.startsWith('store'))).toEqual(['store 1', 'store 2']);

        expect(await run({ waitForMined: async () => 3 }).promise).toEqual({ done: 3, error: "Piece 4's transaction was dropped before it was in a block" });
    });

    it('keeps the transactions this browser signed, to follow them, and says when the last ones could not be seen in a block', async () => {
        const unmined: UnminedPiece[] = [];
        const storePiece: StorePiece = async (piece) => ({ txHash: `0x${piece.cid.slice(-1)}` });

        const { promise } = run({ unmined, storePiece, waitForMined: async () => { throw new Error('gone'); } });

        expect(await promise).toEqual({ done: 4, error: 'The node stopped answering before the last ones were in a block' });
        expect(unmined).toEqual([0, 1, 2, 3].map((index) => ({ index, txHash: `0x${index + 1}` })));
    });

    it('stops before paying for the next piece once stopped', async () => {
        let stop = false;

        const { promise, events } = run({
            storePiece: async (piece) => {
                events.push(`store ${piece.cid.slice(-1)}`);
                if (piece.cid === cid(2)) stop = true;
                return {};
            },
            stopped: () => stop,
        });

        expect(await promise).toEqual({ done: 2, stopped: true });
        expect(events.filter((event) => event.startsWith('store'))).toEqual(['store 1', 'store 2']);
    });
});

describe('runNetworkStore', () => {
    const firstCid = cid(1);
    const fetchPiece = async (pieceCid: string) => bytesFor(pieces.find((piece) => piece.cid === pieceCid)!);
    const wait = async () => {};

    it('keeps how far it got, and goes on from there without paying for those pieces again', async () => {
        const { rpcClient } = fakeNode();
        const stored: string[] = [];
        let refuse = true;

        const storePiece: StorePiece = async (piece) => {
            if (piece.cid === cid(3) && refuse) return { error: 'insufficient funds' };
            stored.push(piece.cid);
            return {};
        };

        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)).toEqual({ state: 'failed', done: 2, total: 4, error: "Piece 3 wasn't taken: insufficient funds" });

        refuse = false;
        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)).toEqual({ state: 'stored', done: 4, total: 4, error: undefined });
        expect(stored).toEqual([cid(1), cid(2), cid(3), cid(4)]);

        // Stored: nothing more is sent.
        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait });
        expect(stored).toHaveLength(4);
    });

    it('stops when asked, and starts again from there', async () => {
        const { rpcClient } = fakeNode();
        const stored: string[] = [];

        const storePiece: StorePiece = async (piece) => {
            stored.push(piece.cid);
            if (piece.cid === cid(2)) stopNetworkStore(firstCid);
            return {};
        };

        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)).toMatchObject({ state: 'stopped', done: 2, total: 4 });

        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece: async (piece) => { stored.push(piece.cid); return {}; }, fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)?.state).toBe('stored');
        expect(stored).toEqual([cid(1), cid(2), cid(3), cid(4)]);
    });

    it('with a key: isn\'t stored until every piece is in a block, and only looks again after losing the node there', async () => {
        let mined = false;
        let down = false;
        const { rpcClient, calls } = fakeNode({
            bcn_transaction: ([ hash ]) => down && hash === '0x4' ? { error: new Error('down') } : { result: { blockHash: mined || hash !== '0x4' ? '0xb1' : '0x00' } },
        });
        let sent = 0;
        const storePiece: StorePiece = async () => {
            down = ++sent === 4;
            return { txHash: `0x${sent}` };
        };

        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)).toMatchObject({ state: 'failed', done: 4, total: 4 });

        down = false;
        const states: (string | undefined)[] = [];
        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait: async () => {
            states.push(getNetworkStoreJob(firstCid)?.state);
            mined = true;
        } });

        expect(states).toEqual(['storing']);
        expect(getNetworkStoreJob(firstCid)).toMatchObject({ state: 'stored', done: 4 });
        expect(sent).toBe(4);
        expect(calls.some((call) => call.method === 'bcn_transaction')).toBe(true);
    });

    it('with a key: looks for a piece whose answer was lost before going on, and doesn\'t pay for it twice', async () => {
        vi.useFakeTimers();
        // With digits base32 has: these are signed.
        const signedPieces = [2, 3, 4, 5].map((n) => ({ cid: cid(n), size: 1000 * n }));
        const chain = { down: false, sent: [] as string[] };
        const offline = { error: new Error('Failed to fetch') };
        const { rpcClient } = fakeNode({
            dna_getBalance: () => ({ result: { balance: '1000', nonce: 7 + chain.sent.length, mempoolNonce: 7 + chain.sent.length } }),
            // The second one arrives, and the connection drops right after.
            bcn_sendRawTx: ([ hex ]) => {
                if (chain.down) return offline;
                chain.sent.push(`0x${decodeStoreTx(hex as string).tx.hash}`);
                chain.down = chain.sent.length === 2;
                return chain.down ? offline : { result: chain.sent.at(-1) };
            },
            bcn_transaction: ([ hash ]) => chain.down ? offline : { result: chain.sent.includes(hash as string) ? { blockHash: '0xb1' } : null },
        });
        const run = async () => {
            const storePiece = getStorePiece(rpcClient, from, { loginMethod: 'key', unlockKey })!;
            const ended = runNetworkStore({ firstCid: cid(2), pieces: signedPieces, rpcClient, address: from, storePiece, fetchPiece: async (pieceCid) => bytesFor(signedPieces.find((piece) => piece.cid === pieceCid)!), wait });
            await vi.runAllTimersAsync();
            await ended;

            return getNetworkStoreJob(cid(2));
        };

        expect(await run()).toEqual({ state: 'failed', done: 1, total: 4, error: 'Piece 2 may have been paid for: the node did not answer. Storing the rest looks for it first' });

        chain.down = false;

        expect(await run()).toMatchObject({ state: 'stored', done: 4 });
        expect(chain.sent).toHaveLength(4);
    });

    it("doesn't start twice", async () => {
        const { rpcClient } = fakeNode();
        let calls = 0;
        const storePiece: StorePiece = async () => {
            calls++;
            return {};
        };

        await Promise.all([
            runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait }),
            runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece, fetchPiece, wait }),
        ]);

        expect(calls).toBe(4);
    });

    it('fails, keeping how far it got, when the node gives no fee per gas', async () => {
        const { rpcClient } = fakeNode({ bcn_feePerGas: () => ({}) });

        await runNetworkStore({ firstCid, pieces, rpcClient, address: from, storePiece: async () => ({}), fetchPiece, wait });

        expect(getNetworkStoreJob(firstCid)).toEqual({ state: 'failed', done: 0, total: 4, error: 'The node stopped answering' });
    });
});
