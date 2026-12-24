import type { EventTransaction, NotificationItem } from '../App.exports';
import type { Message, Post, Tip } from './asyncUtils';
import { createTxHashStore, DELETES_STORE, LIKES_STORE } from './db';
import { decodePrivateMessage, decodePublicMessage, getConversationKey, type DecodedMessage, type MessageReader } from './messageFormat';
import { cachePost } from './postsStore';
import { cacheTip } from './tipsStore';
import { getTopicFromChannelId } from './topics';
import { getNotificationKey, likeEmoji, sanitizeStr } from './utils';
import { findEvent, findIdentityEvent, lowerAddress, readBigEndian, readId, readIdentityDetails, readPostContent, readPostIdText, readText, unverifiedDetails, contractMethods, type DeleteMarker, type LikeAction } from './contract';

// Turns contract v7's transactions into posts, tips, likes, deletes and messages: ids from the events, content from
// the payload the scanner checked. Earlier contracts' are read by preV7.

export const likesStore = createTxHashStore<LikeAction>(LIKES_STORE);
export const deletesStore = createTxHashStore<DeleteMarker>(DELETES_STORE);

// continued: true when the transaction breaks a rule (it's ignored from then on); 'unavailable' when its payload didn't
// match it, so it's tried again in a later session; 'already-captured' when it's been read already.
type Continued = true | 'unavailable' | 'already-captured';

const isLaterId = (id: string, than: string) => BigInt(id) > BigInt(than);

// Where a post belongs: the feed, a topic, or a discussion (then with its post's id). Undefined for a post the app
// doesn't show: in another app's channel, or breaking a rule.
export const readPostPlace = (postId: string, channelId: string, replyToPostId: string, thisChannelId: string, discussPrefix: string): { discussionPostId?: string } | undefined => {
    const discussionPostId = channelId.startsWith(discussPrefix) ? channelId.slice(discussPrefix.length) : undefined;
    const isDiscussionComment = discussionPostId !== undefined && /^[1-9]\d{0,18}$/.test(discussionPostId);
    const isTopicPost = !!getTopicFromChannelId(channelId);

    if (channelId !== thisChannelId && !isDiscussionComment && !isTopicPost) return;
    if (isTopicPost && replyToPostId) return;

    // Ids grow: a reply or comment comes after what it answers.
    if ((replyToPostId && !isLaterId(postId, replyToPostId)) || (isDiscussionComment && !isLaterId(postId, discussionPostId))) return;

    return isDiscussionComment ? { discussionPostId } : {};
};

// Without payloadArgs (hidden or deleted when scanned), the post keeps payloadPending until it shows.
export const getNewPost = async (
    transaction: EventTransaction,
    thisChannelId: string,
    discussPrefix: string,
    postsRef: React.RefObject<Record<string, Post>>,
): Promise<{ newPost?: Post, continued?: Continued }> => {
    const { txHash, timestamp, events = [], payloadArgs, payloadUnavailable } = transaction;

    const event = findEvent(events, contractMethods.makePost);
    const poster = lowerAddress(event?.args[0]);
    const postId = readId(event?.args[1]);
    const channelId = readText(event?.args[2]);
    const replyToPostId = readPostIdText(event?.args[3]);

    if (!poster || !postId || channelId === undefined || replyToPostId === undefined) {
        return { continued: true };
    }

    if (postsRef.current[postId]) {
        return { continued: 'already-captured' };
    }

    const place = readPostPlace(postId, channelId, replyToPostId, thisChannelId, discussPrefix);

    if (!place) {
        return { continued: true };
    }

    const { discussionPostId } = place;
    const isDiscussionComment = discussionPostId !== undefined;

    if (payloadUnavailable) {
        return { continued: 'unavailable' };
    }

    const content = payloadArgs && readPostContent(payloadArgs[0]);

    // The contract refuses such a post: a payload that checked out can't carry one.
    if (payloadArgs && !content) {
        return { continued: true };
    }

    const newPost: Post = {
        timestamp,
        postId,
        poster,
        posterDetails_atTimeOfPost: readIdentityDetails(findIdentityEvent(events, poster)),
        channelId,
        channelPostId: discussionPostId ?? '',
        txHash,
        replyToPostId,
        postLevel: isDiscussionComment ? 'Comment' : replyToPostId ? 'Reply' : 'Post',
        isLike: false,
        message: content ? sanitizeStr(content.message) : '',
        messageResolved: false,
        // Comma-joined, as Post.media holds them (splitPostMedia).
        media: content ? content.media.join(',') : '',
        mediaType: content ? content.mediaType.join(',') : '',
        mediaResolved: false,
        orphaned: false,
        ...(content?.tags.length && { tags: content.tags }),
        ...(!content && { payloadPending: true }),
    };

    await cachePost(newPost);

    return { newPost };
};

