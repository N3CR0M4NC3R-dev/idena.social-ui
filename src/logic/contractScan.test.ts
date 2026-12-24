import { secp256k1 } from '@noble/curves/secp256k1';
import { publicKeyToAddress } from 'idena-sdk-js-lite';
import type { EventTransaction } from '../App.exports';
import type { Message, Post, Tip } from './asyncUtils';
import { encodePrivateMessage, encodePublicMessage, getConversationKey } from './messageFormat';
import { likeEmoji } from './utils';
import { unverifiedDetails, type ContractEvent, type LikeAction } from './contract';
import {
    getDeletedPost,
    getDeleteKey,
    getLikeNotification,
    getLikeNotificationKey,
    getLikePost,
    getModerationPreview,
    getNewPost,
    processDelete,
    processLike,
    processMessage,
    processTip,
    withPostContent,
} from './contractScan';

// The caches need IndexedDB, which tests don't have.
vi.mock('./postsStore', () => ({ cachePost: vi.fn(async () => undefined) }));
vi.mock('./tipsStore', () => ({ cacheTip: vi.fn(async () => undefined) }));
// The browser's HTML parser strips markup from text: tests have no DOM, and only plain text here.
vi.mock('./utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./utils')>()),
    sanitizeStr: (text: string) => text,
}));
vi.mock('./db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./db')>()),
    createTxHashStore: () => ({ load: async () => ({}), put: async () => undefined, clear: async () => undefined }),
}));

const toHex = (bytes: Uint8Array) => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
const utf8Hex = (text: string) => toHex(new TextEncoder().encode(text));

// As the contract emits them: ids as 16 little-endian bytes, amounts and stakes big-endian, state and age as u32 LE.
const idHex = (id: number) => {
    const bytes = new Uint8Array(16);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(id), true);
    return toHex(bytes);
};
const u32Hex = (value: number) => {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value, true);
    return toHex(bytes);
};
const bigEndianHex = (value: bigint) => {
    const bytes = new Uint8Array(16);
    for (let index = 15; index >= 0; index--) {
        bytes[index] = Number(value & 0xffn);
        value >>= 8n;
    }
    return toHex(bytes);
};

const DNA = 10n ** 18n;
const poster = '0x2222222222222222222222222222222222222222';
const someoneElse = '0x3333333333333333333333333333333333333333';

// A Human of age 5 with 1,000 iDNA staked.
const identityEvent = (address: string): ContractEvent => ({ event: '_identity', args: [address, bigEndianHex(1000n * DNA), u32Hex(8), u32Hex(5)] });

const transaction = (method: string, events: ContractEvent[], extra: Partial<EventTransaction> = {}): EventTransaction => ({
    txHash: `0x${'ab'.repeat(32)}`,
    timestamp: 1_800_000_000,
    method,
    contract: '0x1111111111111111111111111111111111111111',
    events,
    ...extra,
});

const postArgs = (content: unknown) => [new TextEncoder().encode(JSON.stringify(content))];

const makePostTx = (id: number, { channelId = '', replyToPostId = '', content, extra }: { channelId?: string, replyToPostId?: string, content?: unknown, extra?: Partial<EventTransaction> } = {}) => transaction(
    'makePost',
    [{ event: 'makePost', args: [poster, idHex(id), utf8Hex(channelId), utf8Hex(replyToPostId), '0x'] }, identityEvent(poster)],
    { payloadArgs: content === undefined ? undefined : postArgs(content), ...extra },
);

const ref = <T,>(current: T) => ({ current }) as React.RefObject<T>;

