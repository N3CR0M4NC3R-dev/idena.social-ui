import { readFileSync } from 'node:fs';
import { toHexString } from 'idena-sdk-js-lite';
import { CONTRACT_ADDRESS } from '../logic/contract';
import { moderationConfig, uiBannedAddresses } from '../logic/moderation';
import { PROFILE_CONTRACT_ADDRESS } from '../logic/asyncUtils';
import { buildFirstPiece } from '../logic/longVideo';
import { getMakePostTransactionPayload } from '../logic/utils';
import { forgetIndexHtml, handler } from './handler';
import { forgetRememberedThumbnails } from './images';
import { forgetRememberedTxs } from './lookup';

// The server against a fake node and indexer, and the real index.html.
const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

const ALICE = `0x${'a1'.repeat(20)}`;
const BOB = `0x${'b0'.repeat(20)}`;
const contract = CONTRACT_ADDRESS.toLowerCase();

type FakePost = { id: number, poster?: string, message?: string, media?: string[], mediaType?: string[], channelId?: string, replyToPostId?: string, state?: number, deleted?: boolean, payloadFrom?: string };

const utf8 = (text: string) => toHexString(new TextEncoder().encode(text), true);
const littleEndian = (value: number, length: number) => {
    const bytes = new Uint8Array(length);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return toHexString(bytes, true);
};
const hashOf = (id: number) => `0x${id.toString(16).padStart(64, '0')}`;

let posts: FakePost[];
let profiles: Record<string, string>;
let bans: Record<string, object>;
let ipfs: Record<string, string>;
let states: Record<string, string>;
let epoch: number | undefined;
let failing: string[];
let requests: string[];
let servedIndexHtml: string;
let slowIpfs: boolean;

const nil = { error: { message: 'data is nil' } };
const found = (result: string | undefined) => result === undefined ? nil : { result };

const readMap = ([ address, map, key ]: string[]) => {
    const text = new TextDecoder().decode(Uint8Array.from(key.slice(2).match(/../g)!, (byte) => parseInt(byte, 16)));
    if (address === contract) {
        const post = posts.find(({ id }) => littleEndian(id, 8) === key);
        return found(post && !post.deleted ? post.poster ?? ALICE : undefined);
    }
    if (address === PROFILE_CONTRACT_ADDRESS) return found(profiles[map + text]);
    if (address === moderationConfig!.contractAddress.toLowerCase()) return found(bans[map + text] && JSON.stringify(bans[map + text]));
    throw new Error(`unexpected map ${address}`);
};

const getTx = (hash: string) => {
    const post = posts.find(({ id }) => hashOf(id) === hash)!;
    const { payload } = getMakePostTransactionPayload('makePost', post.message ?? '', null, null, post.media ?? [], post.mediaType ?? []);
    return { hash, type: 'callContract', from: post.payloadFrom ?? post.poster ?? ALICE, to: contract, payload: toHexString(payload.toBytes(), true) };
};

const answerRpc = (method: string, params: string[]) => {
    switch (method) {
    case 'contract_readMap': return readMap(params);
    case 'bcn_transaction': return { result: getTx(params[0]) };
    case 'dna_epoch': return epoch === undefined ? { error: { message: 'down' } } : { result: { epoch } };
    case 'dna_identity': return { result: { state: states[params[0]] ?? 'Undefined' } };
    case 'ipfs_get': return ipfs[params[0]] ? { result: ipfs[params[0]] } : { error: { message: 'timeout' } };
    default: throw new Error(`unexpected ${method}`);
    }
};

const answerIndexer = (url: URL) => {
    const [ , , kind, id ] = url.pathname.split('/');
    if (kind === 'Transaction') {
        const { id: postId, poster = ALICE, channelId = '', replyToPostId = '', state = 8 } = posts.find((post) => hashOf(post.id) === id)!;
        return { result: [
            { eventName: 'makePost', data: [poster, littleEndian(postId, 16), utf8(channelId), utf8(replyToPostId), '0x'] },
            { eventName: 'identity', data: [poster, '0x01', littleEndian(state, 4), littleEndian(3, 4)] },
        ] };
    }
    const start = Number(url.searchParams.get('continuationToken') ?? 0);
    // Newest first, with other transactions between.
    const txs = posts.filter(({ poster = ALICE }) => id === contract || poster === id).sort((a, b) => b.id - a.id).flatMap((post) => [
        { hash: hashOf(post.id), to: CONTRACT_ADDRESS, txReceipt: { success: true, method: 'makePost' } },
        { hash: `0xother${post.id}`, to: CONTRACT_ADDRESS, txReceipt: { success: true, method: 'like' } },
        { hash: `0xfailed${post.id}`, to: CONTRACT_ADDRESS, txReceipt: { success: false, method: 'makePost' } },
        { hash: `0xpayment${post.id}`, to: BOB },
    ]);
    return { result: txs.slice(start, start + 100), ...(txs.length > start + 100 && { continuationToken: String(start + 100) }) };
};