export const withPostContent = (post: Post, payloadArgs: Uint8Array[] | undefined): Post | undefined => {
    const content = payloadArgs && readPostContent(payloadArgs[0]);
    if (!content) return;

    return {
        ...post,
        message: sanitizeStr(content.message),
        media: content.media.join(','),
        mediaType: content.mediaType.join(','),
        ...(content.tags.length && { tags: content.tags }),
        messageResolved: false,
        mediaResolved: false,
        payloadPending: false,
    };
};

export const processTip = async (
    transaction: EventTransaction,
    tipsRef: React.RefObject<Record<string, Tip>>,
): Promise<{ newTip?: Tip, continued?: Continued }> => {
    const { txHash, timestamp, events = [] } = transaction;

    if (tipsRef.current[txHash]) {
        return { continued: 'already-captured' };
    }

    const event = findEvent(events, contractMethods.sendTip);
    const tipper = lowerAddress(event?.args[0]);
    const postId = readId(event?.args[2]);

    let amount: bigint;
    let sentAmount: bigint;
    try {
        amount = readBigEndian(event?.args[3] ?? '');
        sentAmount = readBigEndian(event?.args[4] ?? '');
    } catch {
        return { continued: true };
    }

    if (!tipper || !postId || amount <= 0n || sentAmount < amount) {
        return { continued: true };
    }

    const newTip: Tip = {
        postId,
        txHash,
        timestamp,
        tipper,
        tipperDetails_atTimeOfTip: readIdentityDetails(findIdentityEvent(events, tipper)),
        amount: Number(amount),
        leftoverAmount: Number(sentAmount - amount),
    };

    await cacheTip(newTip);

    return { newTip };
};

export const processLike = async (transaction: EventTransaction): Promise<{ likeAction?: LikeAction, continued?: Continued }> => {
    const { txHash, timestamp, events = [], method } = transaction;

    const liked = method === contractMethods.like;
    const event = findEvent(events, liked ? contractMethods.like : contractMethods.unlike);
    const liker = lowerAddress(event?.args[0]);
    const postId = readId(event?.args[1]);

    if (!liker || !postId) {
        return { continued: true };
    }

    const likeAction: LikeAction = {
        txHash,
        postId,
        liker,
        liked,
        timestamp,
        // An unlike has no identity event: it's never shown.
        likerDetails_atTimeOfLike: liked ? readIdentityDetails(findIdentityEvent(events, liker)) : unverifiedDetails,
    };

    await likesStore.put(likeAction);

    return { likeAction };
};

export const processDelete = async (transaction: EventTransaction): Promise<{ deleteMarker?: DeleteMarker, continued?: Continued }> => {
    const { txHash, timestamp, events = [] } = transaction;

    const event = findEvent(events, contractMethods.deletePost);
    const deleter = lowerAddress(event?.args[0]);
    const postId = readId(event?.args[1]);

    if (!deleter || !postId) {
        return { continued: true };
    }

    const deleteMarker: DeleteMarker = { txHash, postId, deleter, timestamp };

    await deletesStore.put(deleteMarker);

    return { deleteMarker };
};

// Deletes are kept by post and deleter: only its author's delete applies to a post (the contract checks it too).
export const getDeleteKey = (postId: string, poster: string) => `${postId}|${poster}`;

export const getDeletedPost = (post: Post): Post => ({
    ...post,
    deleted: true,
    message: '',
    messageResolved: true,
    media: '',
    mediaType: '',
    mediaResolved: true,
    mediaItems: undefined,
    tags: undefined,
    payloadPending: false,
});

// What moderation needs to know whether a post or public message is hidden, before its payload is fetched: hidden
// content is never downloaded.
export const getModerationPreview = (transaction: EventTransaction, poster: string, postId = '') => ({
    postId,
    poster,
    txHash: transaction.txHash,
    timestamp: transaction.timestamp,
    isLike: false,
    postLevel: '',
    replyToPostId: '',
    channelPostId: '',
});

