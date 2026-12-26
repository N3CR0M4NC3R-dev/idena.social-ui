import Decimal from 'decimal.js';
import type { RpcClient } from './asyncUtils';
import { estimateStoreSeconds, formatStoreTime, getStoringText, waitForStoreRoom } from './storePacing';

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
        await waitForStoreRoom(node, '0xa', start, noWait);
        expect(polls()).toBe(1);
    });

    it('waits while 2 are pending', async () => {
        const { node, polls } = pollingNode([{ pending: 2, fee: 100 }, { pending: 2, fee: 100 }, { pending: 0, fee: 105 }]);
        await waitForStoreRoom(node, '0xa', start, noWait);
        expect(polls()).toBe(3);
    });

    it('waits for none pending while the fee is over 5% above where it started', async () => {
        const { node, polls } = pollingNode([{ pending: 1, fee: 106 }, { pending: 1, fee: 104 }]);
        await waitForStoreRoom(node, '0xa', start, noWait);
        expect(polls()).toBe(2);

        const high = pollingNode([{ pending: 1, fee: 120 }, { pending: 0, fee: 120 }]);
        await waitForStoreRoom(high.node, '0xa', start, noWait);
        expect(high.polls()).toBe(2);
    });

    it('rides out the node not answering for a while, and gives up after about a minute', async () => {
        const { node, polls } = pollingNode(['down', 'down', 'down', { pending: 0, fee: 100 }]);
        await waitForStoreRoom(node, '0xa', start, noWait);
        expect(polls()).toBe(4);

        await expect(waitForStoreRoom(pollingNode(['down']).node, '0xa', start, noWait)).rejects.toThrow('stopped answering');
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