beforeEach(() => {
    posts = [];
    profiles = {};
    bans = {};
    ipfs = {};
    states = {};
    epoch = 247;
    failing = [];
    requests = [];
    servedIndexHtml = indexHtml;
    forgetIndexHtml();
    forgetRememberedTxs();
    forgetRememberedThumbnails();
    slowIpfs = false;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        if (url.pathname === '/index.html') return new Response(servedIndexHtml);

        const { method, params } = init?.body ? JSON.parse(init.body as string) : { method: url.pathname, params: undefined };
        requests.push(method);
        // As a node looking for what no one online has.
        if (slowIpfs && method === 'ipfs_get') await new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('timeout'))));
        if (failing.some((name) => method.includes(name) || params?.[1] === name)) return new Response('', { status: 503 });
        return new Response(JSON.stringify(params ? answerRpc(method, params) : answerIndexer(url)));
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const page = async (path: string) => {
    const response = await handler({ rawPath: `/preview/page/${path}` });
    const tag = (key: string) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)" />`).exec(response.body)?.[1];
    return {
        ...response,
        title: /<title>([^<]*)<\/title>/.exec(response.body)?.[1],
        description: tag('og:description'),
        image: tag('og:image'),
        card: tag('twitter:card'),
        url: tag('og:url'),
        isDefault: response.body === indexHtml,
        maxAge: response.headers['cache-control'].match(/s-maxage=(\d+)/)?.[1],
    };
};

const image = (path: string) => handler({ rawPath: `/preview/image/${path}` });

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
const pngHex = toHexString(Uint8Array.from(PNG), true);

describe('a post\'s page', () => {
    it('names its author and topic, and shows its text and their robohash', async () => {
        posts = [{ id: 5, message: 'Hello  there\n\nworld', channelId: 'r/privacy', state: 7 }];
        profiles[`a:${ALICE}`] = 'alice';

        const result = await page('post/5');

        expect(result).toMatchObject({ statusCode: 200, title: 'alice in r/privacy on Idena Social', description: 'Hello there world', card: 'summary', url: 'https://idena.social/post/5', image: `https://robohash.org/${ALICE}?set=set1`, maxAge: '600' });
        expect(result.body.match(/<title>/g)).toHaveLength(1);
        expect(result.body.match(/og:title/g)).toHaveLength(1);
        // Someone taken for a crawler still gets the app.
        expect(result.body).toContain('<div id="root"></div>');
        expect(result.body).toContain('src="/src/main.tsx"');
    });

    it('shows a Human\'s own picture, and the address of someone without a name', async () => {
        posts = [{ id: 5, message: 'hi' }];
        profiles[`p:${ALICE}`] = 'ipfs://QmPicture';

        expect(await page('post/5')).toMatchObject({ title: '0xa1a1a...1a1a1 on Idena Social', image: `https://idena.social/preview/image/profile/${ALICE}` });
    });

    it('shows its first image across the card', async () => {
        posts = [{ id: 5, media: ['ipfs://QmVideo', 'ipfs://QmImage'], mediaType: ['video/mp4', 'image/png'] }];

        expect(await page('post/5')).toMatchObject({ card: 'summary_large_image', image: 'https://idena.social/preview/image/post/5' });
    });

    it('calls a video without text a video, and leaves out an SVG', async () => {
        posts = [{ id: 5, media: ['ipfs://QmVideo'], mediaType: ['video/mp4'] }, { id: 6, message: 'x', media: ['ipfs://QmSvg'], mediaType: ['image/svg+xml'] }];

        expect(await page('post/5')).toMatchObject({ description: 'Video', card: 'summary' });
        expect(await page('post/6')).toMatchObject({ card: 'summary' });
    });

    it('reads text kept on IPFS', async () => {
        posts = [{ id: 5, message: 'ipfs://QmText' }];
        ipfs.QmText = utf8('A long read');

        expect(await page('post/5')).toMatchObject({ description: 'A long read' });
    });

    it('shows a tagged account\'s address short', async () => {
        posts = [{ id: 5, message: `Hi @${BOB}!` }];

        expect(await page('post/5')).toMatchObject({ description: 'Hi @0xb0b...0b0!' });
    });

    it('can\'t be broken out of by a post\'s text', async () => {
        posts = [{ id: 5, message: '"><script>alert(1)</script> &lt;img src=x onerror=1&gt; $& $\' \u202egnp.exe' }];

        const { body, description } = await page('post/5');

        expect(description).toBe('&quot;&gt;alert(1) &lt;img src=x onerror=1&gt; $&amp; $&#39; gnp.exe');
        expect(body.match(/<script/g)).toHaveLength(indexHtml.match(/<script/g)!.length);
        expect(body).not.toContain('<img');
    });

    it('cuts long text without splitting an emoji', async () => {
        posts = [{ id: 5, message: '😀'.repeat(300) }];

        const { description } = await page('post/5');

        expect(Array.from(description!)).toHaveLength(200);
        expect(description!.endsWith('😀…')).toBe(true);
    });
});