// A like as the likes list shows it: a post that likes postId.
export const getLikePost = (likeAction: LikeAction, likedPost?: Post): Post => ({
    timestamp: likeAction.timestamp,
    postId: `like:${likeAction.txHash}`,
    poster: likeAction.liker,
    posterDetails_atTimeOfPost: likeAction.likerDetails_atTimeOfLike,
    channelId: likedPost?.postLevel === 'Comment' ? likedPost.channelId : '',
    channelPostId: likedPost?.postLevel === 'Comment' ? likedPost.channelPostId : '',
    message: likeEmoji,
    messageResolved: true,
    media: '',
    mediaResolved: true,
    txHash: likeAction.txHash,
    replyToPostId: likeAction.postId,
    postLevel: likedPost?.postLevel === 'Comment' ? 'Comment' : 'Reply',
    isLike: true,
    orphaned: false,
});

// A like of one of your posts, replies or comments notifies you, your own likes too. Its notification points at the
// like's post, as the Notifications page shows it.
export const getLikeNotification = (likeAction: LikeAction, likedPost: Post | undefined, ownAddress: string): NotificationItem | undefined => {
    const owner = ownAddress.toLowerCase();
    if (!likeAction.liked || !owner || likedPost?.poster !== owner) return;
    return { timestamp: likeAction.timestamp, postId: getLikePost(likeAction).postId, type: 'like', read: false };
};

// The key a like's notification has, if it made one: to drop it once the like is undone.
export const getLikeNotificationKey = (likeAction: LikeAction) => getNotificationKey({ timestamp: likeAction.timestamp, postId: getLikePost(likeAction).postId });

// reader: whose key opens private messages; undefined logged out or logged in with an address only, which can read
// public messages only.
export const processMessage = async (
    transaction: EventTransaction,
    reader: MessageReader | undefined,
    messagesRef: React.RefObject<Record<string, Message>>,
): Promise<{ newMessage?: Message, continued?: Continued }> => {
    const { txHash, timestamp, events = [], method, payloadArgs, payloadUnavailable } = transaction;

    const isPublic = method === contractMethods.sendPublicMessage;
    const event = findEvent(events, isPublic ? contractMethods.sendPublicMessage : contractMethods.sendMessage);
    const sender = lowerAddress(event?.args[0]);
    const messageId = readId(event?.args[1]);

    if (!sender || !messageId) {
        return { continued: true };
    }

    if (messagesRef.current[messageId]) {
        return { continued: 'already-captured' };
    }

    if (payloadUnavailable) {
        return { continued: 'unavailable' };
    }

    const content = payloadArgs?.[1];

    let decoded: DecodedMessage | undefined;
    if (content) {
        decoded = isPublic ? decodePublicMessage(content, sender) : reader && await decodePrivateMessage(content, sender, reader);
    }

    if (!decoded) {
        return { continued: true };
    }

    const { kind, body } = decoded;
    const participants = decoded.participants.slice().sort();
    const conversationKey = getConversationKey(kind, participants);
    const replyToMessageId = body.replyToMessageId ?? '';
    const replyToMessage = replyToMessageId ? messagesRef.current[replyToMessageId] : undefined;

    // A reply comes after its message, in the same conversation, so never in a conversation of another kind; nothing
    // replies to a like.
    if (replyToMessageId && (!isLaterId(messageId, replyToMessageId) || replyToMessage?.isLike || (replyToMessage && replyToMessage.conversationKey !== conversationKey))) {
        return { continued: true };
    }

    const text = sanitizeStr(body.text);

    if (!text && !body.media) {
        return { continued: true };
    }

    const newMessage: Message = {
        timestamp,
        txHash,
        messageId,
        sender,
        participants,
        conversationKey,
        channelId: '',
        message: text,
        messageResolved: false,
        media: body.media ?? '',
        mediaType: body.mediaType ?? '',
        mediaResolved: false,
        replyToMessageId,
        tags: [],
        textPassword: body.textPassword ?? '',
        mediaPassword: body.mediaPassword ?? '',
        sendersDetails_atTimeOfMessage: readIdentityDetails(findIdentityEvent(events, sender)),
        isLike: text === likeEmoji && !!replyToMessageId && !body.media,
        orphaned: false,
        kind,
    };

    return { newMessage };
};
