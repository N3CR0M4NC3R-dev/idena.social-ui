import { filterTransactionsByCutoffTimestamp, getContractAt, getNextContract, getMaxPostMedia } from './utils';
import type { PreparedLongVideo } from './longVideoPrepare';
import { MAX_POST_MEDIA_ITEMS } from './media';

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

describe('getMaxPostMedia', () => {
    const picture = { file: new File([], 'a.png', { type: 'image/png' }) };
    const longVideo = { file: new File([], 'a.mp4', { type: 'video/mp4' }), longVideo: {} as PreparedLongVideo };

    it('is one for a post with a long video, also once its pieces are stored', () => {
        expect(getMaxPostMedia([longVideo])).toBe(1);
        expect(getMaxPostMedia([{ ...longVideo, ipfsUrl: 'ipfs://cid' }])).toBe(1);
    });

    it('is the usual maximum otherwise', () => {
        expect(getMaxPostMedia()).toBe(MAX_POST_MEDIA_ITEMS);
        expect(getMaxPostMedia([])).toBe(MAX_POST_MEDIA_ITEMS);
        expect(getMaxPostMedia([picture])).toBe(MAX_POST_MEDIA_ITEMS);
    });
});