it('serves an index.html from before link previews as it is', async () => {
    posts = [{ id: 5, message: 'hi' }];
    servedIndexHtml = '<title>Idena Social</title>';

    expect(await page('post/5')).toMatchObject({ statusCode: 200, body: servedIndexHtml, maxAge: '60' });
});

describe('finding a post', () => {
    it('finds each of an account\'s posts, over several pages', async () => {
        // 25 posts to a page; ids with growing gaps, as other accounts post too.
        posts = Array.from({ length: 80 }, (_, index) => index * index + 1).map((id) => ({ id, message: `post ${id}` }));

        for (const { id } of posts) {
            forgetRememberedTxs();
            expect((await page(`post/${id}`)).description).toBe(`post ${id}`);
        }
    });

    it('finds a post that isn\'t among the contract\'s latest from its author\'s', async () => {
        posts = [{ id: 1, poster: BOB, message: 'an old one' }, ...Array.from({ length: 60 }, (_, index) => ({ id: index + 2, message: 'x' }))];

        expect(await page('post/1')).toMatchObject({ description: 'an old one', title: '0xb0b0b...0b0b0 on Idena Social' });
        expect(requests).toContain(`/api/Address/${BOB}/Txs`);
    });

    it('asks for a recent post only among the contract\'s latest', async () => {
        posts = Array.from({ length: 20 }, (_, index) => ({ id: index + 1, poster: index % 2 ? BOB : ALICE, message: `post ${index + 1}` }));

        expect(await page('post/14')).toMatchObject({ description: 'post 14', title: '0xb0b0b...0b0b0 on Idena Social' });
        expect(requests.filter((request) => request.startsWith('/api/Address/'))).toEqual([`/api/Address/${contract}/Txs`]);
        // Its place follows from its id: a look at the page, then at the post and its neighbours.
        expect(requests.filter((request) => request.includes('/Events')).length).toBeLessThanOrEqual(8);
    });

    it('takes few requests, and fewer for the picture', async () => {
        posts = Array.from({ length: 25 }, (_, index) => ({ id: index + 1, message: 'x', media: ['ipfs://QmImage'], mediaType: ['image/png'] }));
        ipfs.QmImage = pngHex;

        await page('post/12');
        expect(requests.filter((request) => request.includes('/Events')).length).toBeLessThanOrEqual(12);

        requests = [];
        expect((await image('post/12')).statusCode).toBe(200);
        expect(requests.some((request) => request.startsWith('/api/'))).toBe(false);
    });
});

