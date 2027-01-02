import type { PostMediaAttachment } from '../App.exports';
import type { Message } from './asyncUtils';
import type { IdentityDetails } from './contract';
import { getMediaKind } from './media';
import { getConversationKey, type MessageKind } from './messageFormat';
import { startPending, type PendingContent } from './pendingContent';
import { sanitizeStr } from './utils';

// Your messages not in a block yet, or that failed (pendingContent.ts).

export type PendingMessage = PendingContent & {
    kind: 'message',
    // As it's shown, under its pending id.
    message: Message,
    // Once read from its block: it still shows until the scan step that read it lists it in its conversation.
    messageId?: string,
};

type SentMessage = Pick<PendingMessage, 'payloadArgs' | 'location' | 'text' | 'unsentFiles'> & {
    sender: string,
    senderDetails: IdentityDetails,
    recipients: string[],
    messageKind: MessageKind,
    // Its text as it's sent, its tags as addresses.
    message: string,
    media?: PostMediaAttachment,
    replyToMessageId?: string,
};

export const createPendingMessage = (sent: SentMessage): PendingMessage => {
    const { payloadArgs, location, text, unsentFiles, sender, senderDetails, recipients, messageKind, message, media, replyToMessageId = '' } = sent;
    const participants = [sender, ...recipients].map((participant) => participant.toLowerCase()).sort();
    const conversationKey = getConversationKey(messageKind, participants);
    const pending = startPending();

    return {
        ...pending,
        kind: 'message',
        path: `/conversation/${conversationKey}`,
        message: {
            timestamp: Math.floor(Date.now() / 1000),
            txHash: '',
            messageId: pending.id,
            sender: sender.toLowerCase(),
            participants,
            conversationKey,
            channelId: '',
            message: sanitizeStr(message),
            messageResolved: true,
            media: '',
            mediaResolved: true,
            replyToMessageId,
            ...(media && { [getMediaKind(media.file.type)]: new File([media.file], '', { type: media.file.type }) }),
            tags: [],
            textPassword: '',
            mediaPassword: '',
            sendersDetails_atTimeOfMessage: senderDetails,
            isLike: false,
            orphaned: false,
            kind: messageKind,
        },
        payloadArgs,
        location,
        text,
        attachments: media ? [media] : [],
        unsentFiles,
    };
};

const isSameContent = (a?: Uint8Array, b?: Uint8Array) => !!a && !!b && a.length === b.length && a.every((byte, index) => byte === b[index]);

// Your message, or like of one, that the scan read: by its transaction, or else by its content, for one read before the
// node has answered.
export const findSentMessage = <T extends { txHash?: string, payloadArgs?: Uint8Array[] }>(sent: T[], { txHash, payloadArgs }: { txHash: string, payloadArgs?: Uint8Array[] }) =>
    sent.find((pending) => pending.txHash === txHash)
    ?? sent.find((pending) => !pending.txHash && isSameContent(pending.payloadArgs?.[1], payloadArgs?.[1]));

// The message the scanner read, with the text and media you sent, which needn't be downloaded then: the same file, so that
// a picture doesn't flash.
export const withSentMessageContent = (message: Message, { message: shown }: PendingMessage): Message => ({
    ...message,
    message: shown.message,
    messageResolved: !!shown.message,
    ...(message.media && {
        mediaResolved: true,
        image: shown.image,
        video: shown.video,
        audio: shown.audio,
        cid: message.media.startsWith('ipfs://') ? message.media.slice('ipfs://'.length) : '',
    }),
});
