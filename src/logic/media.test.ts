import { countPostMediaNotShown, MAX_POST_MEDIA_ITEMS, splitPostMedia } from './media';

describe('splitPostMedia', () => {
    it('reads one media as before', () => {
        expect(splitPostMedia('ipfs://bafyA', 'image/webp')).toEqual([{ media: 'ipfs://bafyA', mediaType: 'image/webp' }]);
    });

    it('splits the comma-joined media and types the contract emits, in order', () => {
        expect(splitPostMedia('ipfs://bafyA,ipfs://bafyB,iVBORw0KGgo=', 'image/webp,video/mp4,image/png')).toEqual([
            { media: 'ipfs://bafyA', mediaType: 'image/webp' },
            { media: 'ipfs://bafyB', mediaType: 'video/mp4' },
            { media: 'iVBORw0KGgo=', mediaType: 'image/png' },
        ]);
    });

    it('gives an empty type to media without one', () => {
        expect(splitPostMedia('ipfs://bafyA,ipfs://bafyB', 'audio/webm')).toEqual([
            { media: 'ipfs://bafyA', mediaType: 'audio/webm' },
            { media: 'ipfs://bafyB', mediaType: '' },
        ]);
        expect(splitPostMedia('ipfs://bafyA')).toEqual([{ media: 'ipfs://bafyA', mediaType: '' }]);
    });

    it('skips empty entries and finds nothing in an empty value', () => {
        expect(splitPostMedia('', '')).toEqual([]);
        expect(splitPostMedia('ipfs://bafyA,,ipfs://bafyC', 'image/gif,,image/webp')).toEqual([
            { media: 'ipfs://bafyA', mediaType: 'image/gif' },
            { media: 'ipfs://bafyC', mediaType: 'image/webp' },
        ]);
    });

    it(`keeps the first ${MAX_POST_MEDIA_ITEMS} media only`, () => {
        const cids = Array.from({ length: 8 }, (_, index) => `ipfs://bafy${index}`);
        const media = splitPostMedia(cids.join(','), cids.map(() => 'image/webp').join(','));

        expect(media).toHaveLength(MAX_POST_MEDIA_ITEMS);
        expect(media.map((item) => item.media)).toEqual(cids.slice(0, MAX_POST_MEDIA_ITEMS));
    });
});

describe('countPostMediaNotShown', () => {
    const joined = (count: number) => Array.from({ length: count }, (_, index) => `ipfs://bafy${index}`).join(',');

    it('counts the media past the first ones shown', () => {
        expect(countPostMediaNotShown(joined(MAX_POST_MEDIA_ITEMS + 3))).toBe(3);
    });

    it('is 0 for a post within the limit, or without media', () => {
        expect(countPostMediaNotShown(joined(MAX_POST_MEDIA_ITEMS))).toBe(0);
        expect(countPostMediaNotShown(joined(1))).toBe(0);
        expect(countPostMediaNotShown('')).toBe(0);
    });

    it('skips empty entries as splitPostMedia does', () => {
        expect(countPostMediaNotShown(`${joined(MAX_POST_MEDIA_ITEMS)},,`)).toBe(0);
    });
});
