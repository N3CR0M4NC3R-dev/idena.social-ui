import Decimal from 'decimal.js';
import { privateKeyToAddress, Transaction, transactionType } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { followTx, type TxOutcome } from './pendingTx';
import { forgetSentNonces, sendSignedTx, type BuiltTx, type TxFields } from './signedTx';

const alice = '0x' + 'a1'.repeat(20);
const contract = '0x' + 'cc'.repeat(20);
const pending = { blockHash: '0x' + '00'.repeat(32), timestamp: 0 };
const mined = { blockHash: '0x' + 'bb'.repeat(32), timestamp: 1_800_000_000 };
const receipt = { success: true, error: '', events: [] };

const POLL = 3000;
const MINUTE = 60_000;

// What the node knows of a transaction: null when it doesn't know it, 'down' when it doesn't answer.
type Known = typeof pending | null | 'down';

// A node whose transactions and receipts can change as the test goes.
const fakeNode = () => {
    const txs: Record<string, Known> = {};
    const receipts: Record<string, object | 'down'> = {};
    const calls: { method: string, hash: unknown }[] = [];

    const rpcClient = (async (method: string, [ hash ]: string[]) => {
        calls.push({ method, hash });
        const known = method === 'bcn_transaction' ? txs[hash] ?? null : receipts[hash] ?? receipt;

        return known === 'down' ? { error: new Error('down') } : { result: known };
    }) as unknown as RpcClient;

    return { rpcClient, txs, receipts, calls, asked: (method: string) => calls.filter((call) => call.method === method).length };
};

// Follows a transaction, and keeps its outcome, and its place among the outcomes given.
const follow = (rpcClient: RpcClient, hashes: string[], signal?: AbortSignal) => {
    const given: TxOutcome[] = [];
    hashes.forEach((txHash) => followTx(rpcClient, alice, { txHash }, { signal }).then((outcome) => given.push(outcome)));

    return given;
};

beforeEach(() => {
    vi.useFakeTimers();
    forgetSentNonces();
});

afterEach(async () => {
    // The loop ends, with none left.
    await vi.advanceTimersByTimeAsync(POLL);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
});

