import { getProfileWithRpc, type FetchedPoster, type Poster, type RpcClient } from './asyncUtils';
import { completePoster, isPosterMissingOrStale, POSTER_RETRY_MS, POSTER_TTL_MS } from './postersStore';
import { isProfilePicUnavailable } from './utils';

const address = '0x1111111111111111111111111111111111111111';

// A 1×1 still WebP header (VP8X), as far as getStillWebpSize reads it.
const tinyWebpHex = '0x' + Array.from([
    ...new TextEncoder().encode('RIFF'), 22, 0, 0, 0, ...new TextEncoder().encode('WEBPVP8X'), 10, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
], (byte) => byte.toString(16).padStart(2, '0')).join('');

const pictureUrl = 'ipfs://bafkreid2dh2cxo7bujvcz3xpctxtz27fm6v6zeq3aohwwvxgmaqv2juvou';
const dataIsNil = { error: { code: -32000, message: 'data is nil' } };
const ipfsTimeout = { error: { code: -32000, message: 'timeout while reading data from ipfs' } };
const networkError = { error: new TypeError('Failed to fetch') };

// Answers contract_readMap by map ('a:', 'b:', 'p:') and ipfs_get, as the node does.
const fakeRpcClient = (readMap: Record<string, object>, ipfsGet: object = { result: tinyWebpHex }) =>
    (async (method: string, params: string[]) => method === 'ipfs_get' ? ipfsGet : readMap[params[1]]) as RpcClient;

describe('getProfileWithRpc', () => {
    it('reads a full profile', async () => {
        const profile = await getProfileWithRpc(fakeRpcClient({ 'a:': { result: 'alice' }, 'b:': { result: 'Hi' }, 'p:': { result: pictureUrl } }), address);

        expect(profile.name).toBe('alice');
        expect(profile.bio).toBe('Hi');
        expect(profile.picture).toBeInstanceOf(File);
    });

    it('gives empty values for an unset profile ("data is nil")', async () => {
        const profile = await getProfileWithRpc(fakeRpcClient({ 'a:': dataIsNil, 'b:': dataIsNil, 'p:': dataIsNil }), address);

        expect(profile).toEqual({ name: '', bio: '', picture: null });
    });

    it('gives undefined for what failed to load: a timed out IPFS read, a failed map read', async () => {
        const timedOut = await getProfileWithRpc(fakeRpcClient({ 'a:': { result: 'alice' }, 'b:': dataIsNil, 'p:': { result: pictureUrl } }, ipfsTimeout), address);
        expect(timedOut).toEqual({ name: 'alice', bio: '', picture: undefined });

        const offline = await getProfileWithRpc(fakeRpcClient({ 'a:': networkError, 'b:': networkError, 'p:': networkError }), address);
        expect(offline).toEqual({ name: undefined, bio: undefined, picture: undefined });
    });

    it('gives null for a picture that breaks the rules', async () => {
        const notWebp = await getProfileWithRpc(fakeRpcClient({ 'a:': dataIsNil, 'b:': dataIsNil, 'p:': { result: pictureUrl } }, { result: '0x0102' }), address);
        expect(notWebp.picture).toBeNull();

        const notIpfs = await getProfileWithRpc(fakeRpcClient({ 'a:': dataIsNil, 'b:': dataIsNil, 'p:': { result: 'https://example.com/a.webp' } }), address);
        expect(notIpfs.picture).toBeNull();
    });
});