describe('what isn\'t shown gets the site\'s own preview', () => {
    const post = { id: 5, message: 'secret' };

    it.each<[string, () => void]>([
        ['a post that doesn\'t exist', () => { posts = []; }],
        ['a deleted post', () => { posts = [{ ...post, deleted: true }]; }],
        ['a post hidden by moderators', () => { bans[`t:${hashOf(5)}`] = { moderator: BOB, epoch: 240 }; }],
        ['a post of an account banned for good', () => { bans[`b:${ALICE}`] = { permanent: true, endEpoch: 0 }; }],
        ['a post of an account banned for now', () => { bans[`b:${ALICE}`] = { permanent: false, endEpoch: 248 }; }],
        ['a post of a banned account while the epoch isn\'t known', () => { bans[`b:${ALICE}`] = { permanent: false, endEpoch: 1 }; epoch = undefined; }],
        ['a post in another app\'s channel', () => { posts = [{ ...post, channelId: 'other-app' }]; }],
        ['a post whose payload isn\'t its poster\'s', () => { posts = [{ ...post, payloadFrom: BOB }]; }],
        ['a post whose ban can\'t be read', () => { failing = ['t:']; }],
        ['a post whose account\'s ban can\'t be read', () => { failing = ['b:']; }],
        ['any post while the indexer is down', () => { failing = ['/api/']; }],
        ['any post while the node is down', () => { failing = ['contract_readMap']; }],
    ])('%s', async (_, arrange) => {
        posts = [post];
        arrange();

        expect(await page('post/5')).toMatchObject({ statusCode: 200, isDefault: true, maxAge: '60' });
        expect(await image('post/5')).toMatchObject({ statusCode: 302, headers: { location: 'https://idena.social/link-preview.png' } });
    });

    it('a post of an account on the UI\'s own list', async () => {
        posts = [post];
        const { getModerationSnapshot } = await import('../logic/moderation');
        expect(uiBannedAddresses).toBeInstanceOf(Array);
        getModerationSnapshot().uiAddresses.add(ALICE);

        try {
            expect(await page('post/5')).toMatchObject({ isDefault: true });
            expect(await page(`profile/${ALICE}`)).toMatchObject({ isDefault: true });
        } finally {
            getModerationSnapshot().uiAddresses.delete(ALICE);
        }
    });

    it('but a ban that has ended doesn\'t hide anything', async () => {
        posts = [post];
        bans[`b:${ALICE}`] = { permanent: false, endEpoch: 247 };

        expect(await page('post/5')).toMatchObject({ description: 'secret' });
    });

    it('a banned account\'s profile and picture', async () => {
        bans[`b:${ALICE}`] = { permanent: true, endEpoch: 0 };
        profiles[`a:${ALICE}`] = 'alice';
        profiles[`p:${ALICE}`] = 'ipfs://QmPicture';

        expect(await page(`profile/${ALICE}`)).toMatchObject({ isDefault: true });
        expect(await image(`profile/${ALICE}`)).toMatchObject({ statusCode: 302 });
    });
});

describe('a profile\'s page', () => {
    it('shows the name, short address, bio and a Human\'s picture', async () => {
        states[ALICE] = 'Human';
        profiles = { [`a:${ALICE}`]: 'alice', [`b:${ALICE}`]: 'Builds\nthings', [`p:${ALICE}`]: 'ipfs://QmPicture' };

        expect(await page(`profile/${ALICE}`)).toMatchObject({ title: 'alice (0xa1a1a...1a1a1) on Idena Social', description: 'Builds things', image: `https://idena.social/preview/image/profile/${ALICE}`, url: `https://idena.social/profile/${ALICE}`, card: 'summary', maxAge: '600' });
    });

    it('shows a robohash for anyone else', async () => {
        states[BOB] = 'Newbie';
        profiles[`p:${BOB}`] = 'ipfs://QmPicture';

        expect(await page(`profile/${BOB}`)).toMatchObject({ title: '0xb0b0b...0b0b0 on Idena Social', image: `https://robohash.org/${BOB}?set=set1` });
    });
});

describe('a profile\'s page by name', () => {
    beforeEach(() => {
        states[ALICE] = 'Human';
        profiles = { 'n:alice': ALICE, [`a:${ALICE}`]: 'alice', [`b:${ALICE}`]: 'Builds things', [`p:${ALICE}`]: 'ipfs://QmPicture' };
    });

    it.each(['alice', 'Alice'])('shows what the address\'s does for %s, and keeps the name in its link', async (name) => {
        const byAddress = await page(`profile/${ALICE}`);

        expect(await page(`profile/${name}`)).toMatchObject({ ...byAddress, body: expect.any(String), title: 'alice (0xa1a1a...1a1a1) on Idena Social', url: 'https://idena.social/profile/alice', maxAge: '600' });
    });

    it('shows the site\'s preview when nobody holds the name, and looks again soon', async () => {
        expect(await page('profile/nobody')).toMatchObject({ isDefault: true, maxAge: '60' });
    });

    it('shows the site\'s preview when the name can\'t be looked up, or its holder is banned', async () => {
        failing = ['n:'];
        expect(await page('profile/alice')).toMatchObject({ isDefault: true, maxAge: '60' });

        failing = [];
        bans[`b:${ALICE}`] = { moderator: BOB, epoch: 240, permanent: true };
        expect(await page('profile/alice')).toMatchObject({ isDefault: true });
    });
});

