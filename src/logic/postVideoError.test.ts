import { hasPostVideoError, type Post } from './asyncUtils';
import { ERROR_LOADING_MEDIA_FILE_NAME } from './media';

const failed = (cid: string) => ({ cid, file: new File([], ERROR_LOADING_MEDIA_FILE_NAME, { type: 'image/png' }) });
const loaded = (cid: string, type: string) => ({ cid, file: new File([], '', { type }) });
const post = (mediaType: string, mediaItems: Post['mediaItems']) =>
    ({ media: mediaItems?.map(({ cid }) => cid ? `ipfs://${cid}` : 'AAAA').join(','), mediaType, mediaItems }) as Post;

describe('hasPostVideoError', () => {
    it('is true for a video from IPFS that did not load, alone or among other media', () => {
        expect(hasPostVideoError(post('video/mp4', [failed('a')]))).toBe(true);
        expect(hasPostVideoError(post('image/png,video/webm', [loaded('a', 'image/png'), failed('b')]))).toBe(true);
    });

    it('is false for a video that loaded, or when it is something else that did not', () => {
        expect(hasPostVideoError(post('video/mp4', [loaded('a', 'video/mp4')]))).toBe(false);
        expect(hasPostVideoError(post('image/png', [failed('a')]))).toBe(false);
        expect(hasPostVideoError(post('image/png,video/mp4', [failed('a'), loaded('b', 'video/mp4')]))).toBe(false);
    });

    it('is false for a video in the post itself, or without media', () => {
        expect(hasPostVideoError(post('video/mp4', [failed('')]))).toBe(false);
        expect(hasPostVideoError({ media: '', mediaType: '' } as Post)).toBe(false);
    });
});
