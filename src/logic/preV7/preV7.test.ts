import { CONTRACT_ADDRESS, CONTRACT_FROM } from '../contract';
import { getContractAt } from '../utils';
import { contracts, contractVersions, getIdPrefix, isContract, isId } from './contracts';
import { isMessageReadable, readIndexerReceipt, readRpcReceiptEvents } from './scan';

// The caches need IndexedDB, which tests don't have.
vi.mock('../db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../db')>()),
    createTxHashStore: () => ({ load: async () => ({}), put: async () => undefined, clear: async () => undefined }),
}));

const { v1, v2, v3, v4, v5, v6 } = contractVersions;

describe('contracts', () => {
    it('lists them newest first, each one in use until the next went live', () => {
        expect(contracts).toEqual([
            { address: '0x840e092e31e9656fF15E541505039ed77585338E', firstBlock: 10929805, until: CONTRACT_FROM },
            { address: '0x18b0a55eb99AcA113f50eEBbdeAf6f96E789277f', firstBlock: 10727655, until: 1781956251 },
            { address: '0xa1c5c1A8c6a1Af596078A5c9653F24c216fE1cb2', firstBlock: 10627018, until: 1777976356 },
            { address: '0xc0324f3Cf8158D6E27dc0A07c221636056174718', firstBlock: 10604687, until: 1775992052 },
            { address: '0xC5B35B4Dc4359Cc050D502564E789A374f634fA9', firstBlock: 10219188, until: 1775551992 },
            { address: '0x8d318630eB62A032d2f8073d74f05cbF7c6C87Ae', firstBlock: 10135627, until: 1767946325 },
        ]);
    });

    it('finds the one in use at a time, after the contract the app uses', () => {
        const all = [{ address: CONTRACT_ADDRESS, until: Number.POSITIVE_INFINITY }, ...contracts];

        expect(getContractAt(all, v2.from - 1)).toBe(v1.address);
        expect(getContractAt(all, v2.from)).toBe(v2.address);
        expect(getContractAt(all, v3.from)).toBe(v3.address);
        expect(getContractAt(all, v4.from)).toBe(v4.address);
        expect(getContractAt(all, v5.from)).toBe(v5.address);
        expect(getContractAt(all, v6.from - 1)).toBe(v5.address);
        expect(getContractAt(all, v6.from)).toBe(v6.address);
    });

    it('tells a transaction to one of them from one to the contract the app uses', () => {
        expect(isContract(CONTRACT_ADDRESS.toLowerCase())).toBe(false);
        expect(isContract(contracts[0].address.toLowerCase())).toBe(true);
    });
});

describe('ids', () => {
    it('prefixes an id with the version of the contract in use at its time', () => {
        expect(getIdPrefix(v2.from - 1)).toBe('v1:');
        expect(getIdPrefix(v2.from)).toBe('v2:');
        expect(getIdPrefix(v3.from)).toBe('v3:');
        expect(getIdPrefix(v4.from)).toBe('v4:');
        expect(getIdPrefix(v5.from)).toBe('v5:');
        expect(getIdPrefix(v6.from - 1)).toBe('v5:');
        expect(getIdPrefix(v6.from)).toBe('v6:');
    });

    it('knows their ids from the ids of the contract the app uses', () => {
        expect(isId('v1:3')).toBe(true);
        expect(isId('v6:12')).toBe(true);
        expect(isId('12')).toBe(false);
        // A like's post and a tip's.
        expect(isId(`like:0x${'ab'.repeat(32)}`)).toBe(false);
        expect(isId(`0x${'ab'.repeat(32)}`)).toBe(false);
    });
});

describe('receipts', () => {
    it('reads events by their place', () => {
        expect(readRpcReceiptEvents([{ args: ['0x01'] }, { args: ['0x02'] }])).toEqual({ eventArgs: ['0x01'], eventArgs2nd: ['0x02'] });
        expect(readRpcReceiptEvents(undefined)).toEqual({ eventArgs: undefined, eventArgs2nd: undefined });
        expect(readIndexerReceipt([{ eventName: 'makePost', data: ['0x01'] }, { eventName: '_identity', data: ['0x02'] }]))
            .toEqual({ eventArgs: ['0x01'], eventArgs2nd: ['0x02'], method: 'makePost' });
    });

    it('reads messages sent from contract v6 on', () => {
        expect(isMessageReadable({ timestamp: v6.from })).toBe(false);
        expect(isMessageReadable({ timestamp: v6.from + 1 })).toBe(true);
    });
});
