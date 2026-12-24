import { hexToUint8Array } from 'idena-sdk-js-lite';
import type { EventTransaction } from '../../App.exports';
import { identityStateConversion, type Message, type Post, type Tip } from '../asyncUtils';
import { decrypt } from '../ecies';
import { keccak256 } from '../keccak';
import { cacheMessage } from '../messagesStore';
import { cachePost } from '../postsStore';
import type { UnlockKey } from '../signedTx';
import { cacheTip } from '../tipsStore';
import { getTopicFromChannelId } from '../topics';
import { dna2num, hex2str, hexToDecimal, isValidLowerCaseAddress, likeEmoji, sanitizeStr } from '../utils';
import { contractVersions, getIdPrefix, replyIdsInDecimalFrom } from './contracts';

// Reading transactions sent to the contracts before v7 (contract v7's are read by contractScan). Their events are read
// by their place in the receipt: the action's own first, then, from contract v3 on, the caller's identity.

// A node's receipt (bcn_txReceipt): its events, by their place.
export const readRpcReceiptEvents = (events: { args?: string[] }[] | undefined) => ({
    eventArgs: events?.[0]?.args,
    eventArgs2nd: events?.[1]?.args,
});

// The indexer's events of a transaction: by their place, and the method is the first one's name.
export const readIndexerReceipt = (events: { eventName?: string, data?: string[] }[] | undefined) => ({
    eventArgs: events?.[0]?.data,
    eventArgs2nd: events?.[1]?.data,
    method: events?.[0]?.eventName,
});

// Messages sent to contracts before v6: no one can read them.
export const isMessageReadable = (transaction: { timestamp: number }) => transaction.timestamp > contractVersions.v6.from;

export const getNewPost = async (
    transaction: EventTransaction,
    thisChannelId: string,
    discussPrefix: string,
    postsRef: React.RefObject<Record<string, Post>>,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp } = transaction;

    const replyIdInHex = timestamp < replyIdsInDecimalFrom;
    const beforeContractV3 = timestamp < contractVersions.v3.from;
    const postIdPrefix = getIdPrefix(timestamp);

    if (!beforeContractV3 && !eventArgs2nd?.length) {
        return { continued: true };
    }

    const poster = eventArgs[0];
    const channelId = hex2str(eventArgs[2]);
    const message = sanitizeStr(hex2str(eventArgs[3]));
    const media = hex2str(eventArgs[6]);
    const mediaType = hex2str(eventArgs[7]);

    const postChannelRegex = new RegExp(String.raw`${discussPrefix}[\d]+$`, 'i');
    const isDiscussionComment = postChannelRegex.test(channelId);
    const isTopicPost = !!getTopicFromChannelId(channelId);

    if (channelId !== thisChannelId && !isDiscussionComment && !isTopicPost) {
        return { continued: true };
    }

    if (!message && !(media && mediaType)) {
        return { continued: true };
    }

    let postIdRaw;
    try {
        postIdRaw = hexToDecimal(eventArgs[1]);
    } catch (error) {
        return { continued: true };
    }

    const postId = postIdPrefix + postIdRaw;

    if (postsRef.current[postId]) {
        return { continued: 'already-captured' };
    }

    let replyToPostIdRaw = '';
    try {
        replyToPostIdRaw = replyIdInHex ? hexToDecimal(hex2str(eventArgs[4])) : hex2str(eventArgs[4]);
    } catch (error) {
        return { continued: true };
    }

    const replyToPostId = replyToPostIdRaw ? postIdPrefix + replyToPostIdRaw : '';

    if (isTopicPost && replyToPostId) {
        return { continued: true };
    }

    if (replyToPostId) {
        const replyToPost = postsRef.current[replyToPostId];
        const newReplyExistsAndRespectsTime = replyToPost?.timestamp ? timestamp > replyToPost.timestamp : null;

        if (newReplyExistsAndRespectsTime === false) {
            return { continued: true };
        }

        if (replyToPost?.isLike) {
            return { continued: true };
        }
    }

    let posterDetails_atTimeOfPost;
    try {
        posterDetails_atTimeOfPost = !beforeContractV3 ? {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        } : {
            stake: NaN,
            state: 'Unknown',
            age: NaN,
        };
    } catch (error) {
        return { continued: true };
    }

    const postLevel = isDiscussionComment ? 'Comment' : replyToPostId ? 'Reply' : 'Post';
    const channelPostId = isDiscussionComment ? postIdPrefix + channelId.split(discussPrefix)[1] : '';
    
    const isLike = message === likeEmoji && !!replyToPostId;

    const newPost = {
        timestamp,
        postId,
        poster,
        posterDetails_atTimeOfPost,
        channelId,
        channelPostId,
        txHash,
        replyToPostId,
        postLevel,
        isLike,
        message,
        messageResolved: false,
        media,
        mediaType,
        mediaResolved: false,
        orphaned: false,
    } as Post;

    await cachePost(newPost);

    return { newPost };
};

