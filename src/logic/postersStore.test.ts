import { findNamesWithRpc, getNameHolderWithRpc, getPosterPromise, getProfileWithRpc, getRobohash, type FetchedPoster, type Poster, type RpcClient } from './asyncUtils';
import {
    completePoster, isPosterMissingOrStale, noteIncompletePoster, notePosterLookup, POSTER_RETRIES_PER_STEP, POSTER_RETRY_MAX_MS, POSTER_RETRY_MS, POSTER_TTL_MS,
    takePostersToRetry,
} from './postersStore';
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

describe('getNameHolderWithRpc', () => {
    it('gives the address that holds the name', async () => {
        expect(await getNameHolderWithRpc(fakeRpcClient({ 'n:': { result: address } }), 'alice')).toBe(address);
    });

    it('gives an empty string when nobody does', async () => {
        expect(await getNameHolderWithRpc(fakeRpcClient({ 'n:': dataIsNil }), 'alice')).toBe('');
    });

    it('gives undefined when it couldn\'t be read', async () => {
        expect(await getNameHolderWithRpc(fakeRpcClient({ 'n:': networkError }), 'alice')).toBeUndefined();
    });

    it('doesn\'t ask for what can\'t be a name', async () => {
        const rpcClient = vi.fn() as unknown as RpcClient;

        for (const name of ['al', 'al-ice', address.slice(0, -1)]) {
            expect(await getNameHolderWithRpc(rpcClient, name)).toBe('');
        }
        expect(rpcClient).not.toHaveBeenCalled();
    });
});

describe('findNamesWithRpc', () => {
    const items = [
        { key: 'alice', value: address },
        { key: 'alicia', value: '0x' + 'AB'.repeat(20) },
        { key: 'bob', value: address },
    ];

    it('gives the names that start with what was typed, reading on from there', async () => {
        const rpcClient = vi.fn(async () => ({ result: { items } }));

        expect(await findNamesWithRpc(rpcClient as unknown as RpcClient, 'ali', 6)).toEqual([
            { name: 'alice', address },
            { name: 'alicia', address: '0x' + 'ab'.repeat(20) },
        ]);
        // "n:ali", as the node keeps the map's keys
        expect(rpcClient).toHaveBeenCalledWith('contract_iterateMap', [expect.any(String), 'n:', '0x6e3a616c69', 'string', 'string', 6], true);
    });

    it('gives none when the node can\'t say, or gives something else', async () => {
        for (const answer of [networkError, { result: null }, { result: { items: null } }, { result: { items: [{ key: 'alice', value: 'x' }, { key: 'ali-', value: address }, {}] } }]) {
            expect(await findNamesWithRpc((async () => answer) as RpcClient, 'ali', 6)).toEqual([]);
        }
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

describe('poster retries', () => {
    const complete: Poster = { address, stake: '0', age: 0, pubkey: '', state: 'Undefined', name: '', bio: '', picture: null, fetchedAt: 1 };
    const incomplete: Poster = { ...complete, incomplete: true };
    const addresses = Array.from({ length: POSTER_RETRIES_PER_STEP + 2 }, (_, index) => '0x' + String(index).repeat(40));

    beforeEach(() => {
        vi.useFakeTimers({ now: 1_800_000_000_000 });
    });

    afterEach(() => {
        [address, ...addresses].forEach((noted) => notePosterLookup(noted, complete));
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('gives a poster that failed to load, or loaded in part, once it\'s due, until it loads', () => {
        for (const poster of [undefined, incomplete]) {
            notePosterLookup(address, poster);
            expect(takePostersToRetry()).toEqual([]);

            vi.advanceTimersByTime(POSTER_RETRY_MS);
            expect(takePostersToRetry()).toEqual([address]);
            // Its lookup is running.
            expect(takePostersToRetry()).toEqual([]);

            notePosterLookup(address, complete);
            vi.advanceTimersByTime(POSTER_RETRY_MAX_MS);
            expect(takePostersToRetry()).toEqual([]);
        }
    });

    it('waits twice as long after each failure, up to POSTER_RETRY_MAX_MS', () => {
        for (const wait of [1, 2, 4, 8, 16, 32, 60, 60].map((minutes) => minutes * 60 * 1000)) {
            notePosterLookup(address);
            vi.advanceTimersByTime(wait - 1);
            expect(takePostersToRetry()).toEqual([]);
            vi.advanceTimersByTime(1);
            expect(takePostersToRetry()).toEqual([address]);
        }
    });

    it('gives a few at a time', () => {
        addresses.forEach((failed) => notePosterLookup(failed));
        vi.advanceTimersByTime(POSTER_RETRY_MS);

        expect(takePostersToRetry()).toEqual(addresses.slice(0, POSTER_RETRIES_PER_STEP));
        expect(takePostersToRetry()).toEqual(addresses.slice(POSTER_RETRIES_PER_STEP));
    });

    it('isn\'t put off by seeing an incomplete poster again', () => {
        noteIncompletePoster(address);
        vi.advanceTimersByTime(POSTER_RETRY_MS - 1);
        noteIncompletePoster(address);
        vi.advanceTimersByTime(1);

        expect(takePostersToRetry()).toEqual([address]);
    });

    // A node that knows the account, which has no profile. robohash.org answers with [status].
    const node = (async (method: string) => method === 'dna_identity' ? { result: { address, stake: '0', age: 0, pubkey: '', state: 'Undefined' } } : dataIsNil) as RpcClient;
    const robohashAnswers = (status: number) => vi.stubGlobal('fetch', async () => new Response(status === 200 ? 'image' : '', { status }));

    it('looks a poster up again after its robohash failed, though it was seen many times meanwhile', async () => {
        const postersRef = { current: {} as Record<string, Poster> };
        robohashAnswers(502);

        await Promise.all([1, 2, 3].map(() => getPosterPromise(address, postersRef, false, node)));
        expect(postersRef.current[address].incomplete).toBe(true);
        getPosterPromise(address, postersRef, false, node);

        vi.advanceTimersByTime(POSTER_RETRY_MS + 1);
        expect(takePostersToRetry()).toEqual([address]);

        robohashAnswers(200);
        await getPosterPromise(address, postersRef, false, node);
        expect(postersRef.current[address].incomplete).toBeUndefined();
        expect(postersRef.current[address].robohash1).toBeInstanceOf(File);

        vi.advanceTimersByTime(POSTER_RETRY_MAX_MS);
        expect(takePostersToRetry()).toEqual([]);
    });

    it('retries a lookup that failed altogether, but not a malformed address', async () => {
        const postersRef = { current: {} as Record<string, Poster> };
        const offline = (async () => networkError) as RpcClient;

        await Promise.allSettled([address, 'garbage'].map((failed) => getPosterPromise(failed, postersRef, false, offline)));
        vi.advanceTimersByTime(POSTER_RETRY_MS);

        expect(takePostersToRetry()).toEqual([address]);
    });
});

describe('getRobohash', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('gives up on a request that never answers', async () => {
        const timeout = new AbortController();
        vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
        vi.stubGlobal('fetch', (_url: string, { signal }: RequestInit) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))));

        const robohash = getRobohash(address, '1');
        timeout.abort(new DOMException('', 'TimeoutError'));

        expect(await robohash).toBeUndefined();
    });
});
