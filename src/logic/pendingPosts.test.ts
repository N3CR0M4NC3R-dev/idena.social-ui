import type { EventTransaction, PostMediaAttachment } from '../App.exports';
import { saveReplyPostId, type Post } from './asyncUtils';
import { unverifiedDetails } from './contract';
import { getNewPost } from './contractScan';
import { readLongVideo } from './longVideo';
import type { PreparedLongVideo } from './longVideoPrepare';
import { createPendingPost, findSentPost, getPendingPostParent, withSentContent, type PendingPost } from './pendingPosts';
import { getMakePostTransactionPayload } from './utils';

// The caches need IndexedDB, which tests don't have.
vi.mock('./postsStore', () => ({ cachePost: vi.fn(async () => undefined) }));
// The browser's HTML parser strips markup from text: tests have no DOM, and only plain text here.
vi.mock('./utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./utils')>()),
    sanitizeStr: (text: string) => text,
}));

const poster = '0xAbcdef2222222222222222222222222222222222';
const toHex = (bytes: Uint8Array) => `0x${Buffer.from(bytes).toString('hex')}`;
const picture = (name = 'picture.webp') => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/webp' });

type Sent = { message?: string, text?: string, storedText?: string, attachments?: PostMediaAttachment[], replyToPostId?: string, channelId?: string };

// As App makes it: storedText is the IPFS url of its text, when it's stored there.
const createPost = ({ message = 'hello', text = message, storedText = message, attachments = [], replyToPostId, channelId }: Sent = {}) => {
    const media = attachments.map(({ ipfsUrl }) => ipfsUrl ?? 'AQID');
    const mediaType = attachments.map(({ file }) => file.type);

    return createPendingPost({
        poster,
        posterDetails: unverifiedDetails,
        message,
        mediaType: mediaType.join(','),
        tags: [],
        replyToPostId,
        channelId,
        held: { message: storedText, media: media.join(',') },
        payloadArgs: getMakePostTransactionPayload('makePost', storedText, replyToPostId ?? null, channelId ?? null, media, mediaType).payload.args!,
        location: 'main',
        text,
        attachments,
    });
};

// As the scan reads it from its block, its content from its payload.
const scan = async ({ payloadArgs, post }: PendingPost, txHash = '0xmined', id = 7) => {
    const idBytes = new Uint8Array(16);
    idBytes[0] = id;
    const utf8Hex = (text: string) => toHex(new TextEncoder().encode(text));
    const transaction: EventTransaction = {
        txHash,
        timestamp: 1_800_000_000,
        method: 'makePost',
        contract: '0x1',
        events: [{ event: 'makePost', args: [poster, toHex(idBytes), utf8Hex(post.channelId), utf8Hex(post.replyToPostId), '0x'] }],
        payloadArgs,
    };

    return (await getNewPost(transaction, '', 'discuss:', { current: {} })).newPost!;
};

const piece2 = `bafkrei${'b'.repeat(52)}`;

const longVideo = (hostedByPoster: boolean): PreparedLongVideo => {
    const box = (type: string) => Uint8Array.from([0, 0, 0, 16, ...Buffer.from(type), 0, 0, 0, 0, 0, 0, 0, 0]);

    return {
        file: new File([new Uint8Array(50)], 'video.mp4', { type: 'video/mp4' }),
        cut: { head: Uint8Array.from(['ftyp', 'moov', 'moof', 'mdat'].flatMap((type) => [...box(type)])), rest: [new Uint8Array(20)] },
        details: { codecs: 'avc1.64001e', duration: 60, index: [[0, 32]] },
        stored: [piece2],
        unmined: [],
        firstCid: 'bafkreipiece1',
        hostedByPoster,
    };
};

