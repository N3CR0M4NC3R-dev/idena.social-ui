import { filterTransactionsByCutoffTimestamp, getContractAt, getNextContract } from './utils';

describe('contracts', () => {
    // Newest first, as App lists them.
    const contracts = [
        { address: 'c', until: Number.POSITIVE_INFINITY },
        { address: 'b', until: 200 },
        { address: 'a', until: 100 },
    ];
    const addresses = contracts.map(({ address }) => address);

    it('finds the contract in use at a time', () => {
        expect(getContractAt(contracts, 99)).toBe('a');
        expect(getContractAt(contracts, 100)).toBe('b');
        expect(getContractAt(contracts, 199)).toBe('b');
        expect(getContractAt(contracts, 200)).toBe('c');
        expect(getContractAt(contracts.slice(1), 200)).toBeUndefined();
    });

    it('goes on to the next older contract', () => {
        expect(getNextContract('c', addresses)).toBe('b');
        expect(getNextContract('a', addresses)).toBeUndefined();
    });

    it('drops a contract\'s calls from after it was replaced', () => {
        const transactions = [{ txHash: '0x1', timestamp: 150 }, { txHash: '0x2', timestamp: 250 }];
        const cutoffs = contracts.map(({ address, until }) => ({ contract: address, timestamp: Math.min(until, 300) }));

        expect(filterTransactionsByCutoffTimestamp('b', transactions, cutoffs)).toEqual([{ txHash: '0x1', timestamp: 150 }]);
        expect(filterTransactionsByCutoffTimestamp('c', transactions, cutoffs)).toEqual(transactions);
    });
});