export const processTip = async (
    transaction: EventTransaction,
    tipsRef: React.RefObject<Record<string, Tip>>,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp } = transaction;

    if (tipsRef.current[txHash]) {
        return { continued: 'already-captured' };
    }

    const beforeContractV3 = timestamp < contractVersions.v3.from;
    const beforeContractV5 = timestamp < contractVersions.v5.from;

    const tipper = eventArgs[0];

    const postIdEventArg = beforeContractV3 ? eventArgs[1] : eventArgs[2];

    let postIdRaw;
    try {
        postIdRaw = hexToDecimal(postIdEventArg);
    } catch (error) {
        return { continued: true };
    }

    const postId = getIdPrefix(timestamp) + postIdRaw;

    const amountEventArg = beforeContractV3 ? eventArgs[2] : eventArgs[3];
    const amount = parseInt(amountEventArg, 16);

    const sentAmountEventArg = beforeContractV5 ? eventArgs[3] : eventArgs[4];
    const sentAmount = parseInt(sentAmountEventArg, 16);

    const leftoverAmount = sentAmount - amount;

    let tipperDetails_atTimeOfTip;
    try {
        tipperDetails_atTimeOfTip = !beforeContractV3 ? {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        } : {
            stake: NaN,
            state: 'Unknown',
            age: NaN,
        };
    } catch (error) {
        return { continued: true };
    }

    const newTip = {
        postId,
        txHash,
        timestamp,
        tipper,
        tipperDetails_atTimeOfTip,
        amount,
        leftoverAmount,
    };

    await cacheTip(newTip);

    return { newTip };
};