describe('posts', () => {
    it('reads a post from its event, and its content from its payload', async () => {
        const { newPost, continued } = await getNewPost(makePostTx(7, { content: { message: 'hello', media: ['ipfs://a', 'ipfs://b'], mediaType: ['image/png', 'video/mp4'] } }), '', 'discuss:', ref({}));

        expect(continued).toBeUndefined();
        expect(newPost).toMatchObject({
            postId: '7',
            poster,
            posterDetails_atTimeOfPost: { stake: 1000, state: 'Human', age: 5 },
            postLevel: 'Post',
            replyToPostId: '',
            message: 'hello',
            media: 'ipfs://a,ipfs://b',
            mediaType: 'image/png,video/mp4',
            isLike: false,
        });
        expect(newPost!.payloadPending).toBeUndefined();
    });

    it('takes ids from the event, never from the payload', async () => {
        const { newPost } = await getNewPost(makePostTx(9, { replyToPostId: '3', content: { message: 'hi', replyToPostId: '8' } }), '', 'discuss:', ref({}));

        expect(newPost).toMatchObject({ postId: '9', replyToPostId: '3', postLevel: 'Reply' });
    });

    it('reads comments and topic posts', async () => {
        const comment = await getNewPost(makePostTx(12, { channelId: 'discuss:10', replyToPostId: '11', content: { message: 'a comment' } }), '', 'discuss:', ref({}));
        expect(comment.newPost).toMatchObject({ postLevel: 'Comment', channelPostId: '10', replyToPostId: '11' });
    });

    it('refuses what the contract wouldn\'t emit: a reply before what it replies to, another channel', async () => {
        expect((await getNewPost(makePostTx(3, { replyToPostId: '3', content: { message: 'x' } }), '', 'discuss:', ref({}))).continued).toBe(true);
        expect((await getNewPost(makePostTx(3, { channelId: 'discuss:5', content: { message: 'x' } }), '', 'discuss:', ref({}))).continued).toBe(true);
        expect((await getNewPost(makePostTx(3, { channelId: 'elsewhere', content: { message: 'x' } }), '', 'discuss:', ref({}))).continued).toBe(true);
    });

    it('refuses a post its payload says the contract would have refused', async () => {
        expect((await getNewPost(makePostTx(4, { content: { message: '' } }), '', 'discuss:', ref({}))).continued).toBe(true);
        expect((await getNewPost(makePostTx(4, { content: { media: ['ipfs://a'], mediaType: [] } }), '', 'discuss:', ref({}))).continued).toBe(true);
    });

    it('keeps a post without its payload pending, and one whose payload didn\'t match for later', async () => {
        const pending = await getNewPost(makePostTx(5), '', 'discuss:', ref({}));
        expect(pending.newPost).toMatchObject({ postId: '5', message: '', media: '', payloadPending: true });

        const unavailable = await getNewPost(makePostTx(5, { extra: { payloadUnavailable: true } }), '', 'discuss:', ref({}));
        expect(unavailable).toEqual({ continued: 'unavailable' });
    });

    it('fills in a pending post once its payload is fetched', async () => {
        const { newPost } = await getNewPost(makePostTx(5), '', 'discuss:', ref({}));
        const withContent = withPostContent(newPost!, postArgs({ message: 'later' }));

        expect(withContent).toMatchObject({ postId: '5', message: 'later', payloadPending: false, messageResolved: false });
        expect(withPostContent(newPost!, postArgs({ message: '' }))).toBeUndefined();
        expect(withPostContent(newPost!, undefined)).toBeUndefined();
    });

    it('keeps the accounts a post lists as tagged, also once its payload is fetched', async () => {
        const content = { message: 'ipfs://cid', tags: [someoneElse] };
        const { newPost } = await getNewPost(makePostTx(5, { content }), '', 'discuss:', ref({}));
        const { newPost: pending } = await getNewPost(makePostTx(5), '', 'discuss:', ref({}));
        const { newPost: untagged } = await getNewPost(makePostTx(5, { content: { message: 'hi' } }), '', 'discuss:', ref({}));

        expect(newPost!.tags).toEqual([someoneElse]);
        expect(pending!.tags).toBeUndefined();
        expect(withPostContent(pending!, postArgs(content))!.tags).toEqual([someoneElse]);
        expect(untagged!).not.toHaveProperty('tags');
    });

    it('recognises a post already read', async () => {
        const posts = ref<Record<string, Post>>({ '6': { postId: '6' } as Post });
        expect((await getNewPost(makePostTx(6, { content: { message: 'x' } }), '', 'discuss:', posts)).continued).toBe('already-captured');
    });

    it('counts a post without an identity event as unverified', async () => {
        const tx = makePostTx(8, { content: { message: 'x' } });
        tx.events = tx.events!.slice(0, 1);
        expect((await getNewPost(tx, '', 'discuss:', ref({}))).newPost!.posterDetails_atTimeOfPost).toEqual(unverifiedDetails);
    });
});