describe('a long video', () => {
    const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5];
    // An "ftyp" box is all of the video readLongVideo looks at.
    const head = Uint8Array.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
    const piece1 = (thumbnail?: string) => toHexString(buildFirstPiece(head, { v: 1, codecs: 'avc1.64001e', duration: 10, size: 116, first: 16, pieces: [{ cid: `bafybei${'a'.repeat(52)}`, size: 100 }], index: [[0, 16]], ...(thumbnail && { thumbnail }) }), true);

    beforeEach(() => {
        posts = [{ id: 5, message: 'My film', media: ['ipfs://QmVideo'], mediaType: ['video/mp4'], state: 7 }];
    });

    it('shows its thumbnail across the card, read once for the page and the picture', async () => {
        ipfs.QmVideo = piece1(btoa(String.fromCharCode(...JPEG)));

        const { body, ...result } = await page('post/5');
        expect(result).toMatchObject({ description: 'My film', card: 'summary_large_image', image: 'https://idena.social/preview/image/post/5', maxAge: '600' });
        expect(body).toContain('content="Video posted by 0xa1a1a...1a1a1"');

        const picture = await image('post/5');
        expect(picture).toMatchObject({ statusCode: 200, headers: { 'content-type': 'image/jpeg' } });
        expect([...atob(picture.body)].map((char) => char.charCodeAt(0))).toEqual(JPEG);
        expect(requests.filter((request) => request === 'ipfs_get')).toHaveLength(1);
    });

    it('from before thumbnails shows its author\'s picture', async () => {
        ipfs.QmVideo = piece1();

        expect(await page('post/5')).toMatchObject({ card: 'summary', image: `https://robohash.org/${ALICE}?set=set1`, maxAge: '600' });
        expect(await image('post/5')).toMatchObject({ statusCode: 302 });
    });

    it('whose node is offline shows its author\'s picture without waiting long, and is tried again soon', async () => {
        slowIpfs = true;
        const start = Date.now();

        expect(await page('post/5')).toMatchObject({ description: 'My film', card: 'summary', image: `https://robohash.org/${ALICE}?set=set1`, maxAge: '60' });
        expect(Date.now() - start).toBeLessThan(4_000);
    });

    it('shows nothing once hidden, its thumbnail included', async () => {
        ipfs.QmVideo = piece1(btoa(String.fromCharCode(...JPEG)));
        expect(await image('post/5')).toMatchObject({ statusCode: 200 });

        bans[`t:${hashOf(5)}`] = { moderator: BOB, epoch: 240 };

        expect(await page('post/5')).toMatchObject({ isDefault: true });
        expect(await image('post/5')).toMatchObject({ statusCode: 302 });
    });
});

describe('pictures', () => {
    it('serves a post\'s image as what it is, from IPFS or the post', async () => {
        posts = [{ id: 5, media: ['ipfs://QmImage'], mediaType: ['image/jpeg'] }, { id: 6, media: [btoa(String.fromCharCode(...PNG))], mediaType: ['image/png'] }];
        ipfs.QmImage = pngHex;

        for (const id of [5, 6]) {
            const response = await image(`post/${id}`);
            expect(response).toMatchObject({ statusCode: 200, isBase64Encoded: true, headers: { 'content-type': 'image/png', 'x-content-type-options': 'nosniff' } });
            expect([...atob(response.body)].map((char) => char.charCodeAt(0))).toEqual(PNG);
        }
    });

    it('doesn\'t serve what isn\'t a picture', async () => {
        posts = [{ id: 5, media: ['ipfs://QmPage'], mediaType: ['image/png'] }];
        ipfs.QmPage = utf8('<html><script>alert(1)</script></html>');

        expect(await image('post/5')).toMatchObject({ statusCode: 302 });
    });
});

it.each(['/', '/preview/page/post/0', '/preview/page/post/v6:12', '/preview/page/post/5/x', '/preview/image/ipfs/QmImage', '/preview/page/profile/me', `/preview/page/profile/${ALICE.slice(0, -1)}`, '/preview/image/profile/alice'])('answers %s with not found, asking nothing', async (rawPath) => {
    expect(await handler({ rawPath })).toMatchObject({ statusCode: 404 });
    expect(requests).toEqual([]);
});
