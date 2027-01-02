import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import Modal from 'react-modal';
import { IdenaApprovedAds, type ApprovedAd } from 'idena-approved-ads';
import { type Post, type Poster, type Tip, saveReplyPostId, deOrphanReplyPosts, submitPost, submitSendTip, prepareMediaAttachment, getPastTxsWithIdenaIndexerApi, getRpcClient, type RpcClient, getNewPostLatestActivity, getblockTxsWithIdenaIndexerApi, getBlockAtWithIdenaIndexerApi, getLastBlockWithIdenaIndexerApi, submitMessage, buildMessageBody, getLikeCall, getSendTipCall, resolveNewTextForPosts, resolveNewMediaForPosts, type Message, getPubkeyWithIdenaIndexerApi, getPubkeyWithRpc, buildMessageContent, type PostTips, getTxEventsWithIdenaIndexerApi, getMedia, getMessage, getPosterPromise, resolveNewTextForMessages, resolveNewMediaForMessages, getTxWithIdenaIndexerApi, hasRetryableMediaError, hasRetryablePostMediaError, IndexerRateLimitedError, getErrorLoadingMediaFile, getPostMedia, type MessagePromise, type MediaPromise, type MediaItem, type PostMediaPromise, postNeedsContent, isPostTextOnIpfs, isPostMediaOnIpfs, submitLike, submitDeletePost, getPayloadWithRpc, getPayloadWithIndexerApiOrRpc, getNameHolderWithRpc, TEXT_NOT_LOADED } from './logic/asyncUtils';
import { allContractMethods, CONTRACT_ADDRESS, CONTRACT_FIRST_BLOCK, CONTRACT_FROM, contractMethods, findEvent, isLaterLikeAction, lowerAddress, payloadMethods, readId, readIndexerEvents, readRpcEvents, tipToBaseUnits, unverifiedDetails, type DeleteMarker, type IdentityDetails, type LikeAction } from './logic/contract';
import { deletesStore, getDeletedPost, getDeleteKey, getLikeNotification, getLikeNotificationKey, getLikePost, getModerationPreview, getNewPost, likesStore, processDelete, processLike, processMessage, processTip, withPostContent } from './logic/contractScan';
import * as preV7 from './logic/preV7';
import { getConversationKey, type MessageBody, type MessageKind, type MessageReader } from './logic/messageFormat';
import { hexToUint8Array } from 'idena-sdk-js-lite';
import { extractPubkeyAddressFromPrivateKey, filterIndexerApiBalanceUpdates, filterTransactionsByCutoffTimestamp, getContractAt, getDisplayAddress, getNextContract, getNotifications, getNotificationKey, getInlineMediaBytes, getMakePostTransactionPayload, getMaxPostMedia, getSendMessageTransactionPayload, hasLongVideo, getTextAndMediaForPost, getTimestampFromIndexerApi, isObjectEmpty, isProfilePicUnavailable, likeEmoji } from './logic/utils';
import IdenaAdPng from './assets/idena_ad.png';
import IdenaAdThumbPng from './assets/idena_ad_thumb.png';
import IdenaLogo from './assets/idena_logo.png';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { defaultProfileActivity, discussPrefix, messagePrefix, modalClassNames, termsOfServiceUrl, thisChannelId, zeroAddress, type ModerationRequest, type BrowserStateHistorySettings, type Conversation, type EventTransaction, type LongVideoHosting, type MouseEventLocal, type PostFinderTransaction, type NotificationItem, type PostMediaAttachment, type ProfileActivity, type TransactionCached } from './App.exports';
import { AppContext, type AppContextValue } from './AppContext';
import ModalSendCostComponent, { type SendToConfirm } from './components/ModalSendCostComponent';
import ModalLikesTipsComponent from './components/ModalLikesTipsComponent';
import ModalAddMediaComponent from './components/ModalAddMediaComponent';
import ModalRpcMakePostComponent from './components/ModalRpcMakePostComponent';
import ModalExpandImageComponent from './components/ModalExpandImageComponent';
import MenuComponent from './components/MenuComponent';
import AccountComponent from './components/AccountComponent';
import ModalRpcSendMessageComponent from './components/ModalRpcSendMessageComponent';
import ScanBlocksComponent from './components/ScanBlocksComponent';
import ModalSubmitPubkeyComponent from './components/ModalSubmitPubkeyComponent';
import ModalEditProfileComponent from './components/ModalEditProfileComponent';
import ModalLongVideoComponent from './components/ModalLongVideoComponent';
import ModalLongVideoKeepCopyComponent from './components/ModalLongVideoKeepCopyComponent';
import ModalLongVideoStoreComponent from './components/ModalLongVideoStoreComponent';
import { sendProfileCall, type PreparedProfileCall } from './logic/profileEdit';
import ScrollToTopButtonComponent from './components/ScrollToTopButtonComponent';
import SendFailuresComponent from './components/SendFailuresComponent';
import { CloseIcon, DocumentIcon } from './components/icons';
import { getMediaKind, getMediaNoun, MAX_INLINE_MEDIA_KB, MAX_POST_MEDIA_ITEMS, sniffMediaFormat } from './logic/media';
import { isStoringOnNetwork } from './logic/longVideoNetworkStore';
import { holdsPaidPieces, KEEP_PAGE_OPEN, storeLongVideo } from './logic/longVideoPost';
import { canSendFiles, storeFile } from './logic/storeFile';
import type { StoringProgress } from './logic/storePacing';
import { findUnsentFile, storePostFiles, type UnsentFile } from './logic/unsentFiles';
import type { PreparedLongVideo } from './logic/longVideoPrepare';
import { estimateMessageCost, estimatePostCost, estimateSendCost } from './logic/postCost';
import { cachePost, loadPostsCache } from './logic/postsStore';
import { loadTipsCache } from './logic/tipsStore';
import { cacheAnyMessage, loadMessagesCache, publicMessagesStore } from './logic/messagesStore';
import { loadPostersCache, takePostersToRetry } from './logic/postersStore';
import { cacheIgnore, isIgnored, loadIgnoresCache, MESSAGE_BEFORE_CONTRACT_V6, type IgnoreItem } from './logic/ignoreStore';
import { cacheNotification, deleteNotification, loadNotificationsCache } from './logic/notificationsStore';
import { cacheMessageReadStatus, loadMessageReadStatusCache } from './logic/messageReadStatusStore';
import { addBlocksCapturedRange, clearBlocksCapturedRange, getBlocksCapturedRange, getBlocksCapturedRangeOverlapping } from './logic/blocksCapturedStore';
import { getModeratorRole, getPostHiddenStatus, getVouchesGiven, isPublicMessageHidden, moderationConfig, type ModeratorRole } from './logic/moderation';
import { sendModerationCall, type PreparedModerationCall } from './logic/moderationActions';
import ModalModerationComponent from './components/ModalModerationComponent';
import { applyScannedTransaction, isModerationContractCall, loadModeration, pruneConfirmedTransactions, refreshModerationEpoch, setOwnReporter, syncModeration, syncModerationFromNode, syncModerationReports } from './logic/moderationSync';
import { countNewReportGroups, findPostByTxHash, notePostTxHash } from './logic/moderationReports';
import { findTags, getTagStatus, resolveTags } from './logic/userTags';
import { insertByTime, mergeLatestActivity, mergeSortedByTime } from './logic/latestActivity';
import { getPostActivityKey, getTipActivityKey, mergeActivityFeed } from './logic/activityFeed';
import { checkFullAccessNode, defaultNodeUrl, endSession, onLogoutElsewhere, readBrowsingNode, readSession, removeStaleSessionData, setLoginNotice, takeLoginNotice, updateSessionAddress, type NodeAccess } from './logic/session';
import { logOutAndForget } from './logic/accountData';
import { addSendFailure, getFailedOutcome, getPendingDelete as findPendingDelete, getPendingLike, getPendingMessageLikes as getPendingMessageLikeActions, getPendingTips, withoutFailedSend, type FailedOutcome, type PendingAction, type SendFailure, type WithPendingStatus } from './logic/pendingActions';
import { checkDropped, getFailedSend } from './logic/pendingContent';
import { createPendingMessage, findSentMessage, withSentMessageContent, type PendingMessage } from './logic/pendingMessages';
import { createPendingPost, findSentPost, getPendingPostParent, withSentContent, type PendingPost } from './logic/pendingPosts';
import { followTx, type TxOutcome } from './logic/pendingTx';
import type { SentTx, TxSigner, UnlockKey } from './logic/signedTx';
import { getUnlockedKey, unlockExportedKey } from './logic/keyVault';

const initIndexerApiUrl = 'https://api.idena.io';
// Newest first. until: when the next one replaced it. firstBlock: the block the app started using it at.
const contracts = [{ address: CONTRACT_ADDRESS, until: Number.POSITIVE_INFINITY, firstBlock: CONTRACT_FIRST_BLOCK }, ...preV7.contracts];
const firstBlock = contracts[contracts.length - 1].firstBlock;
const {
    makePost: makePostMethod,
    sendTip: sendTipMethod,
    sendMessage: sendMessageMethod,
    sendPublicMessage: sendPublicMessageMethod,
    deletePost: deletePostMethod,
    like: likeMethod,
    unlike: unlikeMethod,
} = contractMethods;
const messageMethods: string[] = [sendMessageMethod, sendPublicMessageMethod];

type SendingKind = 'post' | 'message' | 'like' | 'tip' | 'delete';
const validatedStates = ['Newbie', 'Verified', 'Human'];
const defaultAd = {
    title: 'IDENA: Proof-of-Person blockchain',
    desc: 'Coordination of individuals',
    url: 'https://idena.io',
    thumb: IdenaAdThumbPng,
    media: IdenaAdPng,
};

const POLLING_INTERVAL = 10000;
const SCANNING_INTERVAL = 10;
const ADS_INTERVAL = 10000;
const SCAN_PAST_POSTS_TTL = 1 * 60;
const INDEXER_API_ITEMS_LIMIT = 20;
const MODERATION_STARTUP_WAIT_MS = 5000;
// After switching to RPC (or starting with it), moderation is still polled until a sync succeeds this long after: by
// then the indexer has listed the transactions mined before the block scanner started reading their receipts.
const MODERATION_RPC_HANDOVER_MS = 2 * 60 * 1000;
const MAX_POST_MEDIA_BYTES = 900_000;
const MAX_PICKED_MEDIA_BYTES = 10_000_000;

const toIndexerApiError = (error: unknown) => error instanceof IndexerRateLimitedError ? 'indexer api rate limited' : 'indexer api unavailable';

const getMediaTooLargeMessage = (file: File) =>
    `900 KB is the maximum size. This ${getMediaNoun(file.type)} is ${Math.ceil(file.size / 1000)} KB.`;

export const defaultSettings = {
    findPostsWith: 'indexer-api',
    indexerApiUrl: initIndexerApiUrl,
};

// Before reading the session: what older versions saved, and keys and nodes left without a session, are removed.
removeStaleSessionData();

// The session never changes while the app runs: logging in or out reloads it.
const initSession = readSession();
const initLoginNotice = takeLoginNotice();

// The node you browse with: the default logged out, or the one you chose when you logged in with your private key or address.
const browsingNode = readBrowsingNode();

const initSettings = {
    findPostsWith: localStorage.getItem('findPostsWith') || defaultSettings.findPostsWith,
    indexerApiUrl: localStorage.getItem('indexerApiUrl') || defaultSettings.indexerApiUrl,
};

const activeNode = initSession.loginMethod === 'rpc'
    ? { url: initSession.nodeUrl, key: initSession.nodeKey }
    : { url: browsingNode.nodeUrl, key: browsingNode.nodeKey };

// Until the login is checked, there's no key to use.
const lockedKey: UnlockKey = () => Promise.reject(new Error('Not logged in with a key.'));

const DEBUG = false;

if (!DEBUG) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
}

const modalExpandImageClassNames = {
    overlay: 'fixed inset-0 z-50 flex items-center justify-center bg-black/90',
    // Centered by the overlay, not by a transform: a transform would keep the fixed buttons and counter inside the picture.
    content: 'relative max-h-[90vh] max-w-[90vw] outline-none',
    closeButton: 'fixed top-3 left-3 bg-black/40 text-white hover:bg-neutral-800/75',
};

Modal.setAppElement('#root');