describe('deletes', () => {
    it('reads a delete, applied only to its author\'s post', async () => {
        const { deleteMarker } = await processDelete(transaction('deletePost', [{ event: 'deletePost', args: [poster, idHex(7)] }]));

        expect(deleteMarker).toMatchObject({ postId: '7', deleter: poster });
        expect(getDeleteKey('7', poster)).not.toBe(getDeleteKey('7', someoneElse));
    });

    it('removes what a deleted post held, keeping its place in its thread', () => {
        const post = { postId: '7', poster, message: 'hello', media: 'ipfs://a', mediaType: 'image/png', replyToPostId: '3', postLevel: 'Reply', payloadPending: true, tags: [someoneElse] } as Post;
        const deleted = getDeletedPost(post);

        expect(deleted).toMatchObject({ postId: '7', poster, replyToPostId: '3', postLevel: 'Reply', deleted: true, message: '', media: '', mediaType: '', payloadPending: false });
        expect(deleted.mediaItems).toBeUndefined();
        expect(deleted.tags).toBeUndefined();
    });

    it('refuses a delete without its event', async () => {
        expect((await processDelete(transaction('deletePost', [{ event: 'like', args: [poster, idHex(7)] }]))).continued).toBe(true);
    });
});

describe('likes', () => {
    it('reads likes and unlikes; only a like carries its liker\'s identity', async () => {
        const like = await processLike(transaction('like', [{ event: 'like', args: [poster, idHex(7)] }, identityEvent(poster)]));
        expect(like.likeAction).toMatchObject({ postId: '7', liker: poster, liked: true, likerDetails_atTimeOfLike: { state: 'Human' } });

        const unlike = await processLike(transaction('unlike', [{ event: 'unlike', args: [poster, idHex(7)] }]));
        expect(unlike.likeAction).toMatchObject({ postId: '7', liker: poster, liked: false, likerDetails_atTimeOfLike: unverifiedDetails });
    });

    it('shows a like as a post that likes the post', () => {
        const likeAction: LikeAction = { txHash: '0xlike', postId: '7', liker: poster, liked: true, timestamp: 5, likerDetails_atTimeOfLike: unverifiedDetails };

        expect(getLikePost(likeAction)).toMatchObject({ postId: 'like:0xlike', replyToPostId: '7', poster, isLike: true, message: likeEmoji, postLevel: 'Reply' });
        expect(getLikePost(likeAction, { postLevel: 'Comment', channelId: 'discuss:3', channelPostId: '3' } as Post)).toMatchObject({ postLevel: 'Comment', channelPostId: '3' });
    });

    it('notifies the liked post\'s poster of a like, keyed like its notification', () => {
        const owner = '0x' + 'b'.repeat(40);
        const likeAction: LikeAction = { txHash: '0xlike', postId: '7', liker: poster, liked: true, timestamp: 5, likerDetails_atTimeOfLike: unverifiedDetails };
        const ownPost = { postId: '7', poster: owner } as Post;

        const notification = getLikeNotification(likeAction, ownPost, owner.toUpperCase());
        expect(notification).toEqual({ timestamp: 5, postId: 'like:0xlike', type: 'like', read: false });
        expect(getLikeNotificationKey(likeAction)).toBe('5|like:0xlike');

        // your own like too
        expect(getLikeNotification({ ...likeAction, liker: owner }, ownPost, owner)).toMatchObject({ type: 'like' });

        // not loaded yet, someone else's, an unlike
        expect(getLikeNotification(likeAction, undefined, owner)).toBeUndefined();
        expect(getLikeNotification(likeAction, { ...ownPost, poster: poster }, owner)).toBeUndefined();
        expect(getLikeNotification({ ...likeAction, liked: false }, ownPost, owner)).toBeUndefined();
        // logged out
        expect(getLikeNotification(likeAction, { ...ownPost, poster: '' }, '')).toBeUndefined();
    });
});

describe('tips', () => {
    const tipTx = (tip: bigint, sent: bigint) => transaction('sendTip', [{ event: 'sendTip', args: [poster, someoneElse, idHex(7), bigEndianHex(tip), bigEndianHex(sent)] }, identityEvent(poster)]);

    it('reads a tip in base units, and what was sent beyond it', async () => {
        const { newTip } = await processTip(tipTx(15n * DNA / 10n, 2n * DNA), ref<Record<string, Tip>>({}));

        expect(newTip).toMatchObject({ postId: '7', tipper: poster, amount: 1.5e18, leftoverAmount: 0.5e18 });
    });

    it('refuses a tip of nothing, or more than was sent', async () => {
        expect((await processTip(tipTx(0n, DNA), ref({}))).continued).toBe(true);
        expect((await processTip(tipTx(2n * DNA, DNA), ref({}))).continued).toBe(true);
    });
});