describe('followTx', () => {
    it('waits while it\'s pending, however long, without asking for its receipt, then gives its block\'s time and its receipt', async () => {
        const { rpcClient, txs, asked } = fakeNode();
        txs['0x1'] = pending;
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(30 * MINUTE);
        expect(given).toEqual([]);
        expect(asked('bcn_txReceipt')).toBe(0);

        txs['0x1'] = mined;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toEqual([{ status: 'mined', txHash: '0x1', timestamp: 1_800_000_000, receipt }]);
    });

    it('gives the receipt of one the contract refused too', async () => {
        const { rpcClient, txs, receipts } = fakeNode();
        txs['0x1'] = mined;
        receipts['0x1'] = { success: false, error: 'not allowed' };
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toMatchObject([{ status: 'mined', receipt: { success: false, error: 'not allowed' } }]);
    });

    it('asks again for a receipt the node didn\'t give', async () => {
        const { rpcClient, txs, receipts } = fakeNode();
        txs['0x1'] = mined;
        receipts['0x1'] = 'down';
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        expect(given).toEqual([]);

        receipts['0x1'] = receipt;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toMatchObject([{ status: 'mined' }]);
    });

    it('counts one as dropped once the node hasn\'t known it for a minute', async () => {
        const { rpcClient } = fakeNode();
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(MINUTE - POLL);
        expect(given).toEqual([]);

        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toEqual([{ status: 'dropped', txHash: '0x1' }]);
    });

    it('starts that minute again when a node knows it: several answer as the public one, some of them behind', async () => {
        const { rpcClient, txs } = fakeNode();
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(MINUTE - POLL);
        txs['0x1'] = pending;
        await vi.advanceTimersByTimeAsync(POLL);
        txs['0x1'] = null;
        await vi.advanceTimersByTimeAsync(MINUTE - POLL);
        expect(given).toEqual([]);

        txs['0x1'] = mined;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toMatchObject([{ status: 'mined' }]);
    });

    it('never counts a node that doesn\'t answer as not knowing it', async () => {
        const { rpcClient, txs } = fakeNode();
        txs['0x1'] = 'down';
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(given).toEqual([]);

        txs['0x1'] = mined;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(given).toMatchObject([{ status: 'mined' }]);
    });

    it('nor as knowing it: the minute goes on', async () => {
        const { rpcClient, txs } = fakeNode();
        const given = follow(rpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(MINUTE / 2);
        txs['0x1'] = 'down';
        await vi.advanceTimersByTimeAsync(POLL);
        txs['0x1'] = null;
        await vi.advanceTimersByTimeAsync(MINUTE / 2);
        expect(given).toMatchObject([{ status: 'dropped' }]);
    });

    it('goes on after a request that throws', async () => {
        const { rpcClient, txs } = fakeNode();
        txs['0x1'] = mined;
        let failures = 2;
        const given = follow((async (...args: Parameters<RpcClient>) => {
            if (failures-- > 0) throw new Error('not JSON');
            return rpcClient(...args);
        }) as RpcClient, ['0x1']);

        await vi.advanceTimersByTimeAsync(3 * POLL);
        expect(given).toMatchObject([{ status: 'mined' }]);
    });

    it('stops when asked, and follows nothing then', async () => {
        const { rpcClient, txs, calls } = fakeNode();
        txs['0x1'] = pending;
        const controller = new AbortController();
        const given = follow(rpcClient, ['0x1'], controller.signal);

        await vi.advanceTimersByTimeAsync(POLL);
        controller.abort();
        await vi.advanceTimersByTimeAsync(0);
        expect(given).toEqual([{ status: 'stopped' }]);

        const before = calls.length;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(calls.length).toBe(before);
        expect(await followTx(rpcClient, alice, { txHash: '0x1' }, { signal: controller.signal })).toEqual({ status: 'stopped' });
    });
});

describe('followTx with several transactions', () => {
    const hashes = (given: TxOutcome[]) => given.map((outcome) => 'txHash' in outcome && outcome.txHash);

    it('gives them in the order they were sent, though a later one was seen in a block first', async () => {
        const { rpcClient, txs } = fakeNode();
        Object.assign(txs, { '0x1': pending, '0x2': mined, '0x3': mined });
        const given = follow(rpcClient, ['0x1', '0x2', '0x3']);

        await vi.advanceTimersByTimeAsync(5 * POLL);
        expect(given).toEqual([]);

        txs['0x1'] = mined;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(hashes(given)).toEqual(['0x1', '0x2', '0x3']);
    });

    it('holds a later one back for a minute at most', async () => {
        const { rpcClient, txs, receipts } = fakeNode();
        Object.assign(txs, { '0x1': mined, '0x2': mined });
        receipts['0x1'] = 'down';
        const given = follow(rpcClient, ['0x1', '0x2']);

        await vi.advanceTimersByTimeAsync(MINUTE - POLL);
        expect(given).toEqual([]);
        await vi.advanceTimersByTimeAsync(POLL);
        expect(hashes(given)).toEqual(['0x2']);

        receipts['0x1'] = receipt;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(hashes(given)).toEqual(['0x2', '0x1']);
    });

    it('gives the others when the first one is stopped', async () => {
        const { rpcClient, txs } = fakeNode();
        Object.assign(txs, { '0x1': pending, '0x2': mined });
        const controller = new AbortController();
        follow(rpcClient, ['0x1'], controller.signal);
        const given = follow(rpcClient, ['0x2']);

        await vi.advanceTimersByTimeAsync(POLL);
        controller.abort();
        await vi.advanceTimersByTimeAsync(0);
        expect(hashes(given)).toEqual(['0x2']);
    });

    it('asks about 10 at a time, in one loop, and gets to all of them', async () => {
        const { rpcClient, txs, asked } = fakeNode();
        const many = Array.from({ length: 64 }, (_, index) => `0x${index}`);
        many.forEach((hash) => { txs[hash] = pending; });
        const given = follow(rpcClient, many);

        await vi.advanceTimersByTimeAsync(POLL);
        expect(asked('bcn_transaction')).toBe(10);

        many.forEach((hash) => { txs[hash] = mined; });
        await vi.advanceTimersByTimeAsync(7 * POLL);
        expect(hashes(given)).toEqual(many);
    });
});

describe('followTx and the nonces of a private key', () => {
    const privateKey = `0x${'11'.repeat(32)}`;
    const from = privateKeyToAddress(privateKey);
    const fields: TxFields = { type: transactionType.CallContractTx, to: contract, amount: new Decimal(0), payload: new Uint8Array([1]) };

    // A node that took the first transaction (nonce 1), and whose balance can lag.
    const sendOne = async () => {
        const state: { tx: Known, nonce: number, mempoolNonce: number } = { tx: pending, nonce: 0, mempoolNonce: 1 };
        const sentNonces: (number | undefined)[] = [];
        const rpcClient = (async (method: string, [ param ]: string[]) => {
            if (method === 'dna_getBalance') return { result: { balance: '100', nonce: state.nonce, mempoolNonce: state.mempoolNonce } };
            if (method === 'dna_epoch') return { result: { epoch: 243 } };
            if (method === 'bcn_transaction') return { result: state.tx };
            if (method === 'bcn_txReceipt') return { result: receipt };
            sentNonces.push(Transaction.fromHex(param).nonce);
            return { result: `0x${sentNonces.length}` };
        }) as unknown as RpcClient;
        const send = () => sendSignedTx(rpcClient, from, async () => privateKey, fields, new Decimal(1));

        state.mempoolNonce = 0;
        const sent = await send();

        return { rpcClient, state, sentNonces, send, sent };
    };

    it('frees the nonce of a dropped one, so the next one isn\'t left waiting for it', async () => {
        const { rpcClient, state, sentNonces, send, sent } = await sendOne();
        state.tx = null;
        // Sent just before it counts as dropped: within the minute its nonce is remembered without asking the node.
        const outcome = followTx(rpcClient, from, sent);
        await vi.advanceTimersByTimeAsync(MINUTE - POLL);
        await send();
        await vi.advanceTimersByTimeAsync(POLL);
        expect(await outcome).toMatchObject({ status: 'dropped' });

        await send();
        expect(sentNonces).toEqual([1, 2, 1]);
    });

    it('has the next one wait for a node that lags behind the block of a mined one', async () => {
        const { rpcClient, state, sentNonces, send, sent } = await sendOne();
        state.tx = mined;
        const outcome = followTx(rpcClient, from, sent);
        await vi.advanceTimersByTimeAsync(POLL);
        expect(await outcome).toMatchObject({ status: 'mined' });

        const next = send();
        await vi.advanceTimersByTimeAsync(POLL);
        expect(sentNonces).toEqual([1]);

        Object.assign(state, { nonce: 1, mempoolNonce: 1 });
        await vi.advanceTimersByTimeAsync(POLL);
        await next;
        expect(sentNonces).toEqual([1, 2]);
    });
});

describe('followTx, signed in the Idena Web App', () => {
    const built: BuiltTx = { from: alice, epoch: 243, nonce: 7, to: contract, payload: '0x0a06', fromHeight: 100 };

    // A chain where a transaction like the built one, but for `other`, is in block 101, once there is one.
    const fakeChain = (other: object = {}) => {
        const state = { height: 100, mempoolNonce: 6 };
        const calls: string[] = [];
        const rpcClient = (async (method: string, [ param ]: unknown[]) => {
            calls.push(method);
            if (method === 'dna_getBalance') return { result: { mempoolNonce: state.mempoolNonce } };
            if (method === 'bcn_lastBlock') return { result: { height: state.height } };
            if (method === 'bcn_blockAt') return { result: { transactions: param === 101 ? ['0xsigned'] : null } };
            if (method === 'bcn_transaction') return { result: { hash: '0xsigned', from: alice, to: contract, epoch: 243, nonce: 7, payload: '0x0a06', ...mined, ...other } };
            return { result: receipt };
        }) as unknown as RpcClient;

        return { rpcClient, state, calls };
    };

    it('tells once it\'s signed: the node then counts its nonce as taken', async () => {
        const { rpcClient, state, calls } = fakeChain();
        const onSigned = vi.fn();
        const outcome = followTx(rpcClient, alice, { built }, { onSigned });
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(onSigned).not.toHaveBeenCalled();

        state.mempoolNonce = 7;
        await vi.advanceTimersByTimeAsync(POLL);
        expect(onSigned).toHaveBeenCalledTimes(1);

        const asked = calls.filter((method) => method === 'dna_getBalance').length;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(onSigned).toHaveBeenCalledTimes(1);
        expect(calls.filter((method) => method === 'dna_getBalance').length).toBe(asked);

        state.height = 101;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(await outcome).toMatchObject({ status: 'mined', txHash: '0xsigned' });
    });

    it('finds it once it\'s signed and in a block, and gives its hash', async () => {
        const { rpcClient, state } = fakeChain();
        const outcome = followTx(rpcClient, alice, { built });
        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        state.height = 101;
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await outcome).toEqual({ status: 'mined', txHash: '0xsigned', timestamp: 1_800_000_000, receipt });
    });

    it('says when another transaction took its place', async () => {
        const { rpcClient, state } = fakeChain({ payload: '0x0a07' });
        state.height = 101;
        const outcome = followTx(rpcClient, alice, { built });
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await outcome).toEqual({ status: 'replaced' });
    });

    it('gives up after 10 minutes, as it may never have been signed', async () => {
        const { rpcClient } = fakeChain();
        const given: TxOutcome[] = [];
        followTx(rpcClient, alice, { built }).then((outcome) => given.push(outcome));
        await vi.advanceTimersByTimeAsync(10 * MINUTE - 1000);
        expect(given).toEqual([]);

        await vi.advanceTimersByTimeAsync(10_000);
        expect(given).toEqual([{ status: 'notFound' }]);
    });

    it('doesn\'t hold up a later one for long when it was never signed', async () => {
        const { rpcClient } = fakeChain();
        followTx(rpcClient, alice, { built });
        const given = follow(rpcClient, ['0xsigned']);

        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(given).toMatchObject([{ status: 'mined' }]);

        await vi.advanceTimersByTimeAsync(10 * MINUTE);
    });
});