export const processMessage = async (
    message: EventTransaction,
    unlockKey: UnlockKey,
    postersAddress: string,
    messagesRef: React.RefObject<Record<string, Message>>,
    thisChannelId: string,
) => {
    const { txHash, eventArgs, eventArgs2nd, timestamp } = message;

    if (!eventArgs2nd?.length) {
        return { continued: true };
    }

    const sender = eventArgs[0];

    // Its id and the id it replies to get the contract's prefix, as posts' do (getIdPrefix).
    let newMessageIdRaw;
    try {
        newMessageIdRaw = hexToDecimal(eventArgs[1]);
    } catch (error) {
        return { continued: true };
    }

    const newMessageId = getIdPrefix(timestamp) + newMessageIdRaw;

    const messageEventRaw = hex2str(eventArgs[2]);

    if (!messageEventRaw) {
        return { continued: true };
    }

    const messageEventHash = hex2str(eventArgs[3]);
    if (!messageEventHash) {
        return { continued: true };
    }

    const encrypted = hex2str(eventArgs[4]);
    if (encrypted !== 'true') {
        return { continued: true };
    }

    const messageEvent = messageEventRaw.split(',');

    if (messageEvent.length < 2) {
        return { continued: true };
    }

    const myPrivateKeyBytes = hexToUint8Array(await unlockKey());

    const iAmSender = sender === postersAddress.toLowerCase();

    let messageDecoded: string | undefined;
    const decryptSuccesses: number[] = [];

    for (let index = 0; index < messageEvent.length; index++) {
        // @ts-ignore: Uint8Array.fromBase64 not recognized yet
        const encryptedMessage = Uint8Array.fromBase64(messageEvent[index]);
        
        try {
            const myMessageDecrypted = await decrypt(myPrivateKeyBytes, encryptedMessage);
            decryptSuccesses.push(index);

            if (decryptSuccesses.length > 1 && messageEvent.length > 2) {
                return { continued: true };
            }

            messageDecoded = new TextDecoder().decode(myMessageDecrypted);

            const rawMessageHash = keccak256(messageDecoded);

            if (rawMessageHash !== messageEventHash) {
                return { continued: true };
            }
        } catch (error) {
            if (index === 0 && iAmSender) {
                return { continued: true };
            }
        }
    }

    if (!decryptSuccesses.length) {
        return { continued: true };
    }

    const [ participantsRaw, channelId, inputText, textPassword, replyToMessageIdRaw, mediaArray, mediaTypeArray, mediaPassword, tags ] = JSON.parse(messageDecoded!);

    const replyToMessageId = replyToMessageIdRaw ? getIdPrefix(timestamp) + replyToMessageIdRaw : '';

    const media = mediaArray[0] ?? '';
    const mediaType = mediaTypeArray[0] ?? '';

    const sanitizedInputText = sanitizeStr(inputText);

    if (!sanitizedInputText && !(media && mediaType)) {
        return { continued: true };
    }

    if (messagesRef.current[newMessageId]) {
        return { continued: 'already-captured' };
    }

    if (channelId !== thisChannelId) {
        return { continued: true };
    }

    if (replyToMessageId && parseInt(replyToMessageIdRaw) >= parseInt(newMessageIdRaw)) {
        return { continued: true };
    }

    if (replyToMessageId && messagesRef.current[replyToMessageId]?.isLike) {
        return { continued: true };
    }

    if (participantsRaw.length !== messageEvent.length) {
        return { continued: true };
    }

    if (participantsRaw[0] !== sender) {
        return { continued: true };
    }

    if (participantsRaw.length > 2 && new Set(participantsRaw).size !== participantsRaw.length) {
        return { continued: true };
    }

    for (let index = 0; index < participantsRaw.length; index++) {
        const participant = participantsRaw[index];

        if (!isValidLowerCaseAddress(participant)) {
            return { continued: true };
        }
    }

    const selfParticipants = participantsRaw.filter((participant: string) => participant === postersAddress.toLowerCase());
    if (selfParticipants.length !== decryptSuccesses.length) {
        return { continued: true };
    }

    for (let index = 0; index < decryptSuccesses.length; index++) {
        const jindex = decryptSuccesses[index];

        if (participantsRaw[jindex] !== postersAddress.toLowerCase()) {
            return { continued: true };
        }
    }

    const participants = participantsRaw.map((item: string) => item.toLowerCase()).sort();
    const conversationKey = keccak256(participants.join('-'));

    let sendersDetails_atTimeOfMessage;
    try {
        sendersDetails_atTimeOfMessage = {
            stake: eventArgs2nd[1] === '0x' ? 0 : Number(dna2num(parseInt(eventArgs2nd[1], 16)).toFixed(0)),
            state: identityStateConversion[Number(hexToDecimal(eventArgs2nd[2]))],
            age: Number(hexToDecimal(eventArgs2nd[3])),
        };
    } catch (error) {
        return { continued: true };
    }

    const isLike = sanitizedInputText === likeEmoji && !!replyToMessageId;

    const newMessage: Message = {
        timestamp,
        txHash,
        messageId: newMessageId,
        message: sanitizedInputText,
        messageResolved: false,
        media,
        mediaType,
        mediaResolved: false,
        sender,
        participants,
        conversationKey,
        channelId,
        replyToMessageId,
        tags,
        textPassword,
        mediaPassword,
        sendersDetails_atTimeOfMessage,
        isLike,
        orphaned: false,
        // Contract v6's messages are all private: their recipients are hidden.
        kind: 'private',
    };

    await cacheMessage(newMessage, postersAddress, unlockKey);

    return { newMessage };
};
