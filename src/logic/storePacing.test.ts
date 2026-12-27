import Decimal from 'decimal.js';
import type { RpcClient } from './asyncUtils';
import { estimateStoreSeconds, formatStoreTime, getStoringText, waitForStoreRoom, waitUntilMined, type UnminedPiece } from './storePacing';

// A node whose pending count and fee per gas follow [states], one per poll (the last one repeats).
const pollingNode = (states: ({ pending: number, fee: number } | 'down')[]) => {
    let poll = 0;
    const node = (async (method: string) => {
        const state = states[Math.min(poll, states.length - 1)];

        if (method === 'bcn_feePerGas') poll++;
        if (state === 'down') return { error: new Error('down') };

        return method === 'dna_getBalance' ? { result: { nonce: 10, mempoolNonce: 10 + state.pending } } : { result: state.fee };
    }) as unknown as RpcClient;

    return { node, polls: () => poll };
};

const noWait = async () => {};

describe('waitForStoreRoom', () => {
    const start = new Decimal(100);

    it('lets a piece go while fewer than 2 are pending and the fee is near where it started', async () => {
        const { node, polls } = pollingNode([{ pending: 1, fee: 105 }]);
        await waitForStoreRoom(node, '0xa', start, { wait: noWait });
        expect(polls()).toBe(1);
    });

    it('waits while 2 are pending', async () => {
        const { node, polls } = pollingNode([{ pending: 2, fee: 100 }, { pending: 2, fee: 100 }, { pending: 0, fee: 105 }]);
        await waitForStoreRoom(node, '0xa', start, { wait: noWait });
        expect(polls()).toBe(3);
    });

    it('waits for none pending while the fee is over 5% above where it started', async () => {
        const { node, polls } = pollingNode([{ pending: 1, fee: 106 }, { pending: 1, fee: 104 }]);
        await waitForStoreRoom(node, '0xa', start, { wait: noWait });
        expect(polls()).toBe(2);

        const high = pollingNode([{ pending: 1, fee: 120 }, { pending: 0, fee: 120 }]);
        await waitForStoreRoom(high.node, '0xa', start, { wait: noWait });
        expect(high.polls()).toBe(2);
    });

    it('rides out the node not answering for a while, and gives up after about a minute', async () => {
        const { node, polls } = pollingNode(['down', 'down', 'down', { pending: 0, fee: 100 }]);
        await waitForStoreRoom(node, '0xa', start, { wait: noWait });
        expect(polls()).toBe(4);

        await expect(waitForStoreRoom(pollingNode(['down']).node, '0xa', start, { wait: noWait })).rejects.toThrow('stopped answering');
    });
});

// The public node, when its mempool nonce misses pending transactions: what it knows of each one, one entry per poll
// (the last one repeats).
const publicNode = (polls: Record<string, 'mined' | 'pending' | null>[]) => {
    let poll = 0;
    const node = (async (method: string, [ hash ]: string[]) => {
        if (method === 'dna_getBalance') return { result: { nonce: 10, mempoolNonce: 10 } };
        if (method === 'bcn_feePerGas') return { result: 100 };

        const state = polls[Math.min(poll, polls.length - 1)][hash];

        return { result: state && { blockHash: state === 'mined' ? '0xb1' : `0x${'0'.repeat(64)}` } };
    }) as unknown as RpcClient;

    return { node, wait: async () => { poll++; }, polls: () => poll };
};

const piece = (index: number): UnminedPiece => ({ index, txHash: `0x${index}` });

describe('pieces this browser signed', () => {
    const start = new Decimal(100);

    it('count as pending until they\'re in a block, whatever the node\'s mempool nonce', async () => {
        const unmined = [piece(4), piece(5)];
        const { node, wait, polls } = publicNode([{ '0x4': 'pending', '0x5': 'pending' }, { '0x4': 'pending', '0x5': 'pending' }, { '0x4': 'mined', '0x5': 'pending' }]);

        expect(await waitForStoreRoom(node, '0xa', start, { unmined, wait })).toBeUndefined();
        expect(polls()).toBe(2);
        expect(unmined).toEqual([piece(5)]);
    });

    it('hold the next piece back while the node doesn\'t know one, which counts as dropped after a minute', async () => {
        const unmined = [piece(3), piece(4), piece(5)];
        const { node, wait, polls } = publicNode([{ '0x3': 'mined', '0x4': 'pending', '0x5': 'pending' }, { '0x4': null, '0x5': null }]);

        expect(await waitForStoreRoom(node, '0xa', start, { unmined, wait })).toBe(4);
        expect(polls()).toBe(20);
        expect(unmined).toEqual([]);
    });

    it('aren\'t dropped when the node knows them again in time', async () => {
        const unmined = [piece(4)];
        const { node, wait } = publicNode([...Array(15).fill({ '0x4': null }), { '0x4': 'pending' }, ...Array(15).fill({ '0x4': null }), { '0x4': 'mined' }]);

        expect(await waitUntilMined(node, unmined, wait)).toBeUndefined();
        expect(unmined).toEqual([]);
    });

    it('are waited for until all are in a block, or the node stops answering', async () => {
        const unmined = [piece(4), piece(5)];
        const { node, wait, polls } = publicNode([{ '0x4': 'mined', '0x5': 'pending' }, { '0x5': 'pending' }, { '0x5': 'mined' }]);

        expect(await waitUntilMined(node, unmined, wait)).toBeUndefined();
        expect(polls()).toBe(2);
        expect(await waitUntilMined(node, [], wait)).toBeUndefined();

        const down = (async () => ({ error: new Error('down') })) as unknown as RpcClient;
        await expect(waitUntilMined(down, [piece(4)], noWait)).rejects.toThrow('stopped answering');
    });
});

describe('estimating the time', () => {
    it('takes about 1.5 pieces a block of 20 s', () => {
        expect(estimateStoreSeconds(3)).toBe(40);
        expect(estimateStoreSeconds(201)).toBe(2680);
    });

    it('formats whole minutes, at least 1', () => {
        expect(formatStoreTime(10)).toBe('1 min');
        expect(formatStoreTime(2680)).toBe('45 min');
        expect(formatStoreTime(3600)).toBe('1 h');
        expect(formatStoreTime(3900)).toBe('1 h 5 min');
    });

    it('shows progress with the time left', () => {
        expect(getStoringText({ kind: 'video', done: 37, total: 201 })).toBe('Storing video 37/201 · 37 min left...');
        expect(getStoringText({ kind: 'hostedVideo', done: 37, total: 201 })).toBe('Saving video 37/201...');
        expect(getStoringText({ kind: 'files', done: 0, total: 3 })).toBe('Uploading 1/3...');
    });
});