describe('completePoster', () => {
    const picture = new File([], 'picture');
    const robohash = new File([], 'robohash');
    const previous: Poster = {
        address, stake: '100', age: 5, pubkey: '', state: 'Human', name: 'alice', bio: 'Hi', picture,
        robohash1: robohash, robohash5: robohash, fetchedAt: 1,
    };
    const fetched: FetchedPoster = { ...previous, fetchedAt: 2 };

    it('takes a complete lookup as it is', () => {
        const poster = completePoster({ ...fetched, name: '', picture: null }, previous);

        expect(poster).toEqual({ ...previous, name: '', picture: null, fetchedAt: 2 });
        expect(poster.incomplete).toBeUndefined();
    });

    it('keeps what was known for the parts that failed, and marks the poster incomplete', () => {
        const poster = completePoster({ ...fetched, state: undefined, age: undefined, picture: undefined, robohash5: undefined }, previous);

        expect(poster).toEqual({ ...previous, fetchedAt: 2, incomplete: true });
    });

    it('shows a first lookup\'s failed parts as missing', () => {
        const poster = completePoster({ address, stake: '0', pubkey: '', fetchedAt: 2 });

        expect(poster).toEqual({
            address, stake: '0', pubkey: '', fetchedAt: 2, state: 'Not validated', age: 0, name: '', bio: '', picture: null,
            robohash1: undefined, robohash5: undefined, incomplete: true, pictureUnavailable: true,
        });
    });

    it('marks the picture unavailable while it fails with nothing read before it, not once it\'s been read', () => {
        const failed = completePoster({ ...fetched, picture: undefined });
        expect(failed.pictureUnavailable).toBe(true);
        expect(completePoster({ ...fetched, picture: undefined }, failed).pictureUnavailable).toBe(true);

        expect(completePoster({ ...fetched, picture }, failed).pictureUnavailable).toBeUndefined();
        expect(completePoster({ ...fetched, picture: null }, failed).pictureUnavailable).toBeUndefined();
        expect(completePoster({ ...fetched, picture: undefined }, previous).pictureUnavailable).toBeUndefined();
        expect(completePoster({ ...fetched, picture: undefined }, { ...previous, picture: null }).pictureUnavailable).toBeUndefined();
    });
});

describe('isProfilePicUnavailable', () => {
    const robohash = new File([], 'robohash');
    const human: Poster = { address, stake: '0', age: 5, pubkey: '', state: 'Human', picture: null, robohash1: robohash, robohash5: robohash, fetchedAt: 1 };

    it('is true when the robohash shown failed, or a Human\'s own picture did', () => {
        expect(isProfilePicUnavailable(human)).toBe(false);
        expect(isProfilePicUnavailable({ ...human, robohash5: undefined })).toBe(true);
        expect(isProfilePicUnavailable({ ...human, pictureUnavailable: true })).toBe(true);
    });

    it('ignores what isn\'t shown: a non-Human\'s picture, the other robohash', () => {
        const verified = { ...human, state: 'Verified' };
        expect(isProfilePicUnavailable({ ...verified, pictureUnavailable: true })).toBe(false);
        expect(isProfilePicUnavailable({ ...verified, robohash5: undefined })).toBe(false);
        expect(isProfilePicUnavailable({ ...verified, robohash1: undefined })).toBe(true);
    });
});

describe('isPosterMissingOrStale', () => {
    const poster: Poster = { address, stake: '0', age: 0, pubkey: '', state: 'Human', name: '', bio: '', picture: null, fetchedAt: 0 };

    it('looks an incomplete poster up again after POSTER_RETRY_MS, a complete one after POSTER_TTL_MS', () => {
        const justBefore = (ms: number) => Date.now() - ms + 1000;
        const justAfter = (ms: number) => Date.now() - ms - 1000;

        expect(isPosterMissingOrStale({ ...poster, incomplete: true, fetchedAt: justBefore(POSTER_RETRY_MS) })).toBe(false);
        expect(isPosterMissingOrStale({ ...poster, incomplete: true, fetchedAt: justAfter(POSTER_RETRY_MS) })).toBe(true);
        expect(isPosterMissingOrStale({ ...poster, fetchedAt: justAfter(POSTER_RETRY_MS) })).toBe(false);
        expect(isPosterMissingOrStale({ ...poster, fetchedAt: justAfter(POSTER_TTL_MS) })).toBe(true);
    });
});
