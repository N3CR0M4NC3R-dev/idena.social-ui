import { secp256k1 } from '@noble/curves/secp256k1';
import { publicKeyToAddress } from 'idena-sdk-js-lite';
import type { EventTransaction, PostMediaAttachment } from '../App.exports';
import type { Message } from './asyncUtils';
import { unverifiedDetails } from './contract';
import { processMessage } from './contractScan';
import { encodePrivateMessage, encodePublicMessage, getConversationKey, type MessageKind } from './messageFormat';
import { createPendingMessage, findSentMessage, withSentMessageContent, type PendingMessage } from './pendingMessages';
import { getSendMessageTransactionPayload } from './utils';

// The browser's HTML parser strips markup from text: tests have no DOM, and only plain text here.
vi.mock('./utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./utils')>()),
    sanitizeStr: (text: string) => text,
}));

const toHex = (bytes: Uint8Array) => `0x${Buffer.from(bytes).toString('hex')}`;
const picture = () => new File([new Uint8Array([1, 2, 3])], 'holiday.webp', { type: 'image/webp' });

const makeAccount = () => {
    const privateKey = secp256k1.utils.randomSecretKey();
    const pubkey = toHex(secp256k1.getPublicKey(privateKey, false));
    return { address: publicKeyToAddress(pubkey).toLowerCase(), pubkey, privateKey };
};

const alice = makeAccount();
const bob = makeAccount();

type Sent = { text?: string, storedText?: string, kind?: MessageKind, media?: PostMediaAttachment, replyToMessageId?: string };

// As App makes it: storedText is the IPFS url of its text, when it's stored there.
const createMessage = async ({ text = 'hello', storedText = text, kind = 'private', media, replyToMessageId }: Sent = {}) => {
    const body = { text: storedText, replyToMessageId, ...(media && { media: media.ipfsUrl ?? 'AQID', mediaType: media.file.type }) };
    const content = kind === 'public' ? encodePublicMessage([alice.address, bob.address], body) : await encodePrivateMessage(kind, [alice, bob].map(({ address, pubkey }) => ({ address, pubkey })), body);

    return createPendingMessage({
        sender: alice.address.toUpperCase().replace('0X', '0x'),
        senderDetails: unverifiedDetails,
        recipients: [bob.address],
        messageKind: kind,
        message: text,
        media,
        replyToMessageId,
        payloadArgs: getSendMessageTransactionPayload('sendMessage', content).payload.args!,
        location: 'main',
        text,
        unsentFiles: [],
    });
};

// As the scan reads it from its block.
const getTransaction = ({ payloadArgs, message }: PendingMessage, txHash = '0xmined'): EventTransaction => {
    const method = message.kind === 'public' ? 'sendPublicMessage' : 'sendMessage';
    const id = new Uint8Array(16);
    id[0] = 7;

    return { txHash, timestamp: 1_800_000_000, method, contract: '0x1', events: [{ event: method, args: [alice.address, toHex(id)] }], payloadArgs };
};

const scan = async (pending: PendingMessage) =>
    (await processMessage(getTransaction(pending), { address: alice.address, privateKey: alice.privateKey }, { current: { 3: { conversationKey: pending.message.conversationKey } as Message } })).newMessage!;

describe('a message not in a block yet', () => {
    it.each(['private', 'clear', 'public'] as const)('is in the conversation it\'ll be in once it is, %s', async (kind) => {
        const pending = await createMessage({ kind, replyToMessageId: '3' });
        const scanned = await scan(pending);

        expect(pending.path).toBe(`/conversation/${getConversationKey(kind, [bob.address, alice.address])}`);
        expect(pending.message.messageId).toBe(pending.id);
        for (const key of ['conversationKey', 'participants', 'sender', 'kind', 'message', 'replyToMessageId', 'isLike'] as const) expect(pending.message[key]).toEqual(scanned[key]);
    });

    it('is recognised once the scan reads it: by its hash, or its content until the node has answered', async () => {
        const [first, second] = [await createMessage(), await createMessage()];

        // Each is encrypted anew, so no two are the same.
        expect(findSentMessage([first, second], getTransaction(second))).toBe(second);

        first.txHash = '0xfirst';
        expect(findSentMessage([first, second], getTransaction(first))).toBeUndefined();
        expect(findSentMessage([first, second], getTransaction(first, '0xfirst'))).toBe(first);
        // From the cache, which has no payload.
        expect(findSentMessage([first, second], { txHash: '0xother' })).toBeUndefined();
    });

    it('tells two public ones that say the same apart by their hash', async () => {
        const [first, second] = [await createMessage({ kind: 'public' }), await createMessage({ kind: 'public' })];
        [first.txHash, second.txHash] = ['0xfirst', '0xsecond'];

        expect(findSentMessage([first, second], getTransaction(second, '0xsecond'))).toBe(second);
        // Sent from elsewhere.
        expect(findSentMessage([first, second], getTransaction(second, '0xelsewhere'))).toBeUndefined();
    });

    it('becomes the message the scan read, with the very file it shows, so nothing is downloaded', async () => {
        const pending = await createMessage({ storedText: 'ipfs://text', media: { file: picture(), ipfsUrl: 'ipfs://cid' } });
        const message = withSentMessageContent(await scan(pending), pending);

        expect(message).toMatchObject({ messageId: '7', txHash: '0xmined', timestamp: 1_800_000_000, message: 'hello', messageResolved: true, media: 'ipfs://cid', mediaResolved: true, cid: 'cid' });
        expect(message.image).toBe(pending.message.image);
        // The name it has on your computer isn't kept with the message.
        expect(message.image!.name).toBe('');
        expect(pending.attachments[0].file.name).toBe('holiday.webp');
    });

    it('shows a sound or video as one', async () => {
        const show = async (type: string) => (await createMessage({ text: '', media: { file: new File([], 'file', { type }) } })).message;

        expect((await show('video/mp4')).video).toBeInstanceOf(File);
        expect((await show('audio/mpeg')).audio).toBeInstanceOf(File);
        expect((await show('audio/mpeg')).image).toBeUndefined();
    });
});