const makeAccount = () => {
    const privateKey = secp256k1.utils.randomSecretKey();
    const pubkey = toHex(secp256k1.getPublicKey(privateKey, false));
    const address = publicKeyToAddress(pubkey).toLowerCase();
    return { address, pubkey, reader: { address, privateKey } };
};

describe('messages', () => {
    const alice = makeAccount();
    const bob = makeAccount();
    const carol = makeAccount();

    const messageTx = (method: 'sendMessage' | 'sendPublicMessage', id: number, sender: string, content?: Uint8Array) => transaction(
        method,
        [{ event: method, args: [sender, idHex(id)] }, identityEvent(sender)],
        { payloadArgs: content && [new TextEncoder().encode('{}'), content], txHash: `0x${id.toString(16).padStart(64, '0')}` },
    );

    it('reads a public message without a key, signed by its sender', async () => {
        const content = encodePublicMessage([alice.address, bob.address], { text: 'hi all' });
        const { newMessage } = await processMessage(messageTx('sendPublicMessage', 3, alice.address, content), undefined, ref({}));

        expect(newMessage).toMatchObject({
            messageId: '3',
            sender: alice.address,
            kind: 'public',
            message: 'hi all',
            participants: [alice.address, bob.address].sort(),
            conversationKey: getConversationKey('public', [alice.address, bob.address]),
            sendersDetails_atTimeOfMessage: { state: 'Human' },
        });
    });

    it('reads a private message with a participant\'s key only', async () => {
        const content = await encodePrivateMessage('private', [alice, bob].map(({ address, pubkey }) => ({ address, pubkey })), { text: 'secret' });
        const tx = messageTx('sendMessage', 4, alice.address, content);

        expect((await processMessage(tx, bob.reader, ref({}))).newMessage).toMatchObject({ kind: 'private', message: 'secret' });
        expect((await processMessage(tx, carol.reader, ref({}))).continued).toBe(true);
        expect((await processMessage(tx, undefined, ref({}))).continued).toBe(true);
    });

    it('refuses a message whose content another sender made', async () => {
        const content = encodePublicMessage([alice.address, bob.address], { text: 'mine' });
        expect((await processMessage(messageTx('sendPublicMessage', 5, bob.address, content), undefined, ref({}))).continued).toBe(true);
    });

    it('takes a reply only after its message, in the same conversation', async () => {
        const publicReply = encodePublicMessage([alice.address, bob.address], { text: 're', replyToMessageId: '3' });

        expect((await processMessage(messageTx('sendPublicMessage', 2, alice.address, publicReply), undefined, ref({}))).continued).toBe(true);

        const privateParent = { messageId: '3', conversationKey: getConversationKey('private', [alice.address, bob.address]), isLike: false } as Message;
        expect((await processMessage(messageTx('sendPublicMessage', 6, alice.address, publicReply), undefined, ref({ '3': privateParent }))).continued).toBe(true);

        const publicParent = { ...privateParent, conversationKey: getConversationKey('public', [alice.address, bob.address]) };
        expect((await processMessage(messageTx('sendPublicMessage', 6, alice.address, publicReply), undefined, ref({ '3': publicParent }))).newMessage).toMatchObject({ replyToMessageId: '3' });
    });

    it('reads a like of a message', async () => {
        // The sender is always the first participant.
        const content = encodePublicMessage([bob.address, alice.address], { text: likeEmoji, replyToMessageId: '3' });
        expect((await processMessage(messageTx('sendPublicMessage', 7, bob.address, content), undefined, ref({}))).newMessage).toMatchObject({ isLike: true });
    });

    it('leaves a message whose payload didn\'t match for later, and recognises one already read', async () => {
        const tx = { ...messageTx('sendPublicMessage', 8, alice.address), payloadUnavailable: true };
        expect((await processMessage(tx, undefined, ref({}))).continued).toBe('unavailable');

        const content = encodePublicMessage([alice.address, bob.address], { text: 'x' });
        expect((await processMessage(messageTx('sendPublicMessage', 8, alice.address, content), undefined, ref({ '8': {} as Message }))).continued).toBe('already-captured');
    });
});

describe('moderation preview', () => {
    it('gives moderation what it checks before a payload is fetched', () => {
        const tx = makePostTx(7);
        expect(getModerationPreview(tx, poster, '7')).toEqual({ postId: '7', poster, txHash: tx.txHash, timestamp: tx.timestamp, isLike: false, postLevel: '', replyToPostId: '', channelPostId: '' });
    });
});