function App() {

    const location = useLocation();
    const navigate = useNavigate();

    const { key: locationKey, pathname } = location;

    const [indexerApiUrlInvalid, setIdenaIndexerApiUrlInvalid] = useState<boolean>(false);
    const indexerApiUrlInvalidRef = useRef(indexerApiUrlInvalid);

    const loginMethod = initSession.loginMethod;
    // Logged in and checked: the key unlocks to your address, or your node proved it owns its address. Logged in with
    // your address, there's nothing to check, and nothing is proven.
    const [sessionVerified, setSessionVerified] = useState<boolean>(initSession.loginMethod === 'address');
    // Whether posts and messages can store their text and media on IPFS: always with your own node, with a private key if
    // the node it's used with takes files (checked in setRpcClient), and never with an address. Otherwise they go in the
    // transaction.
    const [canStoreOnIpfs, setCanStoreOnIpfs] = useState<boolean>(loginMethod === 'rpc');
    const maxInlineMediaKb = MAX_INLINE_MEDIA_KB[loginMethod === 'none' ? 'key' : loginMethod];
    const canUseMessages = loginMethod === 'key' || loginMethod === 'rpc';
    const webAppUrl = initSession.loginMethod === 'address' ? initSession.webAppUrl : '';
    // Gives the plain key messages are encrypted and decrypted with, and transactions signed with when logged in with a
    // key, for one use.
    const unlockKeyRef = useRef<UnlockKey>(lockedKey);
    const inputPostDisabled = !sessionVerified;

    const { nodeUrl, nodeKey } = browsingNode;
    const [postersAddress, setPostersAddress] = useState<string>(initSession.loginMethod !== 'none' && initSession.address ? initSession.address : zeroAddress);
    const postersAddressRef = useRef<string>(postersAddress);
    const [findPostsWith, setFindPostsWith] = useState<string>(initSettings.findPostsWith);
    const findPostsWithRef = useRef(findPostsWith);
    const [indexerApiUrl, setIndexerApiUrl] = useState<string>(initSettings.indexerApiUrl);
    const indexerApiUrlRef = useRef(indexerApiUrl);

    const [nodeAvailable, setNodeAvailable] = useState<boolean>(true);
    const nodeAvailableRef = useRef(nodeAvailable);
    const rpcClientRef = useRef(undefined as undefined | RpcClient);
    const [nodeAccess, setNodeAccess] = useState<NodeAccess>('checking');

    const [ads, setAds] = useState<ApprovedAd[]>([]);
    const [currentAd, setCurrentAd] = useState<ApprovedAd | null>(null);
    const currentAdRef = useRef(currentAd);

    const [initialBlock, setInitialBlock] = useState<number>(0);
    const [initialBlockTimestamp, setInitialBlockTimestamp] = useState<number>(0);
    const [pastBlockCaptured, setPastBlockCaptured] = useState<number>(0);
    const pastBlockCapturedRef = useRef(pastBlockCaptured);
    const partialPastBlockCapturedRef = useRef({ lastBlockHeight: 0, lastValidTxHash: '' });
    const [currentBlockCaptured, setCurrentBlockCaptured] = useState<number>(0);
    const currentBlockCapturedRef = useRef(currentBlockCaptured);
    const [scanningPastBlocks, setScanningPastBlocks] = useState<boolean>(false);
    const scanningPastBlocksRef = useRef(scanningPastBlocks);
    const [noMorePastBlocks, setNoMorePastBlocks] = useState<boolean>(false);

    const [latestPosts, setLatestPosts] = useState<string[]>([]);
    const [latestActivity, setLatestActivity] = useState<string[]>([]);
    // Kept in step with the states above by the scanners, which build on them without waiting for a render.
    const latestPostsRef = useRef<string[]>([]);
    const latestActivityRef = useRef<string[]>([]);
    const [activityFeed, setActivityFeed] = useState<string[]>([]);
    const activityFeedRef = useRef<string[]>([]);
    const postsRef = useRef({} as Record<string, Post>);
    const postersRef = useRef({} as Record<string, Poster>);
    const replyPostsTreeRef = useRef({} as Record<string, string>);
    const deOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const forwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const backwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const continuationTokenRef = useRef(undefined as undefined | string);
    const pastContractAddressRef = useRef(CONTRACT_ADDRESS);
    // While files are stored, before the post or message holding them is sent: its composer, and how many are stored.
    const [storingFiles, setStoringFiles] = useState<StoringProgress & { attachmentId: string }>();
    // While the names a post or message tags are looked up, before it's sent.
    const [resolvingTags, setResolvingTags] = useState<boolean>(false);
    // Where a post, message, like, tip or delete is being sent from, until the node answers (sendLocked). Nothing else is sent
    // meanwhile, and no composer is used: one gets everything back if it's refused, so nothing else may be typed in it.
    const [sendingFrom, setSendingFrom] = useState<{ kind: SendingKind, location: string }>();
    const submitting = !!storingFiles || resolvingTags || !!sendingFrom;
    const browserStateHistoryRef = useRef<Record<string, BrowserStateHistorySettings>>({});
    const postMediaAttachmentsRef = useRef<Record<string, PostMediaAttachment[] | undefined>>({});
    // What each composer stored on IPFS for a message it hasn't sent yet, by its `message-` location.
    const unsentFilesRef = useRef<Record<string, UnsentFile[] | undefined>>({});
    // The text of a post or message that wasn't sent, when its text box wasn't on the page, by the box's id: the box
    // takes it once it is (TagTextareaComponent).
    const unsentTextsRef = useRef<Record<string, string>>({});
    // The message quoted by one that's back in its conversation's composer, by conversationKey: its page takes it.
    const unsentQuotesRef = useRef<Record<string, string>>({});
    const tipsRef = useRef<Record<string, Tip>>({});
    const postTipsRef = useRef<Record<string, PostTips>>({});
    const postLatestActivityRef = useRef({} as Record<string, number>);
    const [latestConversationActivity, setLatestConversationActivity] = useState<string[]>([]);
    const conversationsRef = useRef<Record<string, Conversation>>({});
    const messagesRef = useRef<Record<string, Message>>({});
    const profileActivityRef = useRef<Record<string, ProfileActivity>>({});
    const notificationsRef = useRef<Map<string, NotificationItem>>(new Map());
    const [unreadNotifications, setUnreadNotifications] = useState<number>(0);
    const unreadNotificationsThisVisitRef = useRef<Set<string>>(new Set());
    const messageReadStatusRef = useRef<Map<string, boolean>>(new Map());
    const [unreadMessages, setUnreadMessages] = useState<number>(0);
    const unreadMessagesThisVisitRef = useRef<Map<string, string>>(new Map());
    const prevPathnameRef = useRef(pathname);

    const [cacheLoaded, setCacheLoaded] = useState<boolean>(false);
    const cachedPostsRef = useRef<Record<string, Post>>({});
    const cachedTipsRef = useRef<Record<string, Tip>>({});
    const cachedIgnoresRef = useRef<Record<string, IgnoreItem>>({});
    const cachedMessagesRef = useRef<Record<string, Message>>({});
    const cachedLikesRef = useRef<Record<string, LikeAction>>({});
    const cachedDeletesRef = useRef<Record<string, DeleteMarker>>({});
    const cachedPublicMessagesRef = useRef<Record<string, Message>>({});

    // postId → liker → their latest like or unlike.
    const postLikesRef = useRef<Record<string, Record<string, LikeAction>>>({});
    // The transactions of the likes and unlikes read so far. Yours are read twice: once in a block, then by the scan.
    const readLikesRef = useRef<Set<string>>(new Set());
    // Your likes and tips not in a block yet, in the order they were sent (pendingActions.ts), and what failed.
    const pendingActionsRef = useRef<PendingAction[]>([]);
    // Your posts, replies and comments not in a block yet, or that failed, in the order they were sent (pendingPosts.ts).
    const pendingPostsRef = useRef<PendingPost[]>([]);
    // Your messages, as the posts above (pendingMessages.ts).
    const pendingMessagesRef = useRef<PendingMessage[]>([]);
    // postId, or messagePrefix and a message's id → the id it had as a pending one: lists keep the same element for it, so
    // that its pictures don't flash.
    const pendingPostIdsRef = useRef<Record<string, string>>({});
    const settlingRef = useRef<Promise<void>>(Promise.resolve());
    const [sendFailures, setSendFailures] = useState<SendFailure[]>([]);
    const deleteMarkersRef = useRef<Record<string, DeleteMarker>>({});

    const [modalOpen, setModalOpen] = useState<string>('');
    const modalLikePostsRef = useRef<WithPendingStatus<Post | Message>[]>([]);
    const modalTipsRef = useRef<WithPendingStatus<Tip>[]>([]);
    const modalAddMediaRef = useRef<string>('');
    const [longVideoHosting, setLongVideoHosting] = useState<LongVideoHosting>();
    const [longVideoPick, setLongVideoPick] = useState<{ attachmentId: string, file: File }>();
    const modalRpcMakePostRef = useRef<{ location: string, replyToPostId?: string, channelId?: string, onSend?: (sent: Promise<boolean>) => void }>({ location: '' });
    const [sendToConfirm, setSendToConfirm] = useState<SendToConfirm>();
    const modalRpcSendMessageRef = useRef<{ location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, onSend?: (sent: Promise<boolean>) => void }>({ location: '', recipients: [], kind: 'private' });
    const modalExpandImageRef = useRef<{ items: MediaItem[], index: number }>({ items: [], index: 0 });
    const modalSubmitPubkeyRef = useRef<{ address: string }>({ address: '' });
    const modalModerationRef = useRef<ModerationRequest>({ kind: 'moderate', address: '' });
    const modalLockedRef = useRef(false);
    const closeModal = () => {
        if (!modalLockedRef.current) setModalOpen('');
    };
    const revealedPostIdsRef = useRef<Set<string>>(new Set());
    const moderatorRoleRef = useRef<ModeratorRole | undefined>(undefined);

    const [, forceUpdate] = useReducer(x => x + 1, 0);


    const setBrowserStateHistorySettings = (pageDomSetting: Partial<BrowserStateHistorySettings>, rerender?: boolean) => {
        browserStateHistoryRef.current = {
            ...browserStateHistoryRef.current,
            [locationKey]: {
                ...browserStateHistoryRef.current[locationKey] ?? {},
                ...pageDomSetting,
            }
        };

        rerender && forceUpdate();
    };

    const addNotification = async (newNotification: NotificationItem, owner: string) => {
        const notificationKey = getNotificationKey(newNotification);

        if (notificationsRef.current.has(notificationKey)) {
            return false;
        }

        notificationsRef.current.set(notificationKey, newNotification);
        await cacheNotification(newNotification, owner);
        return true;
    };

    // A post lists you as tagged and its text is on IPFS, not read yet: it notifies you once the text has been read, if it
    // does tag you. A text that can't be read is tried again in a later session.
    const notifyOnceTextTags = async (newNotification: NotificationItem, owner: string) => {
        const { postId } = newNotification;
        const { message } = postsRef.current[postId];
        const text = await getMessage(postId, message, rpcClientRef.current!);

        // The post may have shown meanwhile, and its text been read for that.
        if (postsRef.current[postId].message === message) {
            if (text.message === TEXT_NOT_LOADED) return;
            await resolveNewTextForPosts([Promise.resolve(text)], postsRef);
        }

        const post = postsRef.current[postId];
        if (postersAddressRef.current !== owner || getPostHiddenStatus(post) || getTagStatus(post, owner) !== 'tagged') return;

        if (await addNotification(newNotification, owner)) {
            setUnreadNotifications((unread) => unread + 1);
        }
    };

    // Drops the notification of something undone (an unliked like), and counts it off if it was unread. It's deleted from
    // the cache even if it isn't loaded: it can be from an earlier session.
    const removeNotification = async (notificationKey: string, owner: string) => {
        const notification = notificationsRef.current.get(notificationKey);

        if (notification) {
            notificationsRef.current.delete(notificationKey);
            if (notification.read === false) setUnreadNotifications((unread) => Math.max(0, unread - 1));
        }

        await deleteNotification(notificationKey, owner);
    };

    // Marks every unread notification read, including ones not listed yet, and drops this visit's unread highlights and badge count now rather than on leaving the page.
    const markAllNotificationsRead = () => {
        let newlyReadCount = 0;
        notificationsRef.current.forEach((notification, notificationKey) => {
            if (notification.read !== false) return;
            const newNotification = { ...notification, read: true };
            notificationsRef.current.set(notificationKey, newNotification);
            cacheNotification(newNotification, postersAddress);
            newlyReadCount++;
        });
        const readCount = unreadNotificationsThisVisitRef.current.size + newlyReadCount;
        unreadNotificationsThisVisitRef.current.clear();
        setUnreadNotifications((unread) => Math.max(0, unread - readCount));
    };

    // Marks every unread message read, including ones in collapsed or not yet listed conversations, and drops this visit's "new" highlights and badge count now rather than on leaving the page.
    const markAllMessagesRead = () => {
        let newlyReadCount = 0;
        messageReadStatusRef.current.forEach((read, messageId) => {
            if (read !== false) return;
            messageReadStatusRef.current.set(messageId, true);
            cacheMessageReadStatus(messageId, true, postersAddress);
            newlyReadCount++;
        });
        const readCount = unreadMessagesThisVisitRef.current.size + newlyReadCount;
        unreadMessagesThisVisitRef.current.clear();
        setUnreadMessages((unread) => Math.max(0, unread - readCount));
    };

    const addUnreadMessage = async (messageId: string, owner: string) => {
        if (messageReadStatusRef.current.has(messageId)) {
            return false;
        }

        messageReadStatusRef.current.set(messageId, false);
        await cacheMessageReadStatus(messageId, false, owner);
        return true;
    };

    const setRpcClient = (idenaNodeUrl: string, idenaNodeApiKey: string, setNodeAvailable: React.Dispatch<React.SetStateAction<boolean>>) => {
        rpcClientRef.current = getRpcClient({ idenaNodeUrl, idenaNodeApiKey }, setNodeAvailable);

        (async function() {
            const { result: syncingResult } = await rpcClientRef.current!('bcn_syncing', []);

            if (!syncingResult || syncingResult.syncing) {
                setNodeAccess('unavailable');

                if (loginMethod === 'rpc') {
                    endSessionAndReload(`Your node at ${idenaNodeUrl} ${syncingResult ? 'is still syncing' : 'didn\'t answer'}, so you were logged out.`);
                    return;
                }

                const changeIt = loginMethod === 'key' || loginMethod === 'address' ? 'To use another node, log out and log in again with it.' : 'To use another node, log in with it on the login page.';
                alert(syncingResult ? `The node at ${idenaNodeUrl} is still syncing. Please try again once it has finished. ${changeIt}` : `The node at ${idenaNodeUrl} isn't answering. ${changeIt}`);
                return;
            }

            if (!initialBlock) {
                const { result: getLastBlockResult } = findPostsWith === 'indexer-api' ? await getLastBlockWithIdenaIndexerApi(indexerApiUrl) : await rpcClientRef.current!('bcn_lastBlock', []);
                setInitialBlock(getLastBlockResult?.height ?? 0);
                const timestamp = findPostsWith === 'indexer-api' ? getTimestampFromIndexerApi(getLastBlockResult?.timestamp) : getLastBlockResult?.timestamp;
                setInitialBlockTimestamp(timestamp ?? 0);
                setScanningPastBlocks(true);
            }

            const { result: getCoinbaseAddrResult } = await rpcClientRef.current!('dna_getCoinbaseAddr', [], true);

            setNodeAccess(getCoinbaseAddrResult ? 'full' : 'restricted');

            if (loginMethod === 'rpc') {
                // The node's exported key unlocks to its address: proof that this browser's user owns it.
                const checked = await checkFullAccessNode(rpcClientRef.current!);

                if ('error' in checked) {
                    endSessionAndReload(`Logged out: ${checked.error}`);
                    return;
                }

                unlockKeyRef.current = () => unlockExportedKey(checked.key);
                if (checked.address.toLowerCase() !== postersAddressRef.current.toLowerCase()) {
                    updateSessionAddress(checked.address);
                    setPostersAddress(checked.address);
                }
                setSessionVerified(true);
            }

            if ((loginMethod === 'key' || loginMethod === 'address') && getCoinbaseAddrResult) {
                endSessionAndReload(`Logging in with a private key or address needs a restricted node, such as ${defaultNodeUrl}, and the node you browse with (${idenaNodeUrl}) has full access. Log in again with a restricted node, or log in with this one on the "Own node" tab.`);
                return;
            }

            if (loginMethod === 'key') {
                canSendFiles(rpcClientRef.current!).then(setCanStoreOnIpfs);
            }

            const adsClient = new IdenaApprovedAds({ idenaNodeUrl, idenaNodeApiKey });

            try {
                const ads = await adsClient.getApprovedAds();
                setAds([defaultAd as ApprovedAd, ...ads]);
            } catch (error) {
                console.error(error);
                setAds([defaultAd as ApprovedAd]);
            }

        })();
    };

    // Moderation's history comes from the node when posts are found with RPC and the contract has a history index (the
    // whole history for a moderator, otherwise the contract's state and what follows), otherwise from the indexer.
    const syncModerationHistory = () => findPostsWithRef.current === 'rpc' && moderationConfig?.historyIndex
        ? syncModerationFromNode(rpcClientRef.current!, !!moderatorRoleRef.current)
        : syncModeration(indexerApiUrlRef.current);

    const isStoringVideo = (location: string) => storingFiles?.kind === 'video' && storingFiles.attachmentId === `post-${location}`;

    // Under a composer's buttons, from when a long video's first piece is stored until it's posted.
    const getComposerWarning = (location: string) =>
        isStoringVideo(location) || holdsPaidPieces(postMediaAttachmentsRef.current[`post-${location}`]) ? KEEP_PAGE_OPEN : undefined;

    // Whether a reload would forget which pieces of a long video are paid for: one being stored, in a composer, or in a post
    // that isn't in a block yet.
    const wouldLosePaidPieces = () => storingFiles?.kind === 'video'
        || isStoringOnNetwork()
        || Object.values(postMediaAttachmentsRef.current).some(holdsPaidPieces)
        || pendingPostsRef.current.some(({ attachments }) => holdsPaidPieces(attachments));

    // The browser then asks whether to leave. Not when the session has ended: the page can't be used any more. Phones may
    // not ask, and close tabs of their own accord, so it's also said on the page (KEEP_PAGE_OPEN).
    const sessionEndedRef = useRef(false);

    const beforeUnloadHandler = useEffectEvent((e: BeforeUnloadEvent) => {
        if (sessionEndedRef.current || !wouldLosePaidPieces()) return;

        e.preventDefault();
        // For older browsers.
        e.returnValue = true;
    });

    useEffect(() => {
        const handler = (e: BeforeUnloadEvent) => beforeUnloadHandler(e);

        window.addEventListener('beforeunload', handler);

        return () => window.removeEventListener('beforeunload', handler);
    }, []);

    const endSessionAndReload = (notice: string) => {
        sessionEndedRef.current = true;
        endSession({ manual: false });
        setLoginNotice(notice);
        clearBlocksCapturedRange().then(() => window.location.replace('/login'));
    };

    // Logs out and forgets the account in this browser: its session, and its messages, notifications and read status.
    // Other tabs logged in with it log out too.
    const logoutHandler = () => {
        const videoNote = wouldLosePaidPieces() ? ' The video you\'re storing or posting isn\'t done yet: you could have to pay to store it again.' : '';

        if (!confirm(`Log out? Your login, messages and notifications will be removed from this browser.${videoNote}`)) {
            return;
        }

        sessionEndedRef.current = true;
        logOutAndForget(postersAddressRef.current);
    };

    useEffect(() => {
        if (loginMethod === 'none') {
            return;
        }

        // The tab that logged out clears the account's data: this one only ends its session.
        return onLogoutElsewhere((address) => {
            if (address === postersAddressRef.current.toLowerCase()) {
                sessionEndedRef.current = true;
                endSession({ manual: true });
                window.location.replace('/');
            }
        });
    }, []);

    const openLogin = () => {
        navigate('/login', { state: { from: `${pathname}${location.search}` } });
    };

    const unlockKey: UnlockKey = () => unlockKeyRef.current();

    const getSigner = (): TxSigner => loginMethod === 'rpc'
        ? { loginMethod: 'rpc' }
        : loginMethod === 'address'
            ? { loginMethod: 'address', webAppUrl }
            : { loginMethod: 'key', unlockKey };

    useEffect(() => {
        setRpcClient(activeNode.url, activeNode.key, setNodeAvailable);

        if (!cacheLoaded) {
            Promise.all([
                loadPostsCache(),
                loadTipsCache(),
                loadPostersCache(),
                loadIgnoresCache(),
                likesStore.load(),
                deletesStore.load(),
                publicMessagesStore.load(),
                loadModeration(),
            ]).then(async ([cachedPosts, cachedTips, cachedPosters, cachedIgnores, cachedLikes, cachedDeletes, cachedPublicMessages]) => {
                cachedPostsRef.current = { ...cachedPostsRef.current, ...cachedPosts };
                cachedTipsRef.current = { ...cachedTipsRef.current, ...cachedTips };
                postersRef.current = { ...postersRef.current, ...cachedPosters };
                cachedIgnoresRef.current = { ...cachedIgnoresRef.current, ...cachedIgnores };
                cachedLikesRef.current = { ...cachedLikesRef.current, ...cachedLikes };
                cachedDeletesRef.current = { ...cachedDeletesRef.current, ...cachedDeletes };
                Object.values(cachedDeletes).forEach((deleteMarker) => {
                    deleteMarkersRef.current[getDeleteKey(deleteMarker.postId, deleteMarker.deleter)] = deleteMarker;
                });
                cachedPublicMessagesRef.current = { ...cachedPublicMessagesRef.current, ...cachedPublicMessages };

                // Catch up on moderation before the scanners start, so they don't fetch the content of hidden posts.
                // Don't hold the feed back for long: polling picks up whatever this misses.
                if (moderationConfig) {
                    const startupSync = Promise.all([
                        syncModerationHistory(),
                        refreshModerationEpoch(rpcClientRef.current!),
                    ]).then(([{ changed }, epochChanged]) => {
                        if (changed || epochChanged) {
                            forceUpdate();
                        }
                    }).catch((error) => {
                        // Never keep the feed from loading: polling retries.
                        console.error(error);
                    });
                    await Promise.race([startupSync, new Promise((resolve) => setTimeout(resolve, MODERATION_STARTUP_WAIT_MS))]);
                }

                setCacheLoaded(true);
            });
        }
    }, []);

    useEffect(() => {
        const owner = postersAddress.toLowerCase();
        let ignore = false;

        loadNotificationsCache(owner).then((cachedNotifications) => {
            if (ignore || postersAddressRef.current.toLowerCase() !== owner) return;

            let totalUnread = 0;
            cachedNotifications.forEach((notification, notificationKey) => {
                if (!notificationsRef.current.has(notificationKey)) {
                    notificationsRef.current.set(notificationKey, notification);
                    if (notification.read === false) totalUnread++;
                }
            });
            setUnreadNotifications(totalUnread);
        });

        // StrictMode runs this effect twice in dev, drop the first load or it marks every key as present and the second counts 0.
        return () => {
            ignore = true;
        };
    }, [postersAddress]);

    useEffect(() => {
        const owner = postersAddress.toLowerCase();
        let ignore = false;

        loadMessageReadStatusCache(owner).then((cachedMessageReadStatus) => {
            if (ignore || postersAddressRef.current.toLowerCase() !== owner) return;

            let totalUnread = 0;
            cachedMessageReadStatus.forEach((read, messageId) => {
                if (!messageReadStatusRef.current.has(messageId)) {
                    messageReadStatusRef.current.set(messageId, read);
                    if (read === false) totalUnread++;
                }
            });
            setUnreadMessages(totalUnread);
        });

        // StrictMode runs this effect twice in dev, drop the first load or it marks every key as present and the second counts 0.
        return () => {
            ignore = true;
        };
    }, [postersAddress]);

    useEffect(() => {
        if (prevPathnameRef.current === '/notifications' && pathname !== '/notifications') {
            const readCount = unreadNotificationsThisVisitRef.current.size;
            setUnreadNotifications((unread) => unread - readCount);
            unreadNotificationsThisVisitRef.current.clear();
        }
        // messages are read on /messages and /conversation/* pages, the new page has already rendered (and marked its own messages read) by now, so only count off those read on a page we've left.
        let readMessagesCount = 0;
        unreadMessagesThisVisitRef.current.forEach((readOnPathname, messageId) => {
            if (readOnPathname !== pathname) {
                unreadMessagesThisVisitRef.current.delete(messageId);
                readMessagesCount++;
            }
        });
        if (readMessagesCount) {
            const readCount = readMessagesCount;
            setUnreadMessages((unread) => unread - readCount);
        }
        prevPathnameRef.current = pathname;
    }, [pathname]);

    // Revealed hidden posts don't stay open: navigating away hides them again.
    useEffect(() => {
        revealedPostIdsRef.current = new Set();
    }, [pathname]);

    // The window that sends a post or message reads its text from the page it was opened on, so it closes when you leave
    // that page (the browser's Back button works with a window open). The text box is then gone, or another, empty one.
    useEffect(() => {
        setModalOpen((open) => ['rpcMakePost', 'rpcSendMessage'].includes(open) ? '' : open);
    }, [locationKey]);

    useEffect(() => {
        if (nodeAvailable && sessionVerified && canUseMessages) {
            loadMessagesCache(postersAddress, unlockKey).then((cachedMessages) => {
                cachedMessagesRef.current = { ...cachedMessagesRef.current, ...cachedMessages };
            });
        }
    }, [postersAddress, nodeAvailable, sessionVerified, canUseMessages]);

    useEffect(() => {
        if (findPostsWith === 'indexer-api') {
            applyIndexerApiUrl(indexerApiUrl);
        }

        // Logged in with a key, unlocked before the app started (Unlock.tsx): it must be your address's.
        if (initSession.loginMethod === 'key') {
            const { address } = initSession;

            getUnlockedKey().then((privateKey) => extractPubkeyAddressFromPrivateKey(privateKey).address.toLowerCase(), () => '').then((keyAddress) => {
                if (keyAddress !== address.toLowerCase()) {
                    endSessionAndReload(`Your saved key no longer unlocks ${address}. Please log in again.`);
                    return;
                }

                unlockKeyRef.current = getUnlockedKey;
                setSessionVerified(true);
            });
        }
    }, []);

    useEffect(() => {
        setCurrentAd(ads[0]);
        if (ads.length) {
            setCurrentAd(ads[0]);

            let rotateAdsIntervalId: NodeJS.Timeout;

            async function recurse() {
                rotateAdsIntervalId = setTimeout(() => {
                    const adIndex = ads.findIndex((ad) => ad.cid === currentAdRef.current?.cid);
                    const nextIndex = adIndex !== (ads.length - 1) ? adIndex + 1 : 0;
                    setCurrentAd(ads[nextIndex]);
                    recurse();
                }, ADS_INTERVAL);
            };
            recurse();

            return () => clearInterval(rotateAdsIntervalId);
        }
    }, [ads]);

    useEffect(() => {
        nodeAvailableRef.current = nodeAvailable;
    }, [nodeAvailable]);

    useEffect(() => {
        currentBlockCapturedRef.current = currentBlockCaptured;
    }, [currentBlockCaptured]);

    useEffect(() => {
        scanningPastBlocksRef.current = scanningPastBlocks;
    }, [scanningPastBlocks]);

    useEffect(() => {
        pastBlockCapturedRef.current = pastBlockCaptured;
    }, [pastBlockCaptured]);

    useEffect(() => {
        currentAdRef.current = currentAd;
    }, [currentAd]);

    useEffect(() => {
        findPostsWithRef.current = findPostsWith;
    }, [findPostsWith]);

    useEffect(() => {
        indexerApiUrlRef.current = indexerApiUrl;
    }, [indexerApiUrl]);

    useEffect(() => {
        indexerApiUrlInvalidRef.current = indexerApiUrlInvalid;
    }, [indexerApiUrlInvalid]);

    useEffect(() => {
        postersAddressRef.current = postersAddress;
        setOwnReporter(postersAddress);
    }, [postersAddress]);

    // The scanners decode your messages as they find them, which needs your key: logged in, they wait for the session's check.
    const sessionReady = loginMethod === 'none' || sessionVerified;

    type RecurseForward = () => Promise<void>;
    useEffect(() => {
        let recurseForwardIntervalId: NodeJS.Timeout | undefined;

        if (initialBlock && nodeAvailable && cacheLoaded && sessionReady) {
            // Cleanup can only clear a pending timeout: a scan in flight still calls recurse when done, so it must stop there or two loops run.
            let cancelled = false;

            (async function recurseForward() {
                if (!cancelled && nodeAvailableRef.current) {
                    const recurseDirection = 'forward';
                    const contentSource = findPostsWithRef.current === 'rpc' ? 'rpc' : 'indexer-api';
                    const pendingBlock = currentBlockCapturedRef.current ? currentBlockCapturedRef.current + 1 : initialBlock;
                    const contractAddress = CONTRACT_ADDRESS;
                    recurseForwardIntervalId = setTimeout(postScannerFactory(recurseDirection, contentSource, recurseForward, setCurrentBlockCaptured, currentBlockCapturedRef, contractAddress, pendingBlock), POLLING_INTERVAL);
                }
            } as RecurseForward)();

            return () => {
                cancelled = true;
                clearInterval(recurseForwardIntervalId);
            };
        } else {
            recurseForwardIntervalId && clearInterval(recurseForwardIntervalId);
        }
    }, [initialBlock, nodeAvailable, cacheLoaded, sessionReady]);

    type RecurseBackward = (time: number) => Promise<void>;
    useEffect(() => {
        let recurseBackwardIntervalId: NodeJS.Timeout | undefined;

        if (scanningPastBlocks && initialBlock && initialBlockTimestamp && nodeAvailable && cacheLoaded && sessionReady) {
            const timeNow = Math.floor(Date.now() / 1000);
            const ttl = timeNow + SCAN_PAST_POSTS_TTL;
            let cancelled = false;

            (async function recurseBackward(time: number) {
                if (cancelled) return;

                if (scanningPastBlocksRef.current && nodeAvailableRef.current && time < ttl) {
                    const recurseDirection = 'backward';
                    const contentSource = findPostsWithRef.current === 'rpc' ? 'rpc' : 'indexer-api';
                    const contractAddress = pastContractAddressRef!.current;
                    const pendingBlock = pastBlockCapturedRef.current ? (partialPastBlockCapturedRef.current?.lastBlockHeight || pastBlockCapturedRef.current - 1) : initialBlock;
                    recurseBackwardIntervalId = setTimeout(postScannerFactory(recurseDirection, contentSource, recurseBackward, setPastBlockCaptured, pastBlockCapturedRef, contractAddress, pendingBlock), SCANNING_INTERVAL);
                } else {
                    setScanningPastBlocks(false);
                }
            } as RecurseBackward)(timeNow);

            return () => {
                cancelled = true;
                clearInterval(recurseBackwardIntervalId);
            };
        } else {
            recurseBackwardIntervalId && clearInterval(recurseBackwardIntervalId);
        }
    }, [scanningPastBlocks, initialBlock, initialBlockTimestamp, nodeAvailable, cacheLoaded, sessionReady]);

    // A post's text and media are fetched when it's about to show, not when it's scanned: PendingPostContentComponent,
    // standing in for them, asks for them here. That includes posts hidden when scanned, once unbanned or expired:
    // hidden posts are skipped, and asked for again once they show. The requests of one render are fetched together,
    // a batch at a time, in the background.
    const postContentRequestedRef = useRef<Set<string>>(new Set());
    const postContentQueueRef = useRef<string[]>([]);
    const resolvingPostContentRef = useRef(false);

    const resolvePostContent = async () => {
        try {
            while (postContentQueueRef.current.length) {
                const batch: Post[] = [];

                for (const postId of postContentQueueRef.current.splice(0, INDEXER_API_ITEMS_LIMIT)) {
                    const post = postsRef.current[postId];
                    if (postNeedsContent(post) && !getPostHiddenStatus(post)) {
                        batch.push(post);
                    } else {
                        postContentRequestedRef.current.delete(postId);
                    }
                }

                // Posts hidden or deleted when scanned have no content yet: their payload first.
                await Promise.allSettled(batch.filter((post) => post.payloadPending).map(async (post) => {
                    const contentPost = withPostContent(post, await fetchPostPayload(post));
                    // Hidden or deleted meanwhile: its content isn't kept.
                    if (!contentPost || getPostHiddenStatus(postsRef.current[post.postId])) return;
                    postsRef.current[post.postId] = contentPost;
                    addProfileMedia(contentPost);
                    await cachePost(contentPost);
                }));

                const contentBatch = batch.map((post) => postsRef.current[post.postId]).filter((post) => !post.payloadPending);

                const [settledTexts, settledMedia] = await Promise.all([
                    Promise.allSettled(contentBatch.filter((post) => post.message && !post.messageResolved).map((post) => getMessage(post.postId, post.message, rpcClientRef.current!))),
                    Promise.allSettled(contentBatch.filter((post) => post.media && !post.mediaResolved).map((post) => getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!))),
                ]);
                await resolveNewTextForPosts(settledTexts.flatMap((result) => result.status === 'fulfilled' ? [Promise.resolve(result.value)] : []), postsRef);
                await resolveNewMediaForPosts(settledMedia.flatMap((result) => result.status === 'fulfilled' ? [Promise.resolve(result.value)] : []), postsRef);

                for (const post of batch) {
                    if (postNeedsContent(postsRef.current[post.postId])) {
                        // The fetch failed: it can be asked for again after a while, not straight away on the next render.
                        setTimeout(() => postContentRequestedRef.current.delete(post.postId), POLLING_INTERVAL);
                    } else {
                        postContentRequestedRef.current.delete(post.postId);
                    }
                }

                if (batch.length) forceUpdate();
            }
        } finally {
            resolvingPostContentRef.current = false;
        }
    };

    const fetchPostPayload = (post: Post) => {
        const expected = { txHash: post.txHash, contract: CONTRACT_ADDRESS.toLowerCase(), method: makePostMethod, sender: post.poster };
        return findPostsWithRef.current === 'indexer-api'
            ? getPayloadWithIndexerApiOrRpc(indexerApiUrlRef.current, rpcClientRef.current, expected)
            : getPayloadWithRpc(rpcClientRef.current!, expected);
    };

    // A transaction the account sent that the app has read (a message, post, tip or like), to read its public key from.
    const findSentTxHash = (address: string) => {
        const sender = address.toLowerCase();
        return Object.values(messagesRef.current).find((message) => message.txHash && message.sender.toLowerCase() === sender)?.txHash
            ?? Object.values(postsRef.current).find((post) => post.txHash && post.poster.toLowerCase() === sender)?.txHash
            ?? Object.values(tipsRef.current).find((tip) => tip.txHash && tip.tipper.toLowerCase() === sender)?.txHash
            ?? Object.values(postLikesRef.current).map((likes) => likes[sender]?.txHash).find(Boolean);
    };

    // The key private messages to an account are encrypted with: '' when it isn't found. sentTxHash: a transaction it
    // sent, if known.
    const lookUpPubkey = async (address: string, sentTxHash?: string) => findPostsWithRef.current === 'indexer-api'
        ? getPubkeyWithIdenaIndexerApi(indexerApiUrlRef.current, address)
        : getPubkeyWithRpc(rpcClientRef.current!, address, sentTxHash ?? findSentTxHash(address));

    const addProfileMedia = (post: Post) => {
        const profileActivity = profileActivityRef.current[post.poster] ?? defaultProfileActivity;
        if (!post.media || profileActivity.media.includes(post.postId)) return;

        const media = [...profileActivity.media, post.postId].sort((a, b) => (postsRef.current[b]?.timestamp ?? 0) - (postsRef.current[a]?.timestamp ?? 0));
        profileActivityRef.current[post.poster] = { ...profileActivity, media };
    };

    // A tagged account whose name isn't known yet, looked up when the tag is about to show.
    const requestPoster = (address: string) => {
        if (!rpcClientRef.current) return;

        const posterPromise = getPosterPromise(address, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef);
        if (posterPromise instanceof Promise) posterPromise.then(() => forceUpdate(), console.error);
    };

    const requestPostContent = (postId: string) => {
        const post = postsRef.current[postId];

        if (!rpcClientRef.current || postContentRequestedRef.current.has(postId) || !postNeedsContent(post) || getPostHiddenStatus(post)) {
            return;
        }

        postContentRequestedRef.current.add(postId);
        postContentQueueRef.current.push(postId);

        // Started after the render's other requests are in, to fetch them together.
        if (!resolvingPostContentRef.current) {
            resolvingPostContentRef.current = true;
            queueMicrotask(resolvePostContent);
        }
    };

    // Moderation: the poster record of the account you're logged in with, whose stake can make it a moderator.
    useEffect(() => {
        const ownAddress = postersAddress.toLowerCase();
        if (!moderationConfig || !cacheLoaded || !rpcClientRef.current || ownAddress === zeroAddress) return;

        const posterPromise = getPosterPromise(ownAddress, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef);
        if (posterPromise instanceof Promise) posterPromise.then(() => forceUpdate());
    }, [postersAddress, cacheLoaded]);

    // Moderation: poll the contract's new events and the current epoch, and re-render when the hidden content changes.
    // With RPC, the block scanner applies new moderation transactions from their receipts, so the history stops being
    // polled once it has caught up (MODERATION_RPC_HANDOVER_MS) and, from a node, been read to the end.
    useEffect(() => {
        if (!moderationConfig || !cacheLoaded) return;

        let cancelled = false;
        let pollTimeoutId: NodeJS.Timeout | undefined;
        let rpcSince = 0;
        let rpcCaughtUp = false;
        // Whether the sync that caught up replayed a moderator's whole history: one who becomes a moderator after that
        // needs it, so polling starts again.
        let rpcCaughtUpAsModerator = false;

        (async function poll() {
            try {
                if (findPostsWithRef.current !== 'rpc') {
                    rpcSince = 0;
                    rpcCaughtUp = false;
                } else if (!rpcSince) {
                    rpcSince = Date.now();
                }
                if (rpcCaughtUp && !rpcCaughtUpAsModerator && moderatorRoleRef.current) {
                    rpcCaughtUp = false;
                }

                const syncHistory = !rpcSince || !rpcCaughtUp;
                const syncStartedAt = Date.now();
                const asModerator = !!moderatorRoleRef.current;
                const [{ changed, error, complete }, epochChanged] = await Promise.all([
                    syncHistory ? syncModerationHistory() : Promise.resolve({ changed: false, error: undefined, complete: true }),
                    refreshModerationEpoch(rpcClientRef.current!),
                ]);
                if (rpcSince && syncHistory && !error && complete !== false && syncStartedAt - rpcSince >= MODERATION_RPC_HANDOVER_MS) {
                    rpcCaughtUp = true;
                    rpcCaughtUpAsModerator = asModerator;
                }
                const pruned = pruneConfirmedTransactions();
                if (!cancelled && (changed || epochChanged || pruned)) {
                    forceUpdate();
                }

                // Reports after the rest, a batch per poll: every report for moderators, your own for everyone else.
                if (!cancelled && await syncModerationReports(indexerApiUrlRef.current, postersAddressRef.current, !!moderatorRoleRef.current)) {
                    forceUpdate();
                }
            } catch (error) {
                console.error(error);
            } finally {
                if (!cancelled) pollTimeoutId = setTimeout(poll, POLLING_INTERVAL);
            }
        })();

        return () => {
            cancelled = true;
            clearTimeout(pollTimeoutId);
        };
    }, [cacheLoaded]);

    const applyIndexerApiUrl = (newIndexerApiUrl: string) => {
        setIndexerApiUrl(newIndexerApiUrl);
        localStorage.setItem('indexerApiUrl', newIndexerApiUrl);

        (async function() {
            const { result, error } = await getPastTxsWithIdenaIndexerApi(newIndexerApiUrl, CONTRACT_ADDRESS, 1);

            if (!error && result?.length === 1 && result?.[0]?.contractAddress === CONTRACT_ADDRESS) {
                setIdenaIndexerApiUrlInvalid(false);
            } else {
                setIdenaIndexerApiUrlInvalid(true);
            }
        })();
    };

    const handleInputFindPostsWithToggle = (value: string) => {
        if (scanningPastBlocks) {
            alert('Cannot change while scanning past blocks. Please wait and try again.');
            return;
        }
        setFindPostsWith(value);
        localStorage.setItem('findPostsWith', value);

        if (value === 'rpc') {
            setIndexerApiUrl('');
            setIdenaIndexerApiUrlInvalid(false);
        }

        if (value === 'indexer-api') {
            if (indexerApiUrl) {
                setIndexerApiUrl(indexerApiUrl);
                localStorage.setItem('indexerApiUrl', indexerApiUrl);
            } else {
                setIndexerApiUrl(initIndexerApiUrl);
            }

            clearBlocksCapturedRange().then(() => navigate(0));
        }
    };

    // The contract is empty for a cached item the RPC scan found: blocks list transactions without their contracts,
    // and a cached item needs none.
    const getCapturedTransactionEntry = (transaction: EventTransaction | TransactionCached) => `${transaction.txHash}-${transaction.timestamp}-${transaction.contract ?? ''}`;
    const readCapturedTransaction = (entry: string): PostFinderTransaction => {
        const [ txHash, timestampStr, contract ] = entry.split('-');
        return { txHash, timestamp: parseInt(timestampStr), contract: contract || undefined };
    };

    // Skips hidden or deleted posts and hidden public messages, so their content is never downloaded, and private
    // messages without a key to read them. A payload that doesn't match its transaction (the indexer's, nor then the
    // node's) is marked unavailable, to retry in a later session.
    const fetchPayload = async (transaction: EventTransaction | TransactionCached, isContentSourceRpc: boolean) => {
        if ((transaction as TransactionCached).cachedItem) return;

        const eventTransaction = transaction as EventTransaction;
        const { contract, method, events = [] } = eventTransaction;

        if (preV7.isContract(contract) || !payloadMethods.includes(method)) return;

        const event = findEvent(events, method);
        const sender = lowerAddress(event?.args[0]);
        if (!sender) return;

        if (method === makePostMethod) {
            const postId = readId(event?.args[1]);
            if (!postId || deleteMarkersRef.current[getDeleteKey(postId, sender)] || getPostHiddenStatus(getModerationPreview(eventTransaction, sender, postId))) {
                eventTransaction.payloadArgs = undefined;
                return;
            }
        } else if (method === sendPublicMessageMethod) {
            if (getPostHiddenStatus(getModerationPreview(eventTransaction, sender))) {
                eventTransaction.payloadUnavailable = true;
                return;
            }
        } else if (!canUseMessages) {
            return;
        }

        // You sent it from here.
        if (eventTransaction.payloadArgs) return;

        const expected = { txHash: eventTransaction.txHash, contract: contract!, method, sender };
        const payloadArgs = isContentSourceRpc
            ? await getPayloadWithRpc(rpcClientRef.current!, expected)
            : await getPayloadWithIndexerApiOrRpc(indexerApiUrlRef.current, rpcClientRef.current, expected);

        if (payloadArgs) {
            eventTransaction.payloadArgs = payloadArgs;
        } else {
            eventTransaction.payloadUnavailable = true;
        }
    };

    // Returns the like's post (getLikePost) when the action made one, and the like it superseded: the liker's like it
    // replaced, or the action itself when it's a like older than the liker's latest action (scanning backward).
    const applyLikeAction = (likeAction: LikeAction, isRecurseForward: boolean): { likePost?: Post, supersededLike?: LikeAction } => {
        const postLikes = postLikesRef.current[likeAction.postId] ?? {};
        const current = postLikes[likeAction.liker];

        if (readLikesRef.current.has(likeAction.txHash)) return {};
        readLikesRef.current.add(likeAction.txHash);
        if (!isLaterLikeAction(current, likeAction, isRecurseForward)) return { supersededLike: likeAction.liked ? likeAction : undefined };

        postLikesRef.current[likeAction.postId] = { ...postLikes, [likeAction.liker]: likeAction };

        const profileActivity = { ...(profileActivityRef.current[likeAction.liker] ?? defaultProfileActivity) };

        if (current?.liked) {
            const currentLikePostId = getLikePost(current).postId;
            delete postsRef.current[currentLikePostId];
            profileActivity.likes = profileActivity.likes.filter((likePostId) => likePostId !== currentLikePostId);
        }

        let likePost: Post | undefined;

        if (likeAction.liked) {
            likePost = getLikePost(likeAction, postsRef.current[likeAction.postId]);
            postsRef.current[likePost.postId] = likePost;
            profileActivity.likes = insertByTime(profileActivity.likes, likePost.postId, (postId) => postsRef.current[postId]?.timestamp, isRecurseForward);
        }

        profileActivityRef.current[likeAction.liker] = profileActivity;

        return { likePost, supersededLike: current?.liked ? current : undefined };
    };

    // Your likes and tips not in a block yet, less the ones the scan has read since: those show as everyone's.
    const getPendingActions = () => pendingActionsRef.current.filter(({ txHash }) => !txHash || !(readLikesRef.current.has(txHash) || tipsRef.current[txHash]));

    const getPendingLikeStatus = (postId: string) => getPendingLike(getPendingActions(), postId)?.status;

    const getPendingDelete = (postId: string) => postsRef.current[postId]?.deleted ? undefined : findPendingDelete(pendingActionsRef.current, postId);

    const getOwnDetails = (): IdentityDetails => {
        const poster = postersRef.current[postersAddressRef.current.toLowerCase()];
        return poster ? { stake: Math.round(Number(poster.stake)) || 0, state: poster.state, age: poster.age } : unverifiedDetails;
    };

    const isPostLikedByYouInBlock = (postId: string) => !!postLikesRef.current[postId]?.[postersAddressRef.current.toLowerCase()]?.liked;

    const isPostLikedByYou = (postId: string) => {
        const pendingLike = getPendingLike(getPendingActions(), postId);
        return pendingLike ? pendingLike.kind === 'like' : isPostLikedByYouInBlock(postId);
    };

    const getPostLikes = (postId: string): WithPendingStatus<Post>[] => {
        const liker = postersAddressRef.current.toLowerCase();
        const pendingLike = getPendingLike(getPendingActions(), postId);
        const likePosts = Object.values(postLikesRef.current[postId] ?? {})
            .filter((likeAction) => likeAction.liked && !(pendingLike?.kind === 'unlike' && likeAction.liker === liker))
            .sort((a, b) => b.timestamp - a.timestamp)
            .map((likeAction) => postsRef.current[getLikePost(likeAction).postId] ?? getLikePost(likeAction, postsRef.current[postId]));

        if (pendingLike?.kind !== 'like' || isPostLikedByYouInBlock(postId)) return likePosts;

        const likeAction = { txHash: pendingLike.txHash ?? '', postId, liker, liked: true, timestamp: 0, likerDetails_atTimeOfLike: getOwnDetails() };
        return [{ ...getLikePost(likeAction), pendingStatus: pendingLike.status }, ...likePosts];
    };

    // pendingStatus: the last one's that isn't in a block yet.
    const getPostTips = (postId: string): WithPendingStatus<{ totalAmount: number, tips: WithPendingStatus<Tip>[] }> => {
        const { totalAmount = 0, tips = [] } = postTipsRef.current[postId] ?? {};
        const pendingTips = getPendingTips(getPendingActions(), postId).map(({ amount = 0, txHash = '', status }) => ({
            postId,
            txHash,
            timestamp: 0,
            tipper: postersAddressRef.current.toLowerCase(),
            tipperDetails_atTimeOfTip: getOwnDetails(),
            amount,
            leftoverAmount: 0,
            pendingStatus: status,
        }));

        return {
            totalAmount: pendingTips.reduce((sum, tip) => sum + tip.amount, totalAmount),
            tips: [...pendingTips, ...tips.map((txHash) => tipsRef.current[txHash])],
            pendingStatus: pendingTips[0]?.pendingStatus,
        };
    };

    // Your posts not in a block yet, or that failed, listed under parentId (getPendingPostParent): newest first. Less the
    // ones the scan has read since, once they show as everyone's.
    const getPendingPosts = (parentId: string) => pendingPostsRef.current.filter((pending) => {
        if (getPendingPostParent(pending) !== parentId) return false;

        const scannedPost = pending.txHash && findPostByTxHash(postsRef.current, pending.txHash);
        return !scannedPost || (scannedPost.postLevel === 'Post' && !latestPostsRef.current.includes(scannedPost.postId));
    }).reverse();

    const getPendingPost = (postId: string) => pendingPostsRef.current.find(({ id }) => id === postId);

    // Your messages not in a block yet, or that failed, newest first. Less the ones listed in the conversation since.
    const getPendingMessages = (conversationKey: string) => pendingMessagesRef.current.filter(({ message, messageId }) =>
        message.conversationKey === conversationKey && !(messageId && conversationsRef.current[conversationKey].messages.includes(messageId))).reverse();

    const getPendingMessageLikes = (messageId: string) => getPendingMessageLikeActions(pendingActionsRef.current, messagePrefix + messageId).map(({ txHash = '', status }) => ({
        txHash,
        timestamp: 0,
        sender: postersAddressRef.current.toLowerCase(),
        sendersDetails_atTimeOfMessage: getOwnDetails(),
        message: likeEmoji,
        isLike: true,
        pendingStatus: status,
    } as WithPendingStatus<Message>));

    // A conversation moves to the top when you send a message, and keeps its place there once it's in a block.
    const getConversationActivity = () => pendingMessagesRef.current.length
        ? [...new Set([...pendingMessagesRef.current.map(({ message }) => message.conversationKey).reverse(), ...latestConversationActivity])]
        : latestConversationActivity;

    const getPostListKey = (postId: string) => pendingPostIdsRef.current[postId] ?? postId;

    const applyDeleteMarker = async (deleteMarker: DeleteMarker) => {
        deleteMarkersRef.current[getDeleteKey(deleteMarker.postId, deleteMarker.deleter)] = deleteMarker;

        const post = postsRef.current[deleteMarker.postId];

        if (post?.postId && !post.deleted && post.poster === deleteMarker.deleter) {
            const deletedPost = getDeletedPost(post);
            postsRef.current[post.postId] = deletedPost;
            await cachePost(deletedPost);
            forceUpdate();
        }
    };

    const getCachedItemMethod = (txHash: string) => {
        if (cachedPostsRef.current[txHash]) return makePostMethod;
        if (cachedTipsRef.current[txHash]) return sendTipMethod;
        if (cachedMessagesRef.current[txHash]) return sendMessageMethod;
        if (cachedPublicMessagesRef.current[txHash]) return sendPublicMessageMethod;
        if (cachedLikesRef.current[txHash]) return cachedLikesRef.current[txHash].liked ? likeMethod : unlikeMethod;
        return deletePostMethod;
    };

    // Looks up again the posters whose lookup failed or was incomplete, in the background, and draws them when they arrive.
    const retryPosters = () => {
        const posterPromises = takePostersToRetry().map((address) =>
            getPosterPromise(address, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef));

        if (posterPromises.length) {
            Promise.allSettled(posterPromises).then(() => forceUpdate());
        }
    };

    // Adds what these transactions did (posts, tips, likes, deletes and messages) to what the app shows, and notifies you of
    // it. Scanning forward, they're newer than everything there, and scanning backward, older. What's there already is left
    // as it is. Gives the transactions that count as captured: the others are ignored from now on (cacheIgnore).
    const applyTransactions = async (
        transactionsWithDetails: (EventTransaction | TransactionCached)[],
        isRecurseForward: boolean,
        isContentSourceRpc: boolean,
        address: string,
    ) => {
        await Promise.all(transactionsWithDetails.map((transaction) => fetchPayload(transaction, isContentSourceRpc)));

        const timeOfPost = (postId: string) => postsRef.current[postId]?.timestamp ?? 0;
        const newLatestPosts: string[] = [];
        // Posts whose latest activity this step changed, to move in the Latest activity feed.
        const changedActivityPostIds = new Set<string>();
        // Posts and tips this step added, to merge into the Activity feed.
        const newActivityKeys: string[] = [];
        // Yours among them that were shown as unconfirmed, or failed, until now.
        const sentPostsRead: PendingPost[] = [];

        const posterPromises: Promise<Poster | undefined>[] = [];
        const messagePromises = [];
        const mediaPromises: PostMediaPromise[] = [];

        const transactionsAccepted: (EventTransaction | TransactionCached)[] = [];
        const messageTransactions: (EventTransaction | TransactionCached)[] = [];

        for (let index = 0; index < transactionsWithDetails.length; index++) {
            const transaction = transactionsWithDetails[index];
            const cachedTx = (transaction as TransactionCached).cachedItem;

            const isPreV7 = !cachedTx && preV7.isContract(transaction.contract);

            if ([sendTipMethod].includes(transaction.method)) {

                const { newTip, continued: tipContinued } = cachedTx
                    ? { newTip: (cachedTx as Tip) }
                    : isPreV7 ? await preV7.processTip(transaction as EventTransaction, tipsRef) : await processTip(transaction as EventTransaction, tipsRef);

                const continued = newTip && tipsRef.current[newTip.txHash] ? 'already-captured' : tipContinued;

                if (continued) {
                    if (continued === 'already-captured') {
                        transactionsAccepted.push(transaction);
                    } else {
                        await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                    }
                    continue;
                }

                transactionsAccepted.push(transaction);

                const posterPromise = getPosterPromise(
                    newTip!.tipper,
                    postersRef,
                    findPostsWithRef.current === 'indexer-api',
                    rpcClientRef.current!,
                    indexerApiUrlRef,
                );

                const existingPostTips = postTipsRef.current[newTip!.postId];
                tipsRef.current[newTip!.txHash] = newTip!;

                // By time: a tip you sent is added once it's in a block, before the scan gets to those ahead of it.
                const updatedPostTips: PostTips = {
                    postId: newTip!.postId,
                    totalAmount: (existingPostTips?.totalAmount ?? 0) + newTip!.amount,
                    tips: insertByTime(existingPostTips?.tips ?? [], newTip!.txHash, (txHash) => tipsRef.current[txHash].timestamp, isRecurseForward),
                };

                postTipsRef.current[newTip!.postId] = updatedPostTips;

                // The one you sent, whose hash isn't known yet (signed in the Idena Web App, say): it would count twice.
                if (isRecurseForward && newTip!.tipper === address.toLowerCase() && !pendingActionsRef.current.some(({ txHash }) => txHash === newTip!.txHash)) {
                    const pendingTip = getPendingTips(pendingActionsRef.current, newTip!.postId).filter(({ txHash, amount }) => !txHash && amount === newTip!.amount).at(-1);
                    if (pendingTip) pendingTip.txHash = newTip!.txHash;
                }

                newActivityKeys.push(getTipActivityKey(newTip!.txHash));

                if (posterPromise instanceof Promise) posterPromises.push(posterPromise);

                // transient Post representation of a Tip
                const newPost = {
                    postId: newTip!.txHash,
                    replyToPostId: newTip!.postId,
                    timestamp: newTip!.timestamp,
                } as Post;

                const newPostLatestActivity = getNewPostLatestActivity(
                    isRecurseForward,
                    newPost!,
                    postsRef,
                    postLatestActivityRef,
                );

                Object.assign(postLatestActivityRef.current, newPostLatestActivity);
                Object.keys(newPostLatestActivity).forEach((postId) => changedActivityPostIds.add(postId));

                const profileActivity = { ...(profileActivityRef.current[newTip!.tipper] ?? defaultProfileActivity) };
                profileActivity.tips = insertByTime(profileActivity.tips, `${newTip!.postId}|${newTip!.txHash}`, (postIdTxHash) => tipsRef.current[postIdTxHash.split('|')[1]].timestamp, isRecurseForward);
                profileActivityRef.current[newTip!.tipper] = profileActivity;

                if (postsRef.current[newTip!.postId!]?.poster === address.toLowerCase()) {
                    const newNotification: NotificationItem = { timestamp: newTip!.timestamp, postId: newTip!.postId, type: 'tip', read: false, tipTxHash: newTip!.txHash };
                    const added = await addNotification(newNotification, address);
                    if (added) setUnreadNotifications(current => current + 1);
                }

                continue;
            }

            if ([likeMethod, unlikeMethod].includes(transaction.method)) {
                const { likeAction } = cachedTx ? { likeAction: cachedTx as LikeAction } : await processLike(transaction as EventTransaction);

                if (!likeAction) {
                    await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                    continue;
                }

                transactionsAccepted.push(transaction);

                const { likePost, supersededLike } = applyLikeAction(likeAction, isRecurseForward);

                if (supersededLike) {
                    await removeNotification(getLikeNotificationKey(supersededLike), address);
                }

                if (likePost) {
                    newActivityKeys.push(getPostActivityKey(likePost.postId));

                    // Scanning backward, the liked post usually isn't loaded yet: it notifies when it is.
                    const likeNotification = getLikeNotification(likeAction, postsRef.current[likeAction.postId], address);
                    if (likeNotification && await addNotification(likeNotification, address)) {
                        setUnreadNotifications(current => current + 1);
                    }

                    const newPostLatestActivity = getNewPostLatestActivity(isRecurseForward, likePost, postsRef, postLatestActivityRef);
                    Object.assign(postLatestActivityRef.current, newPostLatestActivity);
                    Object.keys(newPostLatestActivity).forEach((postId) => changedActivityPostIds.add(postId));

                    const posterPromise = getPosterPromise(likePost.poster, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current!, indexerApiUrlRef);
                    if (posterPromise instanceof Promise) posterPromises.push(posterPromise);
                }

                continue;
            }

            if (transaction.method === deletePostMethod) {
                const { deleteMarker } = cachedTx ? { deleteMarker: cachedTx as DeleteMarker } : await processDelete(transaction as EventTransaction);

                if (!deleteMarker) {
                    await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                    continue;
                }

                transactionsAccepted.push(transaction);
                await applyDeleteMarker(deleteMarker);

                continue;
            }

            if (messageMethods.includes(transaction.method)) {
                if (isPreV7 && !preV7.isMessageReadable(transaction)) {
                    await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: MESSAGE_BEFORE_CONTRACT_V6 });
                } else {
                    messageTransactions.push(transaction);
                }

                transactionsAccepted.push(transaction);

                continue;
            }

            const {
                newPost: scannedPost,
                continued: postContinued,
            } = cachedTx ? { newPost: (cachedTx as Post) } : isPreV7 ? await preV7.getNewPost(
                transaction as EventTransaction,
                thisChannelId,
                discussPrefix,
                postsRef,
            ) : await getNewPost(
                transaction as EventTransaction,
                thisChannelId,
                discussPrefix,
                postsRef,
            );

            const continued = scannedPost && postsRef.current[scannedPost.postId] ? 'already-captured' : postContinued;

            if (continued) {
                if (continued === 'already-captured' || continued === 'unavailable') {
                    transactionsAccepted.push(transaction);
                } else {
                    await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                }
                continue;
            }

            transactionsAccepted.push(transaction);

            // Its delete can come first: scanning backward, or in an earlier session.
            let newPost = scannedPost;
            if (!newPost!.deleted && deleteMarkersRef.current[getDeleteKey(newPost!.postId, newPost!.poster)]) {
                newPost = getDeletedPost(newPost!);
                await cachePost(newPost);
            }

            // Hidden posts' text and media aren't fetched, so viewers' browsers don't download or keep them. Text and
            // media stored on IPFS are fetched when the post is about to show (requestPostContent): only inline ones
            // here, which need no download.
            const postHidden = !!getPostHiddenStatus(newPost!);
            const sentPost = isRecurseForward && newPost!.poster === address.toLowerCase() ? findSentPost(pendingPostsRef.current, newPost!) : undefined;

            if (sentPost) {
                sentPost.txHash = newPost!.txHash;
                sentPostsRead.push(sentPost);
                pendingPostIdsRef.current[newPost!.postId] = sentPost.id;

                if (!postHidden && !newPost!.deleted) {
                    newPost = withSentContent(newPost!, sentPost);
                    cachePost(newPost);
                }
            }

            const messagePromise = !postHidden && newPost!.message && !newPost!.messageResolved && !isPostTextOnIpfs(newPost!) && getMessage(newPost!.postId, newPost!.message, rpcClientRef.current!);
            const mediaPromise = !postHidden && newPost!.media && !newPost!.mediaResolved && !isPostMediaOnIpfs(newPost!) && getPostMedia(newPost!.postId, newPost!.media, newPost!.mediaType, rpcClientRef.current!);

            const posterPromise = getPosterPromise(
                newPost!.poster,
                postersRef,
                findPostsWithRef.current === 'indexer-api',
                rpcClientRef.current!,
                indexerApiUrlRef,
            );

            if (posterPromise instanceof Promise) posterPromises.push(posterPromise);
            messagePromise && messagePromises.push(messagePromise);
            mediaPromise && mediaPromises.push(mediaPromise);

            if (newPost!.postLevel === 'Post') {
                newLatestPosts.push(newPost!.postId);
            }

            if (!postHidden || newPost!.postLevel === 'Post') {
                const newPostLatestActivity = getNewPostLatestActivity(
                    isRecurseForward,
                    newPost!,
                    postsRef,
                    postLatestActivityRef,
                );

                Object.assign(postLatestActivityRef.current, newPostLatestActivity);
                Object.keys(newPostLatestActivity).forEach((postId) => changedActivityPostIds.add(postId));
            }

            const newPosts = { [newPost!.postId]: newPost as Post };
            const timeOfReply = (postId: string) => postId === newPost!.postId ? newPost!.timestamp : timeOfPost(postId);

            const newReplyPosts: Record<string, string> = {};
            const newForwardOrphanedReplyPosts: Record<string, string> = {};
            const newBackwardOrphanedReplyPosts: Record<string, string> = {};
            const newDeOrphanedReplyPosts: Record<string, string> = {};

            const updatedDeorphanedPosts: Record<string, Post> = {};

            if (newPost!.postLevel === 'Comment') {
                const discussionPostId = newPost!.channelPostId;
                const discussionPost = postsRef.current[discussionPostId];
                const orphaned = !discussionPost || discussionPost.orphaned;

                const channelId = discussPrefix + discussionPostId;
                postsRef.current[channelId] = { orphaned } as Post;

                const replyToPost = postsRef.current[channelId];

                saveReplyPostId(
                    newPost!.postId,
                    channelId,
                    replyToPost,
                    isRecurseForward,
                    replyPostsTreeRef.current,
                    forwardOrphanedReplyPostsTreeRef.current,
                    backwardOrphanedReplyPostsTreeRef.current,
                    newReplyPosts,
                    newForwardOrphanedReplyPosts,
                    newBackwardOrphanedReplyPosts,
                    timeOfReply,
                );

                if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                    newPost!.orphaned = true;
                }

            } else {
                const replyToPost = postsRef.current[newPost!.replyToPostId];

                saveReplyPostId(
                    newPost!.postId,
                    newPost!.replyToPostId,
                    replyToPost,
                    isRecurseForward,
                    replyPostsTreeRef.current,
                    forwardOrphanedReplyPostsTreeRef.current,
                    backwardOrphanedReplyPostsTreeRef.current,
                    newReplyPosts,
                    newForwardOrphanedReplyPosts,
                    newBackwardOrphanedReplyPosts,
                    timeOfReply,
                );

                if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                    newPost!.orphaned = true;
                }

                deOrphanReplyPosts(
                    newPost!.postId,
                    newPost!,
                    forwardOrphanedReplyPostsTreeRef.current,
                    backwardOrphanedReplyPostsTreeRef.current,
                    postsRef.current,
                    newForwardOrphanedReplyPosts,
                    newBackwardOrphanedReplyPosts,
                    newDeOrphanedReplyPosts,
                    updatedDeorphanedPosts,
                );

                deOrphanReplyPosts(
                    discussPrefix + newPost!.postId,
                    newPost!,
                    forwardOrphanedReplyPostsTreeRef.current,
                    backwardOrphanedReplyPostsTreeRef.current,
                    postsRef.current,
                    newForwardOrphanedReplyPosts,
                    newBackwardOrphanedReplyPosts,
                    newDeOrphanedReplyPosts,
                    updatedDeorphanedPosts,
                );
            }

            Object.assign(postsRef.current, updatedDeorphanedPosts, newPosts);
            notePostTxHash(newPost!);
            newActivityKeys.push(getPostActivityKey(newPost!.postId));
            Object.assign(replyPostsTreeRef.current, newReplyPosts);
            Object.assign(deOrphanedReplyPostsTreeRef.current, newDeOrphanedReplyPosts);
            Object.assign(forwardOrphanedReplyPostsTreeRef.current, newForwardOrphanedReplyPosts);
            Object.assign(backwardOrphanedReplyPostsTreeRef.current, newBackwardOrphanedReplyPosts);

            const profileActivity = { ...(profileActivityRef.current[newPost!.poster] ?? defaultProfileActivity) };
            const addByTime = (postIds: string[]) => insertByTime(postIds, newPost!.postId, (postId) => postsRef.current[postId]?.timestamp, isRecurseForward);
            if (newPost!.isLike) {
                profileActivity.likes = addByTime(profileActivity.likes);
            }
            if (newPost!.postLevel === 'Comment' && !newPost!.isLike) {
                profileActivity.comments = addByTime(profileActivity.comments);
            }
            if (newPost!.postLevel === 'Reply' && !newPost!.isLike) {
                profileActivity.replies = addByTime(profileActivity.replies);
            }
            if (newPost!.postLevel === 'Post' && !newPost!.isLike) {
                profileActivity.posts = addByTime(profileActivity.posts);
            }
            if (newPost!.media) {
                profileActivity.media = addByTime(profileActivity.media);
            }
            profileActivityRef.current[newPost!.poster] = profileActivity;


            let newNotifications: NotificationItem[] = [];

            if (newPost!.poster === address.toLowerCase()) {
                const postTips = postTipsRef.current[newPost!.postId];

                if (postTips) {
                    const tips = postTips.tips;

                    for (let index = 0; index < tips.length; index++) {
                        const tip = tipsRef.current[tips[index]];
                        newNotifications = [ ...newNotifications, { timestamp: tip.timestamp, postId: tip.postId, type: 'tip', read: false, tipTxHash: tip.txHash } ];
                    }
                }

                // likes scanned before the post (scanning backward)
                const likeActions = Object.values(postLikesRef.current[newPost!.postId] ?? {});

                for (let index = 0; index < likeActions.length; index++) {
                    const likeNotification = getLikeNotification(likeActions[index], newPost!, address);
                    newNotifications = likeNotification ? [ ...newNotifications, likeNotification ] : newNotifications;
                }
            }

            if (!newPost!.orphaned) {
                newNotifications = [ ...newNotifications, ...getNotifications(newPost!, address, postsRef) ];
            }

            const updatedDeorphanedPostsArray = Object.keys(updatedDeorphanedPosts);
            for (let index = 0; index < updatedDeorphanedPostsArray.length; index++) {
                const post = updatedDeorphanedPosts[updatedDeorphanedPostsArray[index]];
                newNotifications = post ? [ ...newNotifications, ...getNotifications(post, address, postsRef) ] : newNotifications;
            }

            newNotifications = newNotifications.filter((notification) => {
                const activityPost = postsRef.current[notification.postId];
                return notification.type === 'tip' || !activityPost || !getPostHiddenStatus(activityPost);
            });

            for (let index = 0; index < newNotifications.length; index++) {
                const { type, postId } = newNotifications[index];
                if (type === 'tag' && getTagStatus(postsRef.current[postId], address) === 'unread') {
                    // Not awaited: IPFS can be slow.
                    notifyOnceTextTags(newNotifications[index], address).catch(console.error);
                    continue;
                }

                const added = await addNotification(newNotifications[index], address);
                if (added) setUnreadNotifications(current => current + 1);
            }
        }

        // Posts show before their posters' details (name, picture, identity), which are looked up in the background
        // and drawn when they arrive: a new poster's profile picture comes from IPFS, which can be slow. A lookup
        // that fails is tried again by the forward scan (retryPosters).
        if (posterPromises.length) {
            Promise.allSettled(posterPromises).then(() => forceUpdate());
        }

        await resolveNewTextForPosts(messagePromises, postsRef);
        await resolveNewMediaForPosts(mediaPromises, postsRef);

        if (newLatestPosts.length) {
            latestPostsRef.current = mergeSortedByTime(latestPostsRef.current, newLatestPosts, timeOfPost, isRecurseForward);
            setLatestPosts(latestPostsRef.current);
        }

        const latestActivityUpdated = mergeLatestActivity(latestActivityRef.current, newLatestPosts, changedActivityPostIds, postLatestActivityRef.current, isRecurseForward);

        if (latestActivityUpdated !== latestActivityRef.current) {
            latestActivityRef.current = latestActivityUpdated;
            setLatestActivity(latestActivityUpdated);
        }

        const activityFeedUpdated = mergeActivityFeed(activityFeedRef.current, newActivityKeys, postsRef.current, tipsRef.current, isRecurseForward);

        if (activityFeedUpdated !== activityFeedRef.current) {
            activityFeedRef.current = activityFeedUpdated;
            setActivityFeed(activityFeedUpdated);
        }

        // One still being sent goes once the node answers.
        sentPostsRead.filter(({ status }) => status !== 'sending').forEach(removePendingContent);

        // After the step's posts show, before its blocks count as scanned.
        if (messageTransactions.length) {
            await processMessages(messageTransactions, isRecurseForward, address);
        }

        return transactionsAccepted;
    };

    const postScannerFactory = (
        recurseDirection: string,
        contentSource: string,
        recurse: RecurseForward | RecurseBackward,
        setBlockCaptured: React.Dispatch<React.SetStateAction<number>>,
        blockCapturedRef: React.RefObject<number>,
        contractAddress: string,
        pendingBlock?: number,
    ) => {
        const isRecurseForward = recurseDirection === 'forward';
        const isContentSourceRpc = contentSource === 'rpc';

        const isRecurseForwardWithRpcOnly = isRecurseForward && isContentSourceRpc;
        const isRecurseForwardWithIndexerApi = isRecurseForward && !isContentSourceRpc;
        const isRecurseBackwardWithRpcOnly = !isRecurseForward && isContentSourceRpc;
        const isRecurseBackwardWithIndexerApi = !isRecurseForward && !isContentSourceRpc;

        // The ref is updated for immediate effect, the state is updated for the rerender.
        const setBlockCapturedRefState = (block: number) => {
            blockCapturedRef.current = block;
            setBlockCaptured(block);
        };

        return async function postFinder() {
            const address = postersAddressRef.current;
            // The backward indexer scan advances its page cursor before fetching the page's details: kept to rewind it if they fail.
            const pageCursor = isRecurseBackwardWithIndexerApi ? { contract: pastContractAddressRef.current, continuationToken: continuationTokenRef.current } : undefined;

            if (isRecurseForward) retryPosters();

            try {
                
                let transactions: PostFinderTransaction[] = [];

                let cachedEndBlockHeight;

                if (isRecurseForwardWithRpcOnly || isRecurseBackwardWithRpcOnly) {
                    const cachedRange = isRecurseBackwardWithRpcOnly && await getBlocksCapturedRange(pendingBlock!);
                    if (cachedRange) {
                        cachedEndBlockHeight = cachedRange.end_block_height;
                        transactions = cachedRange.transactions
                            .map(readCapturedTransaction)
                            .filter((item) => item.timestamp < initialBlockTimestamp);
                    } else if (isRecurseBackwardWithRpcOnly && pendingBlock === initialBlock) {
                        // Note that recurse forward starts at the initial block. We also start recurse backward at initial block for the opportunity to capture a cached range (if existing).
                        throw 'no transactions';
                    } else {
                        const { result: getBlockByHeightResult, error } = await rpcClientRef.current!('bcn_blockAt', [pendingBlock!]);

                        if (error) {
                            throw 'rpc unavailable';
                        }

                        if (getBlockByHeightResult === null) {
                            throw 'no block';
                        }
                        
                        if (getBlockByHeightResult.transactions === null) {
                            setBlockCapturedRefState(pendingBlock!);

                            if (isRecurseBackwardWithRpcOnly) {
                                pastContractAddressRef!.current = getContractAt(contracts, getBlockByHeightResult.timestamp) ?? pastContractAddressRef!.current;
                            }
                            throw 'no transactions';
                        }

                        transactions = getBlockByHeightResult.transactions.map((txHash: string) => ({ txHash, timestamp: getBlockByHeightResult.timestamp, blockHeight: getBlockByHeightResult.height }));
                    }
                } else if (isRecurseForwardWithIndexerApi) {
                    const { result: getBlockByHeightResult, error: getBlockByHeightError } = await getBlockAtWithIdenaIndexerApi(indexerApiUrl, pendingBlock!);

                    if (getBlockByHeightError && getBlockByHeightError?.message !== 'no data found') {
                        throw toIndexerApiError(getBlockByHeightError);
                    }

                    if (getBlockByHeightError?.message === 'no data found') {
                        throw 'no block';
                    }

                    if (getBlockByHeightResult.txCount === 0) {
                        setBlockCapturedRefState(pendingBlock!);
                        throw 'no transactions';
                    }

                    const { result: getblockTxsResult, error: getblockTxsError } = await getblockTxsWithIdenaIndexerApi(indexerApiUrl, pendingBlock!);
                    
                    if (getblockTxsError) {
                        throw toIndexerApiError(getblockTxsError);
                    }

                    transactions = getblockTxsResult
                        ?.filter((transaction: any) => transaction.type === 'CallContract' && allContractMethods.includes(transaction.txReceipt?.method) && transaction.to?.toLowerCase() === CONTRACT_ADDRESS.toLowerCase() && transaction.txReceipt?.success === true)
                        .map((transaction: any) => ({ txHash: transaction.hash, timestamp: getTimestampFromIndexerApi(transaction.timestamp), blockHeight: pendingBlock, contract: CONTRACT_ADDRESS.toLowerCase() }))
                    ?? [];
                } else if (isRecurseBackwardWithIndexerApi) {
                    if (continuationTokenRef!.current === 'finished processing') {
                        throw 'no more transactions';
                    }

                    const lastBlockHeight = partialPastBlockCapturedRef.current?.lastBlockHeight;
                    const cachedRange = lastBlockHeight ? await getBlocksCapturedRangeOverlapping(partialPastBlockCapturedRef.current?.lastBlockHeight) : undefined;
                    let cachedRangeInvalidated = false;

                    if (cachedRange) {
                        const txIndexStart = cachedRange.transactions.findIndex((item) => item.startsWith(partialPastBlockCapturedRef.current.lastValidTxHash));
                        const txsRemaining = txIndexStart >= 0 ? cachedRange.transactions.slice(txIndexStart + 1) : [];

                        if (txsRemaining.length < INDEXER_API_ITEMS_LIMIT) {
                            cachedRangeInvalidated = true;
                        } else {
                            const continuationDetails = cachedRange.indexer_api_continuation_details!;

                            const rawTransactions = [ ...txsRemaining, ...continuationDetails.nextBlockTransactions ];

                            transactions = rawTransactions
                                .map(readCapturedTransaction)
                                .filter((item) => item.timestamp < initialBlockTimestamp);

                            pastContractAddressRef!.current = continuationDetails.contract;
                            continuationTokenRef!.current = continuationDetails.continuationToken;
                        }
                    }

                    if (!cachedRange || cachedRangeInvalidated) {
                        const { result, continuationToken, error } = await getPastTxsWithIdenaIndexerApi(indexerApiUrl, pastContractAddressRef!.current, INDEXER_API_ITEMS_LIMIT, continuationTokenRef!.current);
                        
                        if (error) {
                            throw toIndexerApiError(error);
                        }

                        const filteredBalanceUpdates = result ? filterIndexerApiBalanceUpdates(result, allContractMethods, pastContractAddressRef!.current) : [];

                        transactions = filterTransactionsByCutoffTimestamp(
                            pastContractAddressRef!.current,
                            filteredBalanceUpdates,
                            // Calls sent to a contract after it was replaced (from an older app) aren't shown.
                            contracts.map(({ address, until }) => ({ contract: address, timestamp: Math.min(until, initialBlockTimestamp) })),
                        );

                        if (continuationToken) {
                            continuationTokenRef!.current = continuationToken;
                        } else {
                            const nextContract = getNextContract(pastContractAddressRef!.current, contracts.map(({ address }) => address));

                            if (nextContract) {
                                pastContractAddressRef!.current = nextContract;
                                continuationTokenRef!.current = undefined;
                            } else {
                                continuationTokenRef!.current = 'finished processing';
                            }
                        }
                    }

                } else {
                    throw 'this should not happen';
                }

                const transactionsWithDetailsPromises = [];
                // RPC, scanning forward: the block's moderation transactions, by their place in the block.
                const moderationReceipts: { txHash: string, timestamp: number, events: { contract?: string, event: string, args?: string[] }[] }[] = [];

                for (let index = 0; index < transactions.length; index++) {
                    const transaction = transactions[index];

                    const cachedItem = cachedPostsRef.current[transaction.txHash]
                        ?? cachedTipsRef.current[transaction.txHash]
                        ?? cachedMessagesRef.current[transaction.txHash]
                        ?? cachedPublicMessagesRef.current[transaction.txHash]
                        ?? cachedLikesRef.current[transaction.txHash]
                        ?? cachedDeletesRef.current[transaction.txHash];

                    if (isIgnored(cachedIgnoresRef.current[transaction.txHash], address, sendMessageMethod)) {
                        continue;
                    } else if (cachedItem) {
                        const item: TransactionCached = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: getCachedItemMethod(transaction.txHash),
                            blockHeight: transaction.blockHeight,
                            contract: transaction.contract,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (isContentSourceRpc) {
                        const promisedItem = rpcClientRef.current!('bcn_txReceipt', [transaction.txHash]).then(receipt => {
                            if (!receipt.error && isRecurseForward && receipt.result?.success === true && isModerationContractCall(receipt.result.contract, receipt.result.method)) {
                                moderationReceipts[index] = { txHash: transaction.txHash, timestamp: transaction.timestamp, events: receipt.result.events ?? [] };
                                return;
                            }
                            const conditional = (receipt.error && (() => { throw 'rpc unavailable'; })()) ||
                                receipt.result &&
                                receipt.result.success === true &&
                                receipt.result.contract === contractAddress.toLowerCase() &&
                                allContractMethods.includes(receipt.result.method);
                            if (!conditional) {
                                return;
                            }
                            const contract: string = receipt.result.contract;
                            const events = preV7.isContract(contract)
                                ? preV7.readRpcReceiptEvents(receipt.result.events)
                                : { events: readRpcEvents(receipt.result.events, contract) };
                            return {
                                ...events,
                                method: receipt.result.method,
                                contract,
                                txHash: transaction.txHash,
                                timestamp: transaction.timestamp,
                                blockHeight: transaction.blockHeight,
                            };
                        });
                        transactionsWithDetailsPromises.push(promisedItem);
                    } else {
                        const promisedItem = getTxEventsWithIdenaIndexerApi(indexerApiUrl, transaction.txHash, 10).then(receipt => {
                            const conditional = (receipt.error && (() => { throw toIndexerApiError(receipt.error); })()) || receipt.result;
                            if (!conditional) {
                                return;
                            }
                            if (preV7.isContract(transaction.contract)) {
                                return {
                                    ...preV7.readIndexerReceipt(receipt.result),
                                    contract: transaction.contract,
                                    txHash: transaction.txHash,
                                    timestamp: transaction.timestamp,
                                    blockHeight: transaction.blockHeight,
                                };
                            }
                            const events = readIndexerEvents(receipt.result);
                            const method = events.find((event) => allContractMethods.includes(event.event))?.event;
                            return method && {
                                events,
                                method,
                                contract: transaction.contract,
                                txHash: transaction.txHash,
                                timestamp: transaction.timestamp,
                                blockHeight: transaction.blockHeight,
                            };
                        });
                        transactionsWithDetailsPromises.push(promisedItem);
                    }
                }

                // Contract v7's calls before the app started using it aren't shown.
                const transactionsWithDetails: (EventTransaction | TransactionCached)[] = (await Promise.all(transactionsWithDetailsPromises))
                    .filter(item => !!item)
                    .filter(item => !(item.contract === CONTRACT_ADDRESS.toLowerCase() && item.timestamp < CONTRACT_FROM));

                // Applied before the block's posts, so a post by an account banned in the same block isn't fetched.
                let moderationChanged = false;
                for (const moderationReceipt of moderationReceipts) {
                    if (moderationReceipt && applyScannedTransaction(moderationReceipt.txHash, moderationReceipt.timestamp, moderationReceipt.events)) {
                        moderationChanged = true;
                    }
                }
                if (moderationChanged) forceUpdate();

                const transactionsAccepted = await applyTransactions(transactionsWithDetails, isRecurseForward, isContentSourceRpc, address);

                const lastValidTransaction = transactionsAccepted[transactionsAccepted.length - 1];
                let lastBlockHeight;

                if (isRecurseForward || isRecurseBackwardWithRpcOnly) {
                    lastBlockHeight = cachedEndBlockHeight ?? pendingBlock!;
                    partialPastBlockCapturedRef.current = { lastBlockHeight: 0, lastValidTxHash: '' };
                    setBlockCapturedRefState(lastBlockHeight);
                }

                if (isRecurseBackwardWithIndexerApi && lastValidTransaction) {
                    const { result: getTxResult, error: getTxError } = await getTxWithIdenaIndexerApi(indexerApiUrl, lastValidTransaction.txHash);

                    if (!getTxError && getTxResult) {
                        lastBlockHeight = getTxResult.blockHeight;
                    } else {
                        throw toIndexerApiError(getTxError);
                    }

                    partialPastBlockCapturedRef.current = { lastBlockHeight, lastValidTxHash: lastValidTransaction.txHash };
                    setBlockCapturedRefState(lastBlockHeight);
                }

                if (!isRecurseForward && lastBlockHeight) {
                    let endBlock = lastBlockHeight;
                    let filteredTransactionsAccepted = transactionsAccepted;
                    let filteredTransactionsNextBlock: (EventTransaction | TransactionCached)[] = [];

                    if (isRecurseBackwardWithIndexerApi && lastValidTransaction) {
                        endBlock++;
                        filteredTransactionsAccepted = filteredTransactionsAccepted.filter((transaction) => transaction.timestamp > lastValidTransaction.timestamp);
                        const nextBlockTxsLength = transactionsAccepted.length - filteredTransactionsAccepted.length;
                        filteredTransactionsNextBlock = nextBlockTxsLength ? transactionsAccepted.slice(-nextBlockTxsLength) : [];
                    }

                    const firstBlockCaptured = initialBlock - 1;
                    if (endBlock <= firstBlockCaptured) {
                        const filterFn = getCapturedTransactionEntry;
                        const transactionTxHashArray = filteredTransactionsAccepted.map(filterFn);
                        const nextBlockTransactionTxHashArray = filteredTransactionsNextBlock.map(filterFn);
                        const indexerApiContinuationDetails = isRecurseBackwardWithIndexerApi ? { nextBlockTransactions: nextBlockTransactionTxHashArray, contract: pastContractAddressRef.current, continuationToken: continuationTokenRef.current } : undefined;
                        await addBlocksCapturedRange(firstBlockCaptured, endBlock, transactionTxHashArray, indexerApiContinuationDetails);
                    }
                }

                if (!isRecurseForward && lastBlockHeight && lastBlockHeight <= firstBlock) {
                    throw 'no more transactions';
                }

                if (isRecurseForward) {
                    const transactionTxHashArray = transactionsAccepted.map(getCapturedTransactionEntry);
                    await addBlocksCapturedRange(pendingBlock!, pendingBlock! - 1, transactionTxHashArray);
                    (recurse as RecurseForward)();
                } else {
                    (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                }
            } catch(error) {
                console.error(error);
                if (pageCursor && (error === 'indexer api rate limited' || error === 'indexer api unavailable')) {
                    // Refetch the same page next time instead of skipping it (already captured items are recognised).
                    pastContractAddressRef.current = pageCursor.contract;
                    continuationTokenRef.current = pageCursor.continuationToken;
                }
                if (error === 'no block') {
                    if (isRecurseForward) {
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (error === 'no transactions') {
                    if (isRecurseForward) {
                        await addBlocksCapturedRange(pendingBlock!, pendingBlock! - 1, []);
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (!isRecurseForward && error === 'no more transactions') {
                    setNoMorePastBlocks(true);
                    setScanningPastBlocks(false);
                } else if (error === 'rpc unavailable') {
                    setScanningPastBlocks(false);
                    setNodeAvailable(false);
                } else if (error === 'indexer api rate limited') {
                    // Still refused after fetchIndexerApi's retries: carry on, the next step waits out the indexer pause. The
                    // backward scan has used up its time by then, so its TTL check ends it the normal way.
                    if (isRecurseForward) {
                        (recurse as RecurseForward)();
                    } else {
                        (recurse as RecurseBackward)(Math.floor(Date.now() / 1000));
                    }
                } else if (error === 'indexer api unavailable') {
                    setScanningPastBlocks(false);
                    setIdenaIndexerApiUrlInvalid(true);
                } else {
                    setScanningPastBlocks(false);
                }
            }
        };
    };

    // Decodes the messages a scan step found and files them into conversations, in the step's direction. A message that
    // fails is skipped, not retried, and errors never reach the scanner.
    const processMessages = async (
        transactions: (EventTransaction | TransactionCached)[],
        isRecurseForward: boolean,
        address: string,
    ) => {
        const timeOfMessage = (messageId: string) => messagesRef.current[messageId]?.timestamp;
        // Yours among them that were shown as unconfirmed, or failed, until now.
        const sentMessagesRead: PendingMessage[] = [];

        try {
            const ownAddress = address.toLowerCase();
            const posterPromises = [];
            const messagePromises: MessagePromise[] = [];
            const mediaPromises: MediaPromise[] = [];
            const newMessages: Message[] = [];

            let reader: MessageReader | undefined;
            if (canUseMessages) {
                try {
                    reader = { address: ownAddress, privateKey: hexToUint8Array(await unlockKey()) };
                } catch (error) {
                    console.error(error);
                }
            }

            for (const transaction of transactions) {
                const cachedTx = (transaction as TransactionCached).cachedItem as Message | undefined;
                const isPreV7 = !cachedTx && preV7.isContract(transaction.contract);
                const isPublic = cachedTx ? cachedTx.kind === 'public' : transaction.method === sendPublicMessageMethod;

                if (!reader && !isPublic) continue;

                let decoded: { newMessage?: Message, continued?: boolean | string };
                try {
                    decoded = cachedTx ? { newMessage: cachedTx } : isPreV7 ? await preV7.processMessage(
                        (transaction as EventTransaction),
                        unlockKey,
                        address,
                        messagesRef,
                        thisChannelId,
                    ) : await processMessage(
                        transaction as EventTransaction,
                        reader,
                        messagesRef,
                    );
                } catch (error) {
                    console.error(`message ${transaction.txHash} skipped`, error);
                    continue;
                }

                const { newMessage: scannedMessage, continued: messageContinued } = decoded;
                const continued = scannedMessage && messagesRef.current[scannedMessage.messageId] ? 'already-captured' : messageContinued;

                if (continued) {
                    if (continued === true) {
                        await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance', owner: ownAddress });
                    }
                    continue;
                }

                const sentMessage = isRecurseForward ? findSentMessage(pendingMessagesRef.current, transaction as EventTransaction) : undefined;
                const newMessage = sentMessage ? withSentMessageContent(scannedMessage!, sentMessage) : scannedMessage;

                // pre-v7: preV7.processMessage caches its own.
                if (!cachedTx && !isPreV7) {
                    await cacheAnyMessage(newMessage!, address, reader && unlockKey);
                }

                // One you sent is read by the scan, and on its own once it's in a block: the other one got here first.
                if (messagesRef.current[newMessage!.messageId]) continue;

                if (sentMessage) {
                    sentMessage.messageId = newMessage!.messageId;
                    sentMessagesRead.push(sentMessage);
                    pendingPostIdsRef.current[messagePrefix + newMessage!.messageId] = sentMessage.id;
                }

                const messagePromise = newMessage!.message && !newMessage!.messageResolved && getMessage(newMessage!.messageId, newMessage!.message, rpcClientRef.current!, newMessage!.textPassword)
                    .catch((error) => {
                        console.error(error);
                        return { id: newMessage!.messageId, message: 'Issue loading message' };
                    });
                const mediaPromise = newMessage!.media && !newMessage!.mediaResolved && getMedia(newMessage!.messageId, newMessage!.media, newMessage!.mediaType, rpcClientRef.current!, newMessage!.mediaPassword)
                    .catch(async (error) => {
                        console.error(error);
                        return { id: newMessage!.messageId, image: await getErrorLoadingMediaFile(), video: undefined, audio: undefined, cid: '' };
                    });

                const allParticipants = [ newMessage!.sender, ...newMessage!.participants ];

                for (let index = 0; index < allParticipants.length; index++) {
                    const participant = allParticipants[index];

                    const posterPromise = getPosterPromise(
                        participant,
                        postersRef,
                        findPostsWithRef.current === 'indexer-api',
                        rpcClientRef.current!,
                        indexerApiUrlRef,
                    );
                    posterPromises.push(posterPromise);
                }

                const newReplyPosts: Record<string, string> = {};
                const newForwardOrphanedReplyPosts: Record<string, string> = {};
                const newBackwardOrphanedReplyPosts: Record<string, string> = {};
                const newDeOrphanedReplyPosts: Record<string, string> = {};

                const updatedMessages: Record<string, Message> = {};

                if (newMessage!.isLike) {
                    const replyToMessage = messagesRef.current[newMessage!.replyToMessageId];

                    saveReplyPostId(
                        newMessage!.messageId,
                        messagePrefix + newMessage!.replyToMessageId,
                        replyToMessage,
                        isRecurseForward,
                        replyPostsTreeRef.current,
                        forwardOrphanedReplyPostsTreeRef.current,
                        backwardOrphanedReplyPostsTreeRef.current,
                        newReplyPosts,
                        newForwardOrphanedReplyPosts,
                        newBackwardOrphanedReplyPosts,
                        (messageId) => (messageId === newMessage!.messageId ? newMessage!.timestamp : timeOfMessage(messageId)) ?? 0,
                    );

                    if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                        newMessage!.orphaned = true;
                    }

                    // Yours, which shows as everyone's from here on.
                    const sentLike = isRecurseForward ? findSentMessage(pendingActionsRef.current, transaction as EventTransaction) : undefined;
                    if (sentLike) removePendingAction(sentLike);
                }

                deOrphanReplyPosts(
                    messagePrefix + newMessage!.messageId,
                    newMessage!,
                    forwardOrphanedReplyPostsTreeRef.current,
                    backwardOrphanedReplyPostsTreeRef.current,
                    messagesRef.current,
                    newForwardOrphanedReplyPosts,
                    newBackwardOrphanedReplyPosts,
                    newDeOrphanedReplyPosts,
                    updatedMessages,
                );

                messagePromise && messagePromises.push(messagePromise);
                mediaPromise && mediaPromises.push(mediaPromise);

                Object.assign(replyPostsTreeRef.current, newReplyPosts);
                Object.assign(deOrphanedReplyPostsTreeRef.current, newDeOrphanedReplyPosts);
                Object.assign(messagesRef.current, updatedMessages, { [newMessage!.messageId]: newMessage! });
                Object.assign(forwardOrphanedReplyPostsTreeRef.current, newForwardOrphanedReplyPosts);
                Object.assign(backwardOrphanedReplyPostsTreeRef.current, newBackwardOrphanedReplyPosts);

                newMessages.push(newMessage!);
            }

            await Promise.allSettled(posterPromises);
            await resolveNewTextForMessages(messagePromises, address, reader && unlockKey, messagesRef);
            await resolveNewMediaForMessages(mediaPromises, address, reader && unlockKey, messagesRef);

            const conversationKeys: string[] = [];

            for (let index = 0; index < newMessages.length; index++) {
                const newMessage = newMessages[index];

                try {
                    const participants = newMessage.participants;
                    const isParticipant = participants.includes(ownAddress);
                    const needsPubkeys = isParticipant && newMessage.kind !== 'public';
                    for (let index = 0; needsPubkeys && index < participants.length; index++) {
                        const participantAddress = participants[index];
                        const participant = postersRef.current[participantAddress];
                        if (participant && !participant.pubkey) {
                            try {
                                const pubkey = await lookUpPubkey(participantAddress, participantAddress === newMessage.sender ? newMessage.txHash : undefined);

                                postersRef.current = { ...postersRef.current, [participantAddress]: { ...participant, pubkey } };
                            } catch (error) {
                                console.error(error);
                            }
                        }
                    }

                    const conversationKey = newMessage.conversationKey;
                    const conversationMessages = conversationsRef.current[conversationKey]?.messages ?? [];
                    // By time: one you sent is added once it's in a block, before the scan gets to those ahead of it.
                    const messages = insertByTime(conversationMessages, newMessage.messageId, timeOfMessage, isRecurseForward);

                    const conversation = { participants, messages, kind: newMessage.kind };
                    conversationsRef.current = { ...conversationsRef.current, [conversationKey]: conversation };

                    // Anyone who can read a message is notified of being tagged in it, also in others' public conversations.
                    const loadedMessage = messagesRef.current[newMessage.messageId] ?? newMessage;
                    if (newMessage.sender !== ownAddress && !newMessage.isLike && findTags(loadedMessage.message).includes(ownAddress) && !isPublicMessageHidden(newMessage)) {
                        const added = await addNotification({ timestamp: newMessage.timestamp, postId: messagePrefix + newMessage.messageId, type: 'tag', read: false, messageId: newMessage.messageId }, address);
                        if (added) setUnreadNotifications((unread) => unread + 1);
                    }

                    if (!isParticipant) continue;

                    conversationKeys.push(conversationKey);

                    // Anyone can name you in a public message: it notifies only from a validated identity.
                    const notifies = newMessage.kind !== 'public' || validatedStates.includes(newMessage.sendersDetails_atTimeOfMessage.state);

                    if (newMessage.sender !== ownAddress && !newMessage.isLike && notifies) {
                        try {
                            const added = await addUnreadMessage(newMessage.messageId, address);
                            if (added) setUnreadMessages(current => current + 1);
                        } catch (error) {
                            console.error(error);
                        }
                    }
                } catch (error) {
                    console.error(error);
                }
            }

            const timeOfConversation = (conversationKey: string) => {
                const lastMessageId = conversationsRef.current[conversationKey]?.messages.find((messageId) => messagesRef.current[messageId]);
                return lastMessageId && timeOfMessage(lastMessageId) || undefined;
            };

            setLatestConversationActivity((current) => conversationKeys.reduce((keys, conversationKey) => {
                if (isRecurseForward) return insertByTime(keys.filter((key) => key !== conversationKey), conversationKey, timeOfConversation, true);

                return keys.includes(conversationKey) ? keys : [...keys, conversationKey];
            }, current));

        } catch (error) {
            console.error(error);
        } finally {
            // Listed in their conversations by now.
            sentMessagesRead.forEach(removePendingContent);
        }
    };

    const setPostMediaAttachmentHandler = async (attachmentId: string, pickedFile: File, ipfsUrl?: string) => {
        const howToStoreMore = loginMethod === 'key'
            ? `The node you logged in with doesn't store files. Log in with another one, such as ${defaultNodeUrl}, or with your own node,`
            : 'Log in with a private key or your own node';
        const isPostVideo = attachmentId.startsWith('post-') && getMediaKind(pickedFile.type) === 'video';
        const longVideoNote = !canStoreOnIpfs && isPostVideo ? ` ${howToStoreMore} to post longer videos in pieces.` : '';

        if (!ipfsUrl && pickedFile.size > MAX_PICKED_MEDIA_BYTES) {
            alert(`${getMediaTooLargeMessage(pickedFile)}${longVideoNote}`);
            return;
        }

        const prepared = await prepareMediaAttachment(pickedFile, !!ipfsUrl);

        if ('error' in prepared) {
            alert(prepared.error);
            return;
        }

        const { file } = prepared;
        const attachments = postMediaAttachmentsRef.current[attachmentId] ?? [];

        if (canStoreOnIpfs && file.size > MAX_POST_MEDIA_BYTES) {
            alert(getMediaTooLargeMessage(file));
            return;
        }

        if (!canStoreOnIpfs && !ipfsUrl && getInlineMediaBytes(attachments) + file.size > maxInlineMediaKb * 1024) {
            alert(`${maxInlineMediaKb} KB${attachments.length ? ' in total' : ''} is the maximum media size with this login. ${howToStoreMore} for media of up to 900 KB each${isPostVideo ? ', or longer videos in pieces' : ''}.`);
            return;
        }

        insertPostMediaAttachment(attachmentId, { file, ipfsUrl });
    };

    const insertPostMediaAttachment = (attachmentId: string, attachment: PostMediaAttachment) => {
        const attachments = postMediaAttachmentsRef.current[attachmentId] ?? [];
        // Sounds go after the pictures and videos, as posts show them, so a post's media are posted in the order shown.
        const soundsStart = attachments.findIndex((existing) => getMediaKind(existing.file.type) === 'audio');
        const insertAt = getMediaKind(attachment.file.type) === 'audio' || soundsStart === -1 ? attachments.length : soundsStart;

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: [...attachments.slice(0, insertAt), attachment, ...attachments.slice(insertAt)] };
    };

    // A video of more than 900 KB picked for a post, when the login can store files on IPFS: it's posted in pieces
    // (longVideo.ts), prepared in ModalLongVideoComponent first.
    const isLongVideoPick = async (attachmentId: string, file: File, ipfsUrl?: string) => {
        if (ipfsUrl || !canStoreOnIpfs || !attachmentId.startsWith('post-') || file.size <= MAX_POST_MEDIA_BYTES) return false;

        const format = sniffMediaFormat(new Uint8Array(await file.slice(0, 64).arrayBuffer()));

        return format === 'mp4' || format === 'webm';
    };

    const longVideoPreparedHandler = (attachmentId: string, attachment: PostMediaAttachment) => {
        insertPostMediaAttachment(attachmentId, attachment);
        forceUpdate();
    };

    const getRpcPostMediaError = (postMediaAttachments: PostMediaAttachment[], storeMediaIpfs?: boolean) => {
        const tooLargeAttachment = postMediaAttachments.find((attachment) => !attachment.ipfsUrl && !attachment.longVideo && attachment.file.size > MAX_POST_MEDIA_BYTES);

        if (storeMediaIpfs && tooLargeAttachment) {
            return getMediaTooLargeMessage(tooLargeAttachment.file);
        }

        if (!storeMediaIpfs && getInlineMediaBytes(postMediaAttachments) > maxInlineMediaKb * 1024) {
            return `${maxInlineMediaKb} KB${postMediaAttachments.length > 1 ? ' in total' : ''} is the maximum media size when storing on the blockchain. Store media on IPFS instead.`;
        }
    };

    const lookUpName = (name: string) => getNameHolderWithRpc(rpcClientRef.current!, name);

    // A composer's text as it's sent, its tags as addresses, and the accounts it tags. Undefined when it shouldn't be
    // sent: the reason was alerted. No composer sends meanwhile, so that a second click doesn't send it twice.
    const resolveTagsOrAlert = async (text: string) => {
        if (!text.includes('@')) return { text, tags: [] };

        setResolvingTags(true);
        const resolved = await resolveTags(text, lookUpName).finally(() => setResolvingTags(false));

        if ('error' in resolved) {
            alert(resolved.error);
            return;
        }

        return resolved;
    };

    // Whether posts, messages, likes and tips show what they cost before they're sent: with your own node, where you also
    // choose what goes on IPFS, and with your private key. (With an address, the Idena Web App shows the
    // max fee when you sign.)
    const showsCost = loginMethod === 'rpc' || loginMethod === 'key';

    const getComposerTextareaId = (kind: 'post' | 'message', location: string) => `${kind}-input-${location}`;

    // Null when it isn't on the page. It's another element once you've left the page and come back.
    const getComposerTextarea = (kind: 'post' | 'message', location: string) =>
        document.getElementById(getComposerTextareaId(kind, location)) as HTMLTextAreaElement | null;

    // The text typed so far for a post or message.
    const getComposerText = (kind: 'post' | 'message', location: string) => getComposerTextarea(kind, location)?.value ?? '';

    const putBackComposerText = (kind: 'post' | 'message', location: string, text: string) => {
        const textarea = getComposerTextarea(kind, location);

        if (!textarea) {
            unsentTextsRef.current[getComposerTextareaId(kind, location)] = text;
        } else if (!textarea.value) {
            textarea.value = text;
        }
    };

    const getUnsentFiles = (attachmentId: string) => unsentFilesRef.current[attachmentId] ??= [];

    // Sends a post, message, like, tip or delete, with everything else locked until the node answers. That can take a while, when
    // its answer is lost. By then, it shows as unconfirmed.
    const sendLocked = async (kind: SendingKind, location: string, send: () => Promise<SentTx>) => {
        setSendingFrom({ kind, location });

        const result = await send().catch((error): SentTx => ({ error: error instanceof Error ? error.message : String(error) }));

        setSendingFrom(undefined);

        return result;
    };

    const removePendingAction = (action: PendingAction) => {
        pendingActionsRef.current = pendingActionsRef.current.filter((other) => other !== action);
        forceUpdate();
    };

    const addPendingContent = (pending: PendingPost | PendingMessage) => {
        if (pending.kind !== 'message') {
            pendingPostsRef.current = [...pendingPostsRef.current, pending];
            return;
        }

        const { conversationKey, participants, kind } = pending.message;
        pendingMessagesRef.current = [...pendingMessagesRef.current, pending];

        // The first one of a conversation.
        if (!conversationsRef.current[conversationKey]) {
            conversationsRef.current = { ...conversationsRef.current, [conversationKey]: { participants, messages: [], kind } };
        }
    };

    const removePendingContent = (pending: PendingPost | PendingMessage) => {
        pending.following.abort();
        pendingPostsRef.current = pendingPostsRef.current.filter((other) => other !== pending);
        pendingMessagesRef.current = pendingMessagesRef.current.filter((other) => other !== pending);
        setSendFailures((failures) => withoutFailedSend(failures, pending.id));
        forceUpdate();
    };

    // Sends a like, unlike, tip or delete, which shows at once: as unconfirmed until it's in a block, and no longer if it
    // isn't sent, or fails after. path: the page of what it's for.
    const sendAction = async (sent: Pick<PendingAction, 'kind' | 'postId' | 'amount' | 'payloadArgs'>, path: string, location: string, send: () => Promise<SentTx>) => {
        const { kind, amount } = sent;
        const action: PendingAction = { ...sent, status: 'sending', following: new AbortController() };
        pendingActionsRef.current = [...pendingActionsRef.current, action];

        const result = await sendLocked(kind === 'unlike' ? 'like' : kind, location, send);

        if (result.error) {
            removePendingAction(action);
            alertIfNotSent(kind, result);
            return;
        }

        followPending(action, result, (failure) => {
            if (failure) setSendFailures((failures) => addSendFailure(failures, { kind, amount, path }, failure));

            removePendingAction(action);
        });
    };

    // A post or message that fails stays in its place, until you send it again or dismiss it.
    const followContent = (pending: PendingPost | PendingMessage, sent: SentTx) => followPending(pending, sent, (failure) => {
        if (!failure) {
            // The scan can have read a message already, and be loading others before it lists them: it then removes this.
            if (pending.kind !== 'message' || !pending.messageId) removePendingContent(pending);
            return;
        }

        pending.failure = failure;
        setSendFailures((failures) => addSendFailure(failures, getFailedSend(pending), failure));
        forceUpdate();
    });

    // Follows what the node took, or what was opened in the Idena Web App, until it's in a block, or never will be. onEnd
    // runs then, and is told why when it failed.
    const followPending = (pending: PendingAction | PendingPost | PendingMessage, sent: SentTx, onEnd: (failure?: FailedOutcome) => void) => {
        pending.txHash = sent.txHash;
        pending.status = sent.built ? 'signing' : 'unconfirmed';
        forceUpdate();

        const onSigned = () => {
            pending.status = 'unconfirmed';
            forceUpdate();
        };

        // One at a time, in the order they were sent, which followTx gives them in.
        followTx(rpcClientRef.current!, postersAddressRef.current, sent, { signal: pending.following.signal, onSigned }).then((outcome) => {
            settlingRef.current = settlingRef.current.then(() => settlePending(pending, outcome)).then(() => onEnd(getFailedOutcome(outcome)));
        });
    };

    // Once in a block, it's read as the scan would, without waiting for it: the scan then finds it there already.
    const settlePending = async (pending: PendingAction | PendingPost | PendingMessage, outcome: TxOutcome) => {
        if (outcome.status !== 'mined' || !outcome.receipt.success) return;

        const { txHash, timestamp, receipt } = outcome;
        const contract = CONTRACT_ADDRESS.toLowerCase();
        pending.txHash = txHash;

        await applyTransactions([{
            txHash,
            timestamp,
            method: receipt.method,
            contract,
            events: readRpcEvents(receipt.events, contract),
            ...(pending.payloadArgs && { payloadArgs: pending.payloadArgs }),
        }], true, true, postersAddressRef.current).catch(console.error);
    };

    // Sends a post or message, its files stored. Its composer is emptied at once, and it shows until it's in a block. If it
    // isn't sent after all, or may not have been, the composer gets everything back, with the IPFS urls of what was stored,
    // and it no longer shows. Gives whether it was sent: logged in with an address, once the Idena Web App opens.
    const sendFromComposer = async (pending: PendingPost | PendingMessage, send: () => Promise<SentTx>) => {
        const { location, text } = pending;
        const kind = pending.kind === 'message' ? 'message' : 'post';
        const attachmentId = `${kind}-${location}`;
        const attachments = postMediaAttachmentsRef.current[attachmentId];
        const textarea = getComposerTextarea(kind, location);

        if (textarea) textarea.value = '';
        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: undefined };
        addPendingContent(pending);

        const result = await sendLocked(kind, location, send);

        if (result.error) {
            removePendingContent(pending);
            putBackComposerText(kind, location, text);
            postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: attachments };
        } else {
            unsentFilesRef.current[attachmentId] = undefined;
            followContent(pending, result);
        }

        alertIfNotSent(kind, result);

        return !result.error;
    };

    // What submitPostHandler would send for this composer, estimated without sending anything.
    const estimatePostCostHandler = async (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => {
        const text = getComposerText('post', location);
        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

        if (!text && !postMediaAttachments.length) {
            throw new Error('No text or media provided.');
        }

        const mediaError = getRpcPostMediaError(postMediaAttachments, storeMediaIpfs);

        if (mediaError) {
            throw new Error(mediaError);
        }

        const resolved = await resolveTags(text, lookUpName);

        if ('error' in resolved) {
            throw new Error(resolved.error);
        }

        return estimatePostCost(rpcClientRef.current!, {
            signer: getSigner(),
            from: postersAddress,
            contract: CONTRACT_ADDRESS,
            method: makePostMethod,
            text: resolved.text,
            tags: resolved.tags,
            storeText: storeTextIpfs,
            attachments: postMediaAttachments,
            storeMedia: storeMediaIpfs,
            replyToPostId: replyToPostId ?? null,
            channelId: channelId ?? null,
        });
    };

    // What submitMessageHandler would send for this composer, estimated without sending anything.
    const estimateMessageCostHandler = async (location: string, recipients: string[], kind: MessageKind, replyToMessageId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => {
        const text = getComposerText('message', location);
        const postMediaAttachments = postMediaAttachmentsRef.current[`message-${location}`] ?? [];

        if (!text && !postMediaAttachments.length) {
            throw new Error('No text or media provided.');
        }

        const mediaError = getRpcPostMediaError(postMediaAttachments, storeMediaIpfs);

        if (mediaError) {
            throw new Error(mediaError);
        }

        const resolved = await resolveTags(text, lookUpName);

        if ('error' in resolved) {
            throw new Error(resolved.error);
        }

        return estimateMessageCost(rpcClientRef.current!, { signer: getSigner(), from: postersAddress, contract: CONTRACT_ADDRESS, method: getMessageMethod(kind) }, async (store) => {
            const body = await buildMessageBody({
                text: resolved.text,
                media: postMediaAttachments[0],
                kind,
                replyToMessageId: getReplyToMessageId(replyToMessageId),
                storeText: storeTextIpfs,
                storeMedia: storeMediaIpfs,
                store,
                // A copy, as nothing is stored here.
                unsentFiles: [...getUnsentFiles(`message-${location}`)],
            });

            return buildMessageContent(kind, postersAddress, recipients, body!, unlockKey, postersRef);
        });
    };

    // The node's dry run can refuse a call, which then isn't sent, and the node can refuse to send it. When its answer
    // was lost, it may have been sent.
    const alertIfNotSent = (what: string, result: SentTx) => {
        if (result.maybeSent) {
            alert(`The ${what} may have been sent: the node did not answer. Wait a minute or two and check whether it went through before sending it again, or you could pay for it twice.`);
        } else if (result.error) {
            alert(`The ${what} wasn't sent: ${result.error}`);
        }
    };

    // Stores a long video's pieces (longVideoPost.ts), showing how far it got in its composer, and gives piece 1's IPFS
    // url. Alerts why it stopped otherwise.
    const storeLongVideoPieces = async (location: string, longVideo: PreparedLongVideo) => {
        const { hostedByPoster } = longVideo;
        const total = longVideo.cut.rest.length + 1;

        const stored = await storeLongVideo({
            rpcClient: rpcClientRef.current!,
            address: postersAddressRef.current,
            signer: getSigner(),
            longVideo,
            onProgress: (done) => setStoringFiles({ attachmentId: `post-${location}`, kind: hostedByPoster ? 'hostedVideo' : 'video', done, total }),
        }).finally(() => setStoringFiles(undefined));

        if (stored.ipfsUrl === undefined) {
            alert(hostedByPoster
                ? `${stored.done} of the video's ${total} pieces are saved on your node. ${stored.error}. Post again to go on.`
                : `${stored.done} of the video's ${total} pieces are stored. ${stored.error}. Post again to go on: the pieces already stored aren't paid for again.`);
        }

        return stored.ipfsUrl;
    };

    // Stores the files of a post or message about to be sent, count in all, one after another, showing how far it got in
    // its composer, whose buttons stay disabled meanwhile. store alerts why a file wasn't stored, and gives undefined then.
    const createFileStore = (what: 'post' | 'message', attachmentId: string, count: number) => {
        let done = 0;

        return {
            store: async (bytes: Uint8Array) => {
                setStoringFiles({ attachmentId, kind: 'files', done, total: count });

                const { ipfsUrl, txHash, error } = await storeFile(rpcClientRef.current!, bytes, postersAddressRef.current, getSigner());

                if (error) {
                    alert(`The ${what} wasn't sent: ${error}.`);
                }

                done++;

                return { ipfsUrl, storeTxHash: txHash };
            },
            finish: () => setStoringFiles(undefined),
        };
    };

    const submitPostHandler = async (location: string, replyToPostId?: string, channelId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot post!');
            return false;
        }

        const attachmentId = `post-${location}`;
        const postMediaAttachments = postMediaAttachmentsRef.current[attachmentId] ?? [];
        const textarea = getComposerTextarea('post', location);

        // Its media would be sent without its text.
        if (!textarea) {
            alert('The post wasn\'t sent: its text box is no longer on the page.');
            return false;
        }

        const { inputText: textareaText, media, mediaType } = await getTextAndMediaForPost(textarea, postMediaAttachments);

        if (!textareaText && !postMediaAttachments.length) {
            alert('No text or media provided!');
            return false;
        }

        const mediaError = canStoreOnIpfs ? getRpcPostMediaError(postMediaAttachments, storeMediaIpfs) : undefined;

        if (mediaError) {
            alert(mediaError);
            return false;
        }

        // Before anything is stored and paid for.
        const resolved = await resolveTagsOrAlert(textareaText);

        if (!resolved) {
            return false;
        }

        // A stored media's IPFS url stays on its attachment, so that posting again after a failure doesn't store (and pay
        // for) it again; the cost preview leaves it out too.
        const rememberStoredMedia = (attachment: PostMediaAttachment, stored: Pick<PostMediaAttachment, 'ipfsUrl' | 'storeTxHash'>) => {
            const attachments = postMediaAttachmentsRef.current[attachmentId]?.map((other) => other === attachment ? { ...attachment, ...stored } : other);

            postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: attachments };
        };

        const { text, tags } = resolved;
        const storeText = canStoreOnIpfs && !!storeTextIpfs;
        const storeMedia = canStoreOnIpfs && !!storeMediaIpfs;
        const storedCount = (storeMedia ? postMediaAttachments.filter((attachment) => !attachment.ipfsUrl && !attachment.longVideo).length : 0)
            + (storeText && text ? 1 : 0);
        const { store, finish } = createFileStore('post', attachmentId, storedCount);

        const content = await storePostFiles({
            text,
            attachments: postMediaAttachments,
            media,
            storeText,
            storeMedia,
            store,
            storeLongVideo: (longVideo) => storeLongVideoPieces(location, longVideo),
            onMediaStored: rememberStoredMedia,
        }).finally(finish);

        // Why was alerted.
        if (!content) {
            putBackComposerText('post', location, textareaText);
            return false;
        }

        const pendingPost = createPendingPost({
            poster: postersAddress,
            posterDetails: getOwnDetails(),
            message: text,
            mediaType: mediaType.join(','),
            tags,
            replyToPostId,
            channelId,
            held: { message: content.text, media: content.media.join(',') },
            payloadArgs: getMakePostTransactionPayload(makePostMethod, content.text, replyToPostId ?? null, channelId ?? null, content.media, mediaType, tags).payload.args!,
            location,
            text: textareaText,
            attachments: postMediaAttachmentsRef.current[attachmentId] ?? [],
        });

        return sendFromComposer(pendingPost, () =>
            submitPost(postersAddress, CONTRACT_ADDRESS, makePostMethod, content.text, content.media, mediaType, tags, replyToPostId ?? null, channelId ?? null, getSigner(), rpcClientRef.current!));
    };

    // Puts a post or message that failed, or that you haven't signed yet, back in the composer at location, its files with
    // where they're stored, and no longer shows it. A message's composer is its conversation's, whose page this opens. Gives
    // whether it did: not when that composer isn't empty, or when one the node dropped is there after all.
    const editPendingHandler = async (pendingId: string, location: string) => {
        const pending = getPendingContent(pendingId);

        if (!pending || pending.checking || submitting) return false;

        const kind = pending.kind === 'message' ? 'message' : 'post';
        const attachmentId = `${kind}-${location}`;
        const textareaId = getComposerTextareaId(kind, location);

        const isComposerInUse = () => {
            const inUse = !!getComposerText(kind, location) || !!unsentTextsRef.current[textareaId] || !!postMediaAttachmentsRef.current[attachmentId]?.length;
            if (inUse) alert('There is something in the text box already. Send it or clear it first, so that it isn\'t lost.');
            return inUse;
        };

        if (isComposerInUse()) return false;

        let { attachments, unsentFiles } = pending;

        if (pending.failure?.status === 'dropped') {
            pending.checking = true;
            forceUpdate();

            const checked = await checkDropped(rpcClientRef.current!, pending).catch(() => undefined);

            pending.checking = false;
            forceUpdate();

            // Read by the scan meanwhile, or dismissed.
            if (getPendingContent(pendingId) !== pending) return false;

            if (checked === 'sent') {
                pending.failure = undefined;
                setSendFailures((failures) => withoutFailedSend(failures, pendingId));
                followContent(pending, { txHash: pending.txHash });
                return false;
            }

            if (!checked) {
                alert(`The node did not answer, so it isn't known whether this was ${kind === 'message' ? 'sent' : 'posted'} after all. Try again in a moment.`);
                return false;
            }

            if (isComposerInUse()) return false;

            ({ attachments, unsentFiles } = checked);
        }

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: attachments.length ? attachments : undefined };

        if (pending.kind === 'message') {
            unsentFilesRef.current[attachmentId] = [...unsentFiles, ...getUnsentFiles(attachmentId)];
            unsentQuotesRef.current[location] = pending.message.replyToMessageId;
        }

        // On the Messages page, the conversation goes back to its place, or away when there's nothing else in it.
        if (pending.kind === 'message' && window.location.pathname !== pending.path) {
            unsentTextsRef.current[textareaId] = pending.text;
            navigate(pending.path);
        } else {
            putBackComposerText(kind, location, pending.text);
        }

        removePendingContent(pending);

        return true;
    };

    const getPendingContent = (pendingId: string) => [...pendingPostsRef.current, ...pendingMessagesRef.current].find(({ id }) => id === pendingId);

    const dismissPendingHandler = (pendingId: string) => {
        const pending = getPendingContent(pendingId);
        if (pending) removePendingContent(pending);
    };

    const submitLikeHandler = async (location: string, postId: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot like!');
            return;
        }

        if (preV7.isId(postId)) {
            return;
        }

        const pendingLike = getPendingLike(getPendingActions(), postId);

        // Not signed in the Idena Web App, as far as the node knows: taken back, as there's nothing to undo.
        if (pendingLike?.status === 'signing') {
            pendingLike.following.abort();
            removePendingAction(pendingLike);
            return;
        }

        const unlike = isPostLikedByYou(postId);
        const method = unlike ? unlikeMethod : likeMethod;

        await sendOrShowCost({
            what: unlike ? 'unlike' : 'like',
            estimateCost: () => estimateSendCost(rpcClientRef.current!, { signer: getSigner(), from: postersAddress, contract: CONTRACT_ADDRESS, method, ...getLikeCall(method, postId) }),
            submit: () => sendAction({ kind: unlike ? 'unlike' : 'like', postId }, `/post/${postId}`, location, () =>
                submitLike(postersAddress, CONTRACT_ADDRESS, method, postId, getSigner(), rpcClientRef.current!)),
        });
    };

    // A like or tip shows its cost in a window first, whose button sends it, where the login shows costs.
    const sendOrShowCost = async (send: SendToConfirm) => {
        if (!showsCost) {
            await send.submit();
            return;
        }

        setSendToConfirm(send);
        setModalOpen('sendCost');
    };

    const submitDeletePostHandler = async (postId: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot delete!');
            return;
        }

        const post = postsRef.current[postId];

        if (!post || post.deleted || preV7.isId(postId) || post.poster !== postersAddress.toLowerCase() || submitting || getPendingDelete(postId)) {
            return;
        }

        await sendAction({ kind: 'delete', postId }, `/post/${postId}`, postId, () =>
            submitDeletePost(postersAddress, CONTRACT_ADDRESS, deletePostMethod, postId, getSigner(), rpcClientRef.current!));
    };

    // Not signed in the Idena Web App, as far as the node knows.
    const cancelPendingDeleteHandler = (postId: string) => {
        const pendingDelete = getPendingDelete(postId);

        if (pendingDelete?.status !== 'signing') return;

        pendingDelete.following.abort();
        removePendingAction(pendingDelete);
    };

    // onSend runs once the tip is sent, or refused, and not when you close the window with its cost.
    const submitSendTipHandler = async (location: string, tipToPostId: string, tipAmount: string, onSend: () => void) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot tip!');
            return;
        }

        const call = getSendTipCall(sendTipMethod, tipToPostId, tipAmount);

        if (!call) {
            return;
        }

        await sendOrShowCost({
            what: 'tip',
            estimateCost: () => estimateSendCost(rpcClientRef.current!, { signer: getSigner(), from: postersAddress, contract: CONTRACT_ADDRESS, method: sendTipMethod, ...call }),
            submit: async () => {
                await sendAction({ kind: 'tip', postId: tipToPostId, amount: Number(tipToBaseUnits(tipAmount)!.baseUnits) }, `/post/${tipToPostId}`, location, () =>
                    submitSendTip(postersAddress, CONTRACT_ADDRESS, sendTipMethod, tipToPostId, tipAmount, getSigner(), rpcClientRef.current!));
                onSend();
            },
        });
    };

    const submitMessageHandler = async (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return false;
        }

        const attachmentId = `message-${location}`;
        const textarea = getComposerTextarea('message', location);

        // Its media would be sent without its text.
        if (!textarea) {
            alert('The message wasn\'t sent: its text box is no longer on the page.');
            return false;
        }

        const textareaText = textarea.value;
        const [ media ] = postMediaAttachmentsRef.current[attachmentId] ?? [];

        if (!textareaText && !media) {
            alert('No text or media provided!');
            return false;
        }

        const mediaError = canStoreOnIpfs && media ? getRpcPostMediaError([media], storeMediaIpfs) : undefined;

        if (mediaError) {
            alert(mediaError);
            return false;
        }

        // Before anything is stored and paid for.
        const resolved = await resolveTagsOrAlert(textareaText);

        if (!resolved) {
            return false;
        }

        const unsentFiles = getUnsentFiles(attachmentId);
        const storeText = canStoreOnIpfs && !!storeTextIpfs;
        const storeMedia = canStoreOnIpfs && !!storeMediaIpfs;
        const storedCount = [storeText && resolved.text, storeMedia && media && !media.ipfsUrl && media.file]
            .filter((source) => source && !findUnsentFile(unsentFiles, source, kind !== 'public')?.ipfsUrl).length;
        const { store, finish } = createFileStore('message', attachmentId, storedCount);

        const body = await buildMessageBody({
            text: resolved.text,
            media,
            kind,
            replyToMessageId: getReplyToMessageId(replyToMessageId),
            storeText,
            storeMedia,
            store,
            unsentFiles,
        }).finally(finish);

        // Without either, why was alerted.
        const content = body && await buildMessageContentOrAlert(kind, recipients, body);

        if (!content) {
            putBackComposerText('message', location, textareaText);
            return false;
        }

        const pendingMessage = createPendingMessage({
            sender: postersAddress,
            senderDetails: getOwnDetails(),
            recipients,
            messageKind: kind,
            message: resolved.text,
            media,
            replyToMessageId: body.replyToMessageId,
            payloadArgs: getSendMessageTransactionPayload(getMessageMethod(kind), content).payload.args!,
            location,
            text: textareaText,
            unsentFiles,
        });

        return sendFromComposer(pendingMessage, () =>
            submitMessage(postersAddress, CONTRACT_ADDRESS, getMessageMethod(kind), content, getSigner(), rpcClientRef.current!));
    };

    const submitMessageLikeHandler = async (emoji: string, location: string, recipients: string[], kind: MessageKind, replyToMessageId: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot like!');
            return;
        }

        // A like is a reply to the message it likes.
        const likedMessageId = getReplyToMessageId(replyToMessageId);
        if (!likedMessageId) return;

        const body: MessageBody = { text: emoji, replyToMessageId: likedMessageId };

        await sendOrShowCost({
            what: 'like',
            estimateCost: () => estimateMessageCost(rpcClientRef.current!, { signer: getSigner(), from: postersAddress, contract: CONTRACT_ADDRESS, method: getMessageMethod(kind) }, () => buildMessageContent(kind, postersAddress, recipients, body, unlockKey, postersRef)),
            submit: async () => {
                const content = await buildMessageContentOrAlert(kind, recipients, body);
                if (!content) return;

                const sent = { kind: 'like' as const, postId: messagePrefix + likedMessageId, payloadArgs: getSendMessageTransactionPayload(getMessageMethod(kind), content).payload.args };

                await sendAction(sent, `/conversation/${getConversationKey(kind, [postersAddress, ...recipients])}`, location, () =>
                    submitMessage(postersAddress, CONTRACT_ADDRESS, getMessageMethod(kind), content, getSigner(), rpcClientRef.current!));
            },
        });
    };

    const getMessageMethod = (kind: MessageKind) => kind === 'public' ? sendPublicMessageMethod : sendMessageMethod;

    // pre-v7: a message sent to contract v6 can't be quoted by id: a reply to it goes without the quote.
    const getReplyToMessageId = (replyToMessageId?: string) => replyToMessageId && !preV7.isId(replyToMessageId) ? replyToMessageId : undefined;

    const buildMessageContentOrAlert = async (kind: MessageKind, recipients: string[], body: MessageBody) => {
        try {
            return await buildMessageContent(kind, postersAddress, recipients, body, unlockKey, postersRef);
        } catch (error) {
            console.error(error);
            alert(`The message wasn't sent: ${error instanceof Error ? error.message : 'it could not be encrypted.'}`);
        }
    };

    const handleOpenLikesModal = (e: MouseEventLocal, likes: WithPendingStatus<Post | Message>[]) => {
        e.stopPropagation();
        modalLikePostsRef.current = [ ...likes ];
        setModalOpen('likes');
    };

    const handleOpenTipsModal = (e: MouseEventLocal, tips: WithPendingStatus<Tip>[]) => {
        e.stopPropagation();
        modalTipsRef.current = [ ...tips ];
        setModalOpen('tips');
    };

    const handleOpenAddMediaModal = (e: MouseEventLocal, location: string, source: string) => {
        e.stopPropagation();

        if (source === 'post') {
            const replyToPost = location !== 'main' && postsRef.current[location];

            const isBreakingChangeDisabled = replyToPost && preV7.isId(replyToPost.postId);

            if (isBreakingChangeDisabled) {
                return;
            }
        }

        if (source === 'message') {
            if (messagingDisabled) {
                return;
            }
        }

        if (inputPostDisabled || submitting) {
            return;
        }

        modalAddMediaRef.current = `${source}-${location}`;
        setModalOpen('addMedia');
    };

    const handleOpenRpcMakePostModal = (e: MouseEventLocal, location: string, replyToPostId?: string, channelId?: string, onSend?: (sent: Promise<boolean>) => void) => {
        e.stopPropagation();

        if (!nodeAvailable) {
            alert('Node unavailable, cannot post!');
            return;
        }

        const isBreakingChangeDisabled = !!replyToPostId && preV7.isId(replyToPostId);

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        modalRpcMakePostRef.current = { location, replyToPostId, channelId, onSend };
        setModalOpen('rpcMakePost');
    };

    const handleOpenRpcSendMessageModal = (location: string, recipients: string[], kind: MessageKind, replyToMessageId?: string, onSend?: (sent: Promise<boolean>) => void) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return;
        }

        if (messagingDisabled) {
            return;
        }

        modalRpcSendMessageRef.current = { location, recipients, kind, replyToMessageId, onSend };
        setModalOpen('rpcSendMessage');
    };

    // items are all of a post's media; the modal pages through its pictures, starting at items[index].
    const handleExpandImageModal = (e: MouseEventLocal, items: MediaItem[], index: number) => {
        e.stopPropagation();
        modalExpandImageRef.current = { items, index };
        setModalOpen('expandImage');
    };

    const handleOpenLongVideoHostingModal = (e: MouseEventLocal, modal: 'longVideoStore' | 'longVideoKeepCopy', video: LongVideoHosting) => {
        e.stopPropagation();
        setLongVideoHosting(video);
        setModalOpen(modal);
    };

    const handleSubmitPubkeyModal = (e: MouseEventLocal, address: string) => {
        e.stopPropagation();
        modalSubmitPubkeyRef.current = { address };
        setModalOpen('submitPubkey');
    };

    const handleOpenEditProfileModal = (e: MouseEventLocal) => {
        e.stopPropagation();
        setModalOpen('editProfile');
    };

    const handleOpenModerationSheet = (e: MouseEventLocal | undefined, request: ModerationRequest) => {
        e?.stopPropagation();
        modalModerationRef.current = request;
        setModalOpen('moderation');
    };

    const sendModerationCallHandler = (prepared: PreparedModerationCall) => {
        return sendModerationCall(rpcClientRef.current!, postersAddress, prepared, getSigner());
    };

    const moderationChangedHandler = () => {
        forceUpdate();
    };

    const revealPostHandler = async (postId: string) => {
        if (!canRevealHidden) {
            return;
        }

        revealedPostIdsRef.current = new Set(revealedPostIdsRef.current).add(postId);
        forceUpdate();

        const scannedPost = postsRef.current[postId];
        if (!scannedPost || scannedPost.deleted) return;

        try {
            // Hidden when scanned: its content comes from its payload, and isn't cached.
            const post = scannedPost.payloadPending ? withPostContent(scannedPost, await fetchPostPayload(scannedPost)) : scannedPost;
            if (!post) return;
            if (post !== scannedPost) postsRef.current[postId] = post;

            const [text, media] = await Promise.all([
                post.message && !post.messageResolved ? getMessage(post.postId, post.message, rpcClientRef.current!) : undefined,
                post.media && !post.mediaResolved ? getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!) : undefined,
            ]);
            if (!text && !media) {
                forceUpdate();
                return;
            }

            postsRef.current[postId] = {
                ...postsRef.current[postId],
                ...(text && { message: text.message, messageResolved: true }),
                ...(media && { mediaItems: media.mediaItems, mediaResolved: true }),
            };
            forceUpdate();
        } catch (error) {
            console.error(error);
        }
    };

    const concealPostHandler = (postId: string) => {
        const revealed = new Set(revealedPostIdsRef.current);
        revealed.delete(postId);
        revealedPostIdsRef.current = revealed;
        forceUpdate();
    };

    const reportsSeenHandler = () => {
        forceUpdate();
    };

    const getProfileActivityPostIds = (address: string) => {
        const profileActivity = profileActivityRef.current[address] ?? defaultProfileActivity;
        return [...profileActivity.posts, ...profileActivity.replies, ...profileActivity.comments];
    };

    const sendProfileCallHandler = (prepared: PreparedProfileCall) => {
        return sendProfileCall(rpcClientRef.current!, postersAddress, prepared, getSigner());
    };

    const profileUpdatedHandler = async () => {
        const address = postersAddress.toLowerCase();
        const poster = postersRef.current[address];

        if (poster) {
            postersRef.current = { ...postersRef.current, [address]: { ...poster, fetchedAt: 0 } };
        }

        await getPosterPromise(address, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current!, indexerApiUrlRef);
        forceUpdate();
    };

    const retryPostMediaHandler = async (postId: string) => {
        const post = postsRef.current[postId];

        if (!post || !rpcClientRef.current) {
            return false;
        }

        await resolveNewMediaForPosts([getPostMedia(postId, post.media, post.mediaType, rpcClientRef.current)], postsRef);
        forceUpdate();

        return !hasRetryablePostMediaError(postsRef.current[postId]);
    };

    const retryMessageMediaHandler = async (messageId: string) => {
        const message = messagesRef.current[messageId];

        if (!message || !rpcClientRef.current) {
            return false;
        }

        await resolveNewMediaForMessages([getMedia(messageId, message.media, message.mediaType, rpcClientRef.current, message.mediaPassword)], postersAddress, unlockKey, messagesRef);
        forceUpdate();

        return !hasRetryableMediaError(messagesRef.current[messageId]);
    };

    // Looks a poster up again, for a profile picture that failed to load (or the robohash shown in its place).
    const retryProfilePicHandler = async (address: string) => {
        if (!rpcClientRef.current) {
            return false;
        }

        await getPosterPromise(address, postersRef, findPostsWithRef.current === 'indexer-api', rpcClientRef.current, indexerApiUrlRef, true);
        forceUpdate();

        const poster = postersRef.current[address];
        return !!poster && !isProfilePicUnavailable(poster);
    };

    // A post holds up to MAX_POST_MEDIA_ITEMS media, or one long video; a message holds one.
    const getFreeMediaSlots = (attachmentId: string) => {
        const attachments = postMediaAttachmentsRef.current[attachmentId] ?? [];

        return (attachmentId.startsWith('post-') ? getMaxPostMedia(attachments) : 1) - attachments.length;
    };

    const addMediaHandler = async (attachmentId: string, files: File[], ipfsUrl?: string) => {
        const alreadyAttached = postMediaAttachmentsRef.current[attachmentId] ?? [];

        if (hasLongVideo(alreadyAttached)) {
            alert('A long video has to be the only media in its post.');
            return;
        }

        const freeSlots = Math.max(getFreeMediaSlots(attachmentId), 0);

        if (files.length > freeSlots) {
            alert(`A post holds up to ${MAX_POST_MEDIA_ITEMS} media${freeSlots ? `, so only the first ${freeSlots} selected will be added` : ''}.`);
        }

        let longVideoFile: File | undefined;
        let longVideoRefused = false;

        for (const file of files.slice(0, freeSlots)) {
            if (await isLongVideoPick(attachmentId, file, ipfsUrl)) {
                if (alreadyAttached.length || files.length > 1) {
                    longVideoRefused = true;
                } else {
                    longVideoFile = file;
                }

                continue;
            }

            await setPostMediaAttachmentHandler(attachmentId, file, ipfsUrl);
        }

        forceUpdate();

        if (longVideoRefused) {
            alert('A long video has to be the only media in its post, so it was not added.');
        }

        if (longVideoFile) {
            setLongVideoPick({ attachmentId, file: longVideoFile });
            setModalOpen('longVideo');
        }
    };

    const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
    };

    const isConversationPage = pathname.startsWith('/conversation/');

    const moderatorAddress = postersAddress.toLowerCase();
    // Logging in with a key or node proves you own the address (docs/moderation.md, "Verifying that you own your
    // address"). Logging in with an address doesn't: moderator actions still work, as you sign them, but not Show.
    const moderatorRole = sessionVerified ? getModeratorRole(moderatorAddress, postersRef.current[moderatorAddress]?.stake) : undefined;
    const canRevealHidden = !!moderatorRole && loginMethod !== 'address';
    const getSendingLocation = (kind: SendingKind) => sendingFrom?.kind === kind ? sendingFrom.location : '';
    const messagingDisabled = !nodeAvailable || !sessionVerified || !canUseMessages;

    useEffect(() => {
        moderatorRoleRef.current = moderatorRole;
    }, [moderatorRole]);

    const newReportGroups = moderatorRole ? countNewReportGroups(moderatorAddress, postsRef.current) : 0;
    const showModeration = !!moderatorRole || (!!moderationConfig && getVouchesGiven(moderatorAddress).length > 0);

    const appContextValue: AppContextValue = {
        nodeUrl,
        nodeKey,
        nodeAccess,
        postersAddress,
        findPostsWith,
        findPostsWithRef,
        handleInputFindPostsWithToggle,
        indexerApiUrl,
        indexerApiUrlRef,
        setIndexerApiUrl,
        indexerApiUrlInvalid,
        applyIndexerApiUrl,
        messagingDisabled,
        rpcClientRef,
        noMorePastBlocks,

        loginMethod,
        sessionVerified,
        canUseMessages,
        webAppUrl,
        loginNotice: initLoginNotice,
        logoutHandler,
        openLogin,

        latestPosts,
        latestActivity,
        activityFeed,
        postLatestActivityRef,
        postsRef,
        postersRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        tipsRef,
        postMediaAttachmentsRef,
        unsentTextsRef,
        unsentQuotesRef,
        profileActivityRef,
        notificationsRef,
        unreadNotificationsThisVisitRef,
        markAllNotificationsRead,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,

        latestConversationActivity: getConversationActivity(),
        conversationsRef,
        messagesRef,
        messageReadStatusRef,
        unreadMessagesThisVisitRef,
        markAllMessagesRead,

        inputPostDisabled,
        submitting,
        submittingPost: getSendingLocation('post'),
        storingFiles,
        getComposerWarning,
        submittingLike: getSendingLocation('like'),
        submittingTip: getSendingLocation('tip'),
        submittingMessage: getSendingLocation('message'),
        submitPostHandler,
        submitLikeHandler,
        submitSendTipHandler,
        submitDeletePostHandler,
        getPendingDelete,
        cancelPendingDeleteHandler,
        submitMessageHandler,
        submitMessageLikeHandler,
        getPostLikes,
        isPostLikedByYou,
        getPendingLikeStatus,
        getPostTips,
        getPendingPosts,
        getPendingPost,
        getPostListKey,
        getPendingMessages,
        getPendingMessageLikes,
        editPendingHandler,
        dismissPendingHandler,
        retryPostMediaHandler,
        requestPostContent,
        requestPoster,
        retryMessageMediaHandler,
        retryProfilePicHandler,

        handleOpenLikesModal,
        handleOpenTipsModal,
        handleOpenAddMediaModal,
        showsCost,
        handleOpenRpcMakePostModal,
        handleOpenRpcSendMessageModal,
        handleExpandImageModal,
        handleOpenLongVideoHostingModal,
        handleSubmitPubkeyModal,
        lookUpPubkey,
        handleOpenEditProfileModal,

        moderatorRole,
        canRevealHidden,
        handleOpenModerationSheet,
        revealedPostIdsRef,
        revealPostHandler,
        concealPostHandler,
        getProfileActivityPostIds,
        reportsSeenHandler,
    };

    return (
        <div className={`flex ${isConversationPage ? 'min-h-dvh' : 'min-h-screen'} w-full justify-center`}>
            <header className="hidden flex-none sm:block">
                <div className="sticky top-0 flex h-dvh w-[88px] flex-col overflow-y-auto pointer-coarse:overscroll-contain no-scrollbar px-2 xl:w-[275px] xl:px-3">
                    <Link to="/" aria-label="Idena Social" title="Idena Social" onClick={scrollToTop} className="mt-0.5 flex flex-col items-center xl:items-start">
                        <span className="flex h-16 items-center gap-3 px-2.5 short:h-12 xl:pr-5">
                            <span className="size-11 short:size-9 flex-none overflow-hidden rounded-full"><img className="size-full" src={IdenaLogo} alt="" /></span>
                            <span className="hidden flex-col xl:flex">
                                <span className="text-[26px]/8 font-extrabold">Idena Social</span>
                                <span className="text-[13px]/4 text-ink-muted">v{__APP_VERSION__}</span>
                            </span>
                        </span>
                        <span className="-mt-2 text-[13px]/4 text-ink-muted short:-mt-1 xl:hidden">v{__APP_VERSION__}</span>
                    </Link>
                    <MenuComponent loggedIn={loginMethod !== 'none'} postersAddress={postersAddress} postersName={postersRef.current[postersAddress.toLowerCase()]?.name} unreadNotifications={unreadNotifications} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="sidebar" />
                    <section className="mt-14 hidden flex-none xl:block" aria-label="Blockchain">
                        <ScanBlocksComponent
                            currentBlockCaptured={currentBlockCaptured}
                            scanningPastBlocks={scanningPastBlocks}
                            setScanningPastBlocks={setScanningPastBlocks}
                            noMorePastBlocks={noMorePastBlocks}
                            pastBlockCaptured={pastBlockCaptured}
                            nodeAvailable={nodeAvailable}
                            variant="card"
                        />
                    </section>
                    <div className="mt-auto">
                        {sessionVerified && <AccountComponent address={postersAddress} poster={postersRef.current[postersAddress.toLowerCase()]} loginMethod={loginMethod} onLogout={logoutHandler} variant="sidebar" />}
                        <footer className="flex justify-center py-3 text-center text-[13px]/4 border-t border-line text-ink-muted xl:justify-start xl:px-4 xl:text-left">
                            <a className="flex flex-col items-center gap-1 hover:underline xl:flex-row xl:gap-1.5" href={termsOfServiceUrl} target="_blank" rel="noopener noreferrer">
                                <DocumentIcon className="size-4 flex-none" />
                                Terms of Service
                            </a>
                        </footer>
                    </div>
                </div>
            </header>
            <main className={`${isConversationPage ? 'flex min-h-dvh flex-col' : 'min-h-screen'} w-full min-w-0 max-w-[600px] border-line pb-[calc(53px+env(safe-area-inset-bottom))] [--sticky-top:85px] sm:border-x sm:pb-0 lg:[--sticky-top:0px]`}>
                <div className="sticky top-0 z-20 h-(--sticky-top) bg-canvas/90 backdrop-blur-md lg:hidden">
                    <div className="flex gap-3 border-b border-line px-4 py-3">
                        <a className="flex-none" href={currentAd?.url ?? defaultAd.url} target="_blank" rel="noopener noreferrer">
                            <img className="size-10 rounded-lg bg-surface object-cover" src={currentAd?.thumb ?? defaultAd.thumb} alt={currentAd?.title ?? defaultAd.title} />
                        </a>
                        <div className="min-w-0 flex-1 text-[15px]/5">
                            <div className="flex items-baseline gap-2">
                                <p className="min-w-0 flex-1 truncate font-bold">{currentAd?.title ?? defaultAd.title}</p>
                                <p className="flex-none text-[13px] text-ink-muted">Ad</p>
                            </div>
                            <p className="truncate">{currentAd?.desc ?? defaultAd.desc}</p>
                            <a className="block w-fit max-w-full truncate text-link hover:underline" href={currentAd?.url ?? defaultAd.url} target="_blank" rel="noopener noreferrer">{currentAd?.url ?? defaultAd.url}</a>
                        </div>
                    </div>
                </div>
                <div className="flex h-[53px] items-center border-b border-line px-4 sm:hidden">
                    <Link to="/" onClick={scrollToTop} className="flex items-center gap-3">
                        <span className="size-8 flex-none overflow-hidden rounded-full"><img className="size-full" src={IdenaLogo} alt="" /></span>
                        <span className="flex items-baseline gap-1.5">
                            <span className="text-[19px] font-extrabold">Idena Social</span>
                            {/* Under 360px wide it would crowd Terms of Service. */}
                            <span className="hidden text-[13px] text-ink-muted min-[360px]:inline">v{__APP_VERSION__}</span>
                        </span>
                    </Link>
                    <a className="ml-auto flex items-center gap-1.5 text-[13px]/4 text-ink-muted hover:underline" href={termsOfServiceUrl} target="_blank" rel="noopener noreferrer">
                        <DocumentIcon className="size-4 flex-none" />
                        Terms of Service
                    </a>
                </div>
                <div className="xl:hidden">
                    <ScanBlocksComponent
                        currentBlockCaptured={currentBlockCaptured}
                        scanningPastBlocks={scanningPastBlocks}
                        setScanningPastBlocks={setScanningPastBlocks}
                        noMorePastBlocks={noMorePastBlocks}
                        pastBlockCaptured={pastBlockCaptured}
                        nodeAvailable={nodeAvailable}
                        variant="compact"
                    />
                </div>
                <AppContext value={appContextValue}>
                    <Outlet />
                </AppContext>
                {!['/settings', '/login'].includes(pathname) && <div>
                    <ScanBlocksComponent
                        currentBlockCaptured={currentBlockCaptured}
                        scanningPastBlocks={scanningPastBlocks}
                        setScanningPastBlocks={setScanningPastBlocks}
                        noMorePastBlocks={noMorePastBlocks}
                        pastBlockCaptured={pastBlockCaptured}
                        nodeAvailable={nodeAvailable}
                        variant="row"
                    />
                </div>}
            </main>
            <aside className="hidden w-[290px] flex-none -translate-x-5 lg:ml-6 lg:block xl:ml-8 xl:w-[350px]">
                <div className="sticky top-0 flex h-screen flex-col gap-3 pt-[22px] pb-3">
                    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto scrollbar-thin">
                        <section className="flex-none overflow-hidden" aria-label="Sponsored">
                            <a className="mx-4 block" href={currentAd?.url ?? defaultAd.url} target="_blank" rel="noopener noreferrer">
                                <img className="aspect-square w-full rounded-2xl border border-line bg-surface object-cover" src={currentAd?.media ?? defaultAd.media} alt={currentAd?.title ?? defaultAd.title} />
                            </a>
                            <div className="px-4 pt-3 text-[15px]/5">
                                <p className="font-bold">{currentAd?.title ?? defaultAd.title}</p>
                                <p>{currentAd?.desc ?? defaultAd.desc}</p>
                                <a className="block w-fit max-w-full truncate text-link hover:underline" href={currentAd?.url ?? defaultAd.url} target="_blank" rel="noopener noreferrer">{currentAd?.url ?? defaultAd.url}</a>
                            </div>
                            <div className="grid grid-cols-2 gap-4 px-4 pt-3 pb-4 text-[13px]/5">
                                <div className="min-w-0">
                                    <p className="text-ink-muted">Sponsored by</p>
                                    <a className="flex items-center gap-1.5 hover:underline" href={`https://scan.idena.io/address/${currentAd?.author}`} target="_blank" rel="noopener noreferrer">
                                        <img className="size-5 flex-none rounded-full bg-surface" src={`https://robohash.org/${currentAd?.author}?set=set1`} alt="" />
                                        <span className="truncate font-bold">{getDisplayAddress(currentAd?.author || '')}</span>
                                    </a>
                                </div>
                                <div className="min-w-0">
                                    <p className="text-ink-muted">Burnt, in 24 hr</p>
                                    <p className="truncate font-bold">{currentAd?.burnAmount} iDNA</p>
                                </div>
                            </div>
                        </section>
                    </div>
                    <div className="mt-auto flex flex-none items-center px-4 pb-3">
                        <ScrollToTopButtonComponent variant="fab" />
                    </div>
                </div>
            </aside>
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden">
                <MenuComponent loggedIn={loginMethod !== 'none'} postersAddress={postersAddress} postersName={postersRef.current[postersAddress.toLowerCase()]?.name} unreadNotifications={unreadNotifications} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="bottom" />
            </div>
            <ScrollToTopButtonComponent variant="fab" className="fixed right-4 bottom-[calc(69px+env(safe-area-inset-bottom))] z-30 sm:bottom-6 lg:hidden" />
            <SendFailuresComponent failures={sendFailures} onDismiss={(id) => setSendFailures((failures) => failures.filter((failure) => failure.id !== id))} />
            <div onClick={(e) => e.stopPropagation()}>
                <Modal
                    isOpen={!!modalOpen} 
                    onRequestClose={closeModal}
                    overlayClassName={modalOpen === 'expandImage' ? modalExpandImageClassNames.overlay : modalClassNames.overlay}
                    className={modalOpen === 'expandImage' ? modalExpandImageClassNames.content : modalClassNames.content}
                >
                    <button type="button" aria-label="Close" title="Close" className={`z-10 flex size-9 cursor-pointer items-center justify-center rounded-full ${modalOpen === 'expandImage' ? modalExpandImageClassNames.closeButton : modalClassNames.closeButton}`} onClick={closeModal}>
                        <CloseIcon className="size-5" />
                    </button>
                    {modalOpen === 'likes' && <ModalLikesTipsComponent heading={'Likes'} modalItemsRef={modalLikePostsRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'tips' && <ModalLikesTipsComponent heading={'Tips'} modalItemsRef={modalTipsRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'addMedia' && <ModalAddMediaComponent modalAddMediaRef={modalAddMediaRef} freeSlots={getFreeMediaSlots(modalAddMediaRef.current)} addMediaHandler={addMediaHandler} rpcClient={rpcClientRef.current!} postersAddress={postersAddress} loginMethod={loginMethod} closeModal={() => setModalOpen((open) => open === 'addMedia' ? '' : open)} />}
                    {modalOpen === 'longVideo' && longVideoPick && <ModalLongVideoComponent key={longVideoPick.attachmentId + longVideoPick.file.name} attachmentId={longVideoPick.attachmentId} file={longVideoPick.file} rpcClient={rpcClientRef.current!} postersAddress={postersAddress} canKeepOnNode={loginMethod === 'rpc'} onPrepared={longVideoPreparedHandler} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'longVideoStore' && longVideoHosting && <ModalLongVideoStoreComponent
                        video={longVideoHosting}
                        rpcClientRef={rpcClientRef}
                        postersAddress={postersAddress}
                        loginMethod={loginMethod}
                        sessionVerified={sessionVerified}
                        getTxSigner={getSigner}
                        openLogin={() => {
                            setModalOpen('');
                            openLogin();
                        }}
                        closeModal={() => setModalOpen('')}
                    />}
                    {modalOpen === 'longVideoKeepCopy' && longVideoHosting && <ModalLongVideoKeepCopyComponent video={longVideoHosting} rpcClientRef={rpcClientRef} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcMakePost' && <ModalRpcMakePostComponent modalRpcMakePostRef={modalRpcMakePostRef} canStoreOnIpfs={canStoreOnIpfs} hasTextToStore={!!getComposerText('post', modalRpcMakePostRef.current.location)} hasMediaToStore={getInlineMediaBytes(postMediaAttachmentsRef.current[`post-${modalRpcMakePostRef.current.location}`]) > 0} estimatePostCostHandler={estimatePostCostHandler} submitPostHandler={submitPostHandler} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcSendMessage' && <ModalRpcSendMessageComponent modalRpcSendMessageRef={modalRpcSendMessageRef} canStoreOnIpfs={canStoreOnIpfs} hasTextToStore={!!getComposerText('message', modalRpcSendMessageRef.current.location)} hasMediaToStore={getInlineMediaBytes(postMediaAttachmentsRef.current[`message-${modalRpcSendMessageRef.current.location}`]) > 0} estimateMessageCostHandler={estimateMessageCostHandler} submitMessageHandler={submitMessageHandler} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'sendCost' && sendToConfirm && <ModalSendCostComponent send={sendToConfirm} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'expandImage' && <ModalExpandImageComponent modalExpandImageRef={modalExpandImageRef} />}
                    {modalOpen === 'submitPubkey' && <ModalSubmitPubkeyComponent modalSubmitPubkeyRef={modalSubmitPubkeyRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'moderation' && <ModalModerationComponent
                        request={modalModerationRef.current}
                        rpcClient={rpcClientRef.current!}
                        postersAddress={postersAddress}
                        useIndexer={findPostsWithRef.current === 'indexer-api'}
                        indexerApiUrlRef={indexerApiUrlRef}
                        postersRef={postersRef}
                        postsRef={postsRef}
                        profileActivityPostIds={getProfileActivityPostIds}
                        moderatorRole={moderatorRole}
                        signsInWebApp={loginMethod === 'address'}
                        sendModerationCallHandler={sendModerationCallHandler}
                        moderationChangedHandler={moderationChangedHandler}
                        closeModal={closeModal}
                        lockModal={(locked) => {
                            modalLockedRef.current = locked;
                        }}
                    />}
                    {modalOpen === 'editProfile' && <ModalEditProfileComponent rpcClient={rpcClientRef.current!} postersAddress={postersAddress} loginMethod={loginMethod} canStoreOnIpfs={canStoreOnIpfs} getTxSigner={getSigner} sendProfileCallHandler={sendProfileCallHandler} profileUpdatedHandler={profileUpdatedHandler} />}
                </Modal>
            </div>
        </div>
    );
};

export default App;
