import { createContext, useContext, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { MediaItem, Message, Post, Poster, RpcClient, Tip } from './logic/asyncUtils';
import type { BrowserStateHistorySettings, Conversation, LongVideoHosting, ModerationRequest, MouseEventLocal, NotificationItem, PostMediaAttachment, ProfileActivity } from './App.exports';
import type { ModeratorRole } from './logic/moderation';
import type { LoginMethod, NodeAccess } from './logic/session';
import type { MessageKind } from './logic/messageFormat';
import type { PendingDelete, PendingStatus, WithPendingStatus } from './logic/pendingActions';
import type { PendingMessage } from './logic/pendingMessages';
import type { PendingPost } from './logic/pendingPosts';
import type { StoringProgress } from './logic/storePacing';

type SetState<T> = Dispatch<SetStateAction<T>>;

// Everything App shares with its routed pages and the post/conversation components they render.
// App builds a fresh value every render, so consumers re-render with it and see the refs' latest .current;
// don't memoize the value, or ref reads during render go stale.
export type AppContextValue = {
    // The node you browse with (see logic/session.ts); logged in with your node, the app uses that one instead.
    nodeUrl: string,
    nodeKey: string,
    nodeAccess: NodeAccess,
    postersAddress: string,
    findPostsWith: string,
    findPostsWithRef: RefObject<string>,
    handleInputFindPostsWithToggle: (value: string) => void,
    indexerApiUrl: string,
    indexerApiUrlRef: RefObject<string>,
    setIndexerApiUrl: SetState<string>,
    indexerApiUrlInvalid: boolean,
    applyIndexerApiUrl: (indexerApiUrl: string) => void,
    messagingDisabled: boolean,
    rpcClientRef: RefObject<RpcClient | undefined>,
    noMorePastBlocks: boolean,

    loginMethod: LoginMethod,
    // Logged in, and the login checked: you can post, message and moderate. Logged in with your address, there's
    // nothing to check: it's true at once, but proves nothing, and there's no key for messages (canUseMessages).
    sessionVerified: boolean,
    // Logged in with a key, yours or your node's, that messages are encrypted and decrypted with.
    canUseMessages: boolean,
    // Logged in with your address: the Idena Web App your transactions open in, to be signed.
    webAppUrl: string,
    // Why you were logged out, if the app did it.
    loginNotice: string,
    logoutHandler: () => void,
    // Opens the login page, which comes back here once you've logged in.
    openLogin: () => void,

    latestPosts: string[],
    latestActivity: string[],
    // Every post, reply, comment, like and tip, newest first, by activity key (logic/activityFeed.ts).
    activityFeed: string[],
    postLatestActivityRef: RefObject<Record<string, number>>,
    postsRef: RefObject<Record<string, Post>>,
    postersRef: RefObject<Record<string, Poster>>,
    replyPostsTreeRef: RefObject<Record<string, string>>,
    deOrphanedReplyPostsTreeRef: RefObject<Record<string, string>>,
    tipsRef: RefObject<Record<string, Tip>>,
    postMediaAttachmentsRef: RefObject<Record<string, PostMediaAttachment[] | undefined>>,
    // The text of posts and messages that weren't sent while their text box wasn't on the page, by the box's id.
    unsentTextsRef: RefObject<Record<string, string>>,
    // The message quoted by one put back in its conversation's composer, '' without one, by conversationKey.
    unsentQuotesRef: RefObject<Record<string, string>>,
    profileActivityRef: RefObject<Record<string, ProfileActivity>>,
    notificationsRef: RefObject<Map<string, NotificationItem>>,
    unreadNotificationsThisVisitRef: RefObject<Set<string>>,
    markAllNotificationsRead: () => void,
    browserStateHistoryRef: RefObject<Record<string, BrowserStateHistorySettings>>,
    setBrowserStateHistorySettings: (pageDomSetting: Partial<BrowserStateHistorySettings>, rerender?: boolean) => void,

    // Those you sent a message in that isn't in a block yet come first.
    latestConversationActivity: string[],
    conversationsRef: RefObject<Record<string, Conversation>>,
    messagesRef: RefObject<Record<string, Message>>,
    messageReadStatusRef: RefObject<Map<string, boolean>>,
    unreadMessagesThisVisitRef: RefObject<Map<string, string>>,
    markAllMessagesRead: () => void,

    inputPostDisabled: boolean,
    submitting: boolean,
    submittingPost: string,
    // While files are stored before a post or message is sent: `post-` or `message-`, then its composer's location.
    storingFiles?: StoringProgress & { attachmentId: string },
    getComposerWarning: (location: string) => string | undefined,
    submittingLike: string,
    submittingTip: string,
    submittingMessage: string,
    // Gives whether it was sent. If not, its text box and media are as they were.
    submitPostHandler: (location: string, replyToPostId?: string, channelId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => Promise<boolean>,
    // Toggles your like, or opens a window with its cost first. One waiting for you to sign is taken back instead.
    submitLikeHandler: (location: string, postId: string) => Promise<void>,
    // tipAmount: in iDNA, as typed. Opens a window with its cost first, or sends it; onSend runs once it's sent.
    submitSendTipHandler: (location: string, tipToPostId: string, tipAmount: string, onSend: () => void) => Promise<void>,
    submitDeletePostHandler: (postId: string) => Promise<void>,
    // Your delete of a post, until it's in a block. One waiting for you to sign can be taken back.
    getPendingDelete: (postId: string) => PendingDelete | undefined,
    cancelPendingDeleteHandler: (postId: string) => void,
    // Gives whether it was sent. If not, its text box and media are as they were.
    submitMessageHandler: (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => Promise<boolean>,
    submitMessageLikeHandler: (emoji: string, location: string, recipients: string[], kind: MessageKind, replyToMessageId: string) => Promise<void>,
    retryPostMediaHandler: (postId: string) => Promise<boolean>,
    // Likes as posts (getLikePost), newest first. These four count what you sent that isn't in a block yet.
    getPostLikes: (postId: string) => WithPendingStatus<Post>[],
    isPostLikedByYou: (postId: string) => boolean,
    // Of your last like or unlike of a post, until it's in a block.
    getPendingLikeStatus: (postId: string) => PendingStatus | undefined,
    // Newest first. pendingStatus: of your last tip, until it's in a block. totalAmount in base units.
    getPostTips: (postId: string) => WithPendingStatus<{ totalAmount: number, tips: WithPendingStatus<Tip>[] }>,
    // Your posts, replies and comments not in a block yet, or that failed, newest first: those of a post or discussion, or
    // the feed's for ''. They aren't among the others, in postsRef and its threads.
    getPendingPosts: (parentId: string) => PendingPost[],
    getPendingPost: (postId: string) => PendingPost | undefined,
    // Your messages not in a block yet, or that failed, newest first: not among the others, in messagesRef.
    getPendingMessages: (conversationKey: string) => PendingMessage[],
    // Your likes of a message that aren't in a block yet, newest first.
    getPendingMessageLikes: (messageId: string) => WithPendingStatus<Message>[],
    // A post's key in lists, or a message's, given messagePrefix and its id: one that was pending keeps its own.
    getPostListKey: (postId: string) => string,
    // Puts a post or message that failed, or that you haven't signed yet, back in a composer: a message's is its
    // conversation's, whose page it opens. Gives whether it did.
    editPendingHandler: (pendingId: string, location: string) => Promise<boolean>,
    dismissPendingHandler: (pendingId: string) => void,
    requestPostContent: (postId: string) => void,
    requestPoster: (address: string) => void,
    retryMessageMediaHandler: (messageId: string) => Promise<boolean>,
    retryProfilePicHandler: (address: string) => Promise<boolean>,

    handleOpenLikesModal: (e: MouseEventLocal, likes: WithPendingStatus<Post | Message>[]) => void,
    handleOpenTipsModal: (e: MouseEventLocal, tips: WithPendingStatus<Tip>[]) => void,
    handleOpenAddMediaModal: (e: MouseEventLocal, location: string, source: string) => void,
    // Whether what you send shows its cost in a window first. For posts and messages, it's one of the two below, whose
    // onSend runs once you send it from there and not when you close it, and is given whether it was sent, once that's
    // known. Likes and tips open theirs by themselves.
    showsCost: boolean,
    handleOpenRpcMakePostModal: (e: MouseEventLocal, location: string, replyToPostId?: string, channelId?: string, onSend?: (sent: Promise<boolean>) => void) => void,
    handleOpenRpcSendMessageModal: (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, onSend?: (sent: Promise<boolean>) => void) => void,
    handleExpandImageModal: (e: MouseEventLocal, items: MediaItem[], index: number) => void,
    handleOpenLongVideoHostingModal: (e: MouseEventLocal, modal: 'longVideoStore' | 'longVideoKeepCopy', video: LongVideoHosting) => void,
    handleSubmitPubkeyModal: (e: MouseEventLocal, address: string) => void,
    // The key private messages to an account are encrypted with: '' when it isn't found.
    lookUpPubkey: (address: string) => Promise<string>,
    handleOpenEditProfileModal: (e: MouseEventLocal) => void,

    moderatorRole: ModeratorRole | undefined,
    // A moderator whose login proves they own the address can show hidden posts: not one logged in with an address.
    canRevealHidden: boolean,
    handleOpenModerationSheet: (e: MouseEventLocal | undefined, request: ModerationRequest) => void,
    revealedPostIdsRef: RefObject<Set<string>>,
    revealPostHandler: (postId: string) => Promise<void>,
    concealPostHandler: (postId: string) => void,
    getProfileActivityPostIds: (address: string) => string[],
    // The Reports tab was seen: redraw the menu badge.
    reportsSeenHandler: () => void,
};

export const AppContext = createContext<AppContextValue | null>(null);

export const useAppContext = () => {
    const appContext = useContext(AppContext);

    if (!appContext) {
        throw new Error('useAppContext must be used inside <AppContext>');
    }

    return appContext;
};