describe('a post not in a block yet', () => {
    it('is listed under the post or discussion it\'s in, each under an id of its own', () => {
        const [post, topicPost, reply, comment] = [createPost(), createPost({ channelId: 'r/cats' }), createPost({ replyToPostId: '3' }), createPost({ channelId: 'discuss:5', replyToPostId: '6' })];

        expect([post, topicPost, reply, comment].map(({ kind }) => kind)).toEqual(['post', 'post', 'reply', 'comment']);
        expect([post, topicPost, reply, comment].map(getPendingPostParent)).toEqual(['', '', '3', 'discuss:5']);
        expect(new Set([post, topicPost, reply, comment].map(({ post: { postId } }) => postId)).size).toBe(4);
        expect(comment.post).toMatchObject({ postLevel: 'Comment', channelPostId: '5', replyToPostId: '6', poster: poster.toLowerCase() });
        // The page it's shown on, for the notice when it fails.
        expect([post, topicPost, reply, comment].map(({ path }) => path)).toEqual(['/', '/topics/cats', '/post/3', '/post/5']);
    });

    it.each([
        ['a post', {}],
        ['a reply', { replyToPostId: '3' }],
        ['a comment', { channelId: 'discuss:5' }],
        ['a quoting comment', { channelId: 'discuss:5', replyToPostId: '6' }],
        ['a post with its text on IPFS', { storedText: 'ipfs://text' }],
        ['a post with media, in it and on IPFS', { attachments: [{ file: picture() }, { file: picture(), ipfsUrl: 'ipfs://cid' }] }],
    ])('is recognised once the scan reads it, without knowing its hash: %s', async (_, sent) => {
        const others = [createPost({ message: 'another' }), createPost({ replyToPostId: '99' })];
        const pending = createPost(sent);

        expect(findSentPost([...others, pending], await scan(pending))).toBe(pending);
        expect(findSentPost(others, await scan(pending))).toBeUndefined();
    });

    it('is told from one that says the same by its hash', async () => {
        const [first, second] = [createPost(), createPost()];
        first.txHash = '0xfirst';
        second.txHash = '0xsecond';

        expect(findSentPost([first, second], await scan(second, '0xsecond'))).toBe(second);
        expect(findSentPost([first, second], await scan(second, '0xelsewhere'))).toBeUndefined();
    });

    it('becomes the post the scan read, with the very files it shows, so nothing is downloaded', async () => {
        const pending = createPost({ storedText: 'ipfs://text', attachments: [{ file: picture(), ipfsUrl: 'ipfs://cid' }, { file: picture() }] });
        const scanned = await scan(pending);
        const post = withSentContent(scanned, pending);

        expect(post).toMatchObject({ postId: '7', txHash: '0xmined', timestamp: 1_800_000_000, message: 'hello', messageResolved: true, media: 'ipfs://cid,AQID', mediaResolved: true });
        expect(post.mediaItems!.map(({ cid }) => cid)).toEqual(['cid', '']);
        expect(post.mediaItems!.map(({ file }) => file)).toEqual(pending.post.mediaItems!.map(({ file }) => file));
        post.mediaItems!.forEach(({ file }, index) => expect(file).toBe(pending.post.mediaItems![index].file));
        // The name it has on your computer isn't kept with the post.
        expect(post.mediaItems![0].file.name).toBe('');
    });

    it.each([true, false])('plays a long video in whole, and then from its first piece, as everyone gets it (kept by the poster: %s)', async (hostedByPoster) => {
        const video = longVideo(hostedByPoster);
        const pending = createPost({ message: '', attachments: [{ file: video.file, ipfsUrl: 'ipfs://bafkreipiece1', longVideo: video }] });
        const post = withSentContent(await scan(pending), pending);
        const read = async (file: File) => readLongVideo(new Uint8Array(await file.arrayBuffer()));

        expect(pending.post.mediaItems![0].file.size).toBe(50);
        expect(post.mediaItems![0].cid).toBe('bafkreipiece1');
        expect((await read(post.mediaItems![0].file))?.list).toMatchObject({ pieces: [{ cid: piece2, size: 20 }], ...(hostedByPoster && { hosted: 'poster' }) });
    });
});

describe('the place of a reply', () => {
    const times: Record<string, number> = { a: 10, b: 20, c: 30, early: 5, same: 20, between: 25 };

    const addReplies = (ids: string[], timeOf?: (id: string) => number) => {
        const tree: Record<string, string> = {};
        ids.forEach((id) => {
            const added: Record<string, string> = {};
            saveReplyPostId(id, '1', { orphaned: false } as Post, true, tree, {}, {}, added, {}, {}, timeOf);
            Object.assign(tree, added);
        });

        return Object.keys(tree).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])).map((key) => tree[key]);
    };

    it('is by time: those of blocks the scan gets to later go before yours', () => {
        const timeOf = (id: string) => times[id];

        expect(addReplies(['a', 'c', 'between', 'early', 'b'], timeOf)).toEqual(['early', 'a', 'b', 'between', 'c']);
        // Of the same block: in the order they're read.
        expect(addReplies(['a', 'b', 'same'], timeOf)).toEqual(['a', 'b', 'same']);
        expect(addReplies(['c', 'a'])).toEqual(['c', 'a']);
    });
});
