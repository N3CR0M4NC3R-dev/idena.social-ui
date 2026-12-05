import { useEffect, useReducer, useRef, useState } from 'react';
import Modal from 'react-modal';
import { IdenaApprovedAds, type ApprovedAd } from 'idena-approved-ads';
import { sha3_256 } from 'js-sha3';
import { type Post, type Poster, type Tip, breakingChanges, getNewPost, saveReplyPostId, deOrphanReplyPosts, submitPost, processTip, submitSendTip, prepareMediaAttachment, storeFileToIpfs, getPastTxsWithIdenaIndexerApi, getRpcClient, type RpcClient, copyPostTx, getNewPostLatestActivity, getblockTxsWithIdenaIndexerApi, getBlockAtWithIdenaIndexerApi, getLastBlockWithIdenaIndexerApi, submitMessage, processMessage, resolveNewTextForPosts, resolveNewMediaForPosts, copyMessageTx, type Message, getPubkeyWithIdenaIndexerApi, getPubkeyWithRpc, encryptRecipientsMessage, type PostTips, getTxEventsWithIdenaIndexerApi, getMedia, getMessage, getPosterPromise, resolveNewTextForMessages, resolveNewMediaForMessages, getTxWithIdenaIndexerApi, hasRetryableMediaError, hasRetryablePostMediaError, IndexerRateLimitedError, getErrorLoadingMediaFile, getPostMedia, type MessagePromise, type MediaPromise, type MediaItem, type PostMediaPromise, postNeedsContent, isPostTextOnIpfs, isPostMediaOnIpfs } from './logic/asyncUtils';
import { decryptAESGCM, encryptAESGCM, extractPubkeyAddressFromPrivateKey, filterIndexerApiBalanceUpdates, filterTransactionsByCutoffTimestamp, getDisplayAddress, getNextContract, getPostActivities, getPostActivityKey, getInlineMediaBytes, getTextAndMediaForPost, getTimestampFromIndexerApi, isObjectEmpty, str2bytes } from './logic/utils';
import IdenaAdPng from './assets/idena_ad.png';
import IdenaAdThumbPng from './assets/idena_ad_thumb.png';
import IdenaLogo from './assets/idena_logo.png';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { defaultProfileActivity, discussPrefix, messagePrefix, termsOfServiceUrl, zeroAddress, type ModerationRequest, type BrowserStateHistorySettings, type Conversation, type EventTransaction, type MouseEventLocal, type PostFinderTransaction, type PostActivityItem, type PostMediaAttachment, type ProfileActivity, type TransactionCached } from './App.exports';
import { AppContext, type AppContextValue } from './AppContext';
import ModalLikesTipsComponent from './components/ModalLikesTipsComponent';
import ModalSendTipComponent from './components/ModalSendTipComponent';
import ModalAddMediaComponent from './components/ModalAddMediaComponent';
import ModalRpcMakePostComponent from './components/ModalRpcMakePostComponent';
import ModalExpandImageComponent from './components/ModalExpandImageComponent';
import MenuComponent from './components/MenuComponent';
import ModalRpcSendMessageComponent from './components/ModalRpcSendMessageComponent';
import ScanBlocksComponent from './components/ScanBlocksComponent';
import ModalSubmitPubkeyComponent from './components/ModalSubmitPubkeyComponent';
import ModalEditProfileComponent from './components/ModalEditProfileComponent';
import { sendProfileCall, type PreparedProfileCall } from './logic/profileEdit';
import ScrollToTopButtonComponent from './components/ScrollToTopButtonComponent';
import { CloseIcon, DocumentIcon } from './components/icons';
import { getMediaKind, getMediaNoun, MAX_POST_MEDIA_ITEMS } from './logic/media';
import { estimatePostCost } from './logic/postCost';
import { loadPostsCache } from './logic/postsStore';
import { loadTipsCache } from './logic/tipsStore';
import { loadMessagesCache } from './logic/messagesStore';
import { loadPostersCache } from './logic/postersStore';
import { cacheIgnore, isIgnored, loadIgnoresCache, MESSAGE_BEFORE_V12, type IgnoreItem } from './logic/ignoreStore';
import { cachePostActivity, loadPostActivityCache } from './logic/postActivityStore';
import { cacheMessageReadStatus, loadMessageReadStatusCache } from './logic/messageReadStatusStore';
import { addBlocksCapturedRange, clearBlocksCapturedRange, getBlocksCapturedRange, getBlocksCapturedRangeOverlapping } from './logic/blocksCapturedStore';
import { getModeratorRole, getPostHiddenStatus, getVouchesGiven, moderationConfig, type ModeratorRole } from './logic/moderation';
import { sendModerationCall, type PreparedModerationCall } from './logic/moderationActions';
import ModalModerationComponent from './components/ModalModerationComponent';
import ModalVerifyModeratorComponent from './components/ModalVerifyModeratorComponent';
import { checkWitnesses, forgetOtherVerification, readWitnessVerification } from './logic/moderatorVerification';
import { applyScannedTransaction, isModerationContractCall, loadModeration, pruneConfirmedTransactions, refreshModerationEpoch, setOwnReporter, syncModeration, syncModerationFromNode, syncModerationReports } from './logic/moderationSync';
import { countNewReportGroups, notePostTxHash } from './logic/moderationReports';
import { mergeLatestActivity } from './logic/latestActivity';

const defaultNodeUrl = 'https://restricted.idena.io';
const defaultNodeApiKey = 'idena-restricted-node-key';
const initIndexerApiUrl = 'https://api.idena.io';
const defaultWebAppUrl = 'https://app.idena.io';
const contractAddressCurrent = '0x840e092e31e9656fF15E541505039ed77585338E'; // idena.social-ui v12
const contractAddress5 = '0x18b0a55eb99AcA113f50eEBbdeAf6f96E789277f'; // idena.social-ui v11
const contractAddress4 = '0xa1c5c1A8c6a1Af596078A5c9653F24c216fE1cb2'; // idena.social-ui v10
const contractAddress3 = '0xc0324f3Cf8158D6E27dc0A07c221636056174718'; // idena.social-ui v9
const contractAddress2 = '0xC5B35B4Dc4359Cc050D502564E789A374f634fA9'; // idena.social-ui v5
const contractAddress1 = '0x8d318630eB62A032d2f8073d74f05cbF7c6C87Ae'; // idena.social-ui v1
const firstBlock = 10135627;
const makePostMethod = 'makePost';
const sendTipMethod = 'sendTip';
const sendMessageMethod = 'sendMessage';
const allMethods = [makePostMethod, sendTipMethod, sendMessageMethod];
const thisChannelId = '';
const callbackUrl = `${window.location.origin}/confirm-tx.html`;
const defaultAd = {
    title: 'IDENA: Proof-of-Person blockchain',
    desc: 'Coordination of individuals',
    url: 'https://idena.io',
    thumb: IdenaAdThumbPng,
    media: IdenaAdPng,
};

const POLLING_INTERVAL = 10000;
const SCANNING_INTERVAL = 10;
const SCANNING_INTERVAL_MESSAGES = 1000;
const ADS_INTERVAL = 10000;
const SCAN_PAST_POSTS_TTL = 1 * 60;
const INDEXER_API_ITEMS_LIMIT = 20;
const SUBMITTING_POST_INTERVAL = 2000;
const MODERATION_STARTUP_WAIT_MS = 5000;
// After switching to RPC (or starting with it), moderation is still polled until a sync succeeds this long after: by
// then the indexer has listed the transactions mined before the block scanner started reading their receipts.
const MODERATION_RPC_HANDOVER_MS = 2 * 60 * 1000;
const MAX_POST_MEDIA_BYTES = 900_000;
const MAX_POST_MEDIA_BYTES_WEBAPP = 1024 * 5;
const MAX_PICKED_MEDIA_BYTES = 10_000_000;

const toIndexerApiError = (error: unknown) => error instanceof IndexerRateLimitedError ? 'indexer api rate limited' : 'indexer api unavailable';

const getMediaTooLargeMessage = (file: File) =>
    `900 KB is the maximum size. This ${getMediaNoun(file.type)} is ${Math.ceil(file.size / 1000)} KB.`;

export const defaultSettings = {
    nodeUrl: defaultNodeUrl,
    nodeKey: defaultNodeApiKey,
    makePostsWith: 'idena-app',
    webAppUrl: defaultWebAppUrl,
    postersAddress: zeroAddress,
    findPostsWith: 'indexer-api',
    indexerApiUrl: initIndexerApiUrl,
    saveEncryptedKey: false,
    encryptedPrivateKey: '',
    savePassword: false,
    password: '',
};

const initSettings = {
    nodeUrl: localStorage.getItem('nodeUrl') || defaultSettings.nodeUrl,
    nodeKey: localStorage.getItem('nodeKey') || defaultSettings.nodeKey,
    makePostsWith: localStorage.getItem('makePostsWith') || defaultSettings.makePostsWith,
    webAppUrl: localStorage.getItem('webAppUrl') || defaultSettings.webAppUrl,
    postersAddress: localStorage.getItem('postersAddress') || defaultSettings.postersAddress,
    findPostsWith: localStorage.getItem('findPostsWith') || defaultSettings.findPostsWith,
    indexerApiUrl: localStorage.getItem('indexerApiUrl') || defaultSettings.indexerApiUrl,
    saveEncryptedKey: localStorage.getItem('saveEncryptedKey') === 'true' || defaultSettings.saveEncryptedKey,
    encryptedPrivateKey: localStorage.getItem('encryptedPrivateKey') || defaultSettings.encryptedPrivateKey,
    savePassword: localStorage.getItem('savePassword') === 'true' || defaultSettings.savePassword,
    password: localStorage.getItem('password') || defaultSettings.password,
};

const DEBUG = false;

if (!DEBUG) {
    console.log = () => {};
    console.warn = () => {};
    console.error = () => {};
}

const modalClassNames = {
    overlay: 'fixed inset-0 z-50 bg-overlay',
    content: 'absolute inset-0 overflow-y-auto overscroll-contain scrollbar-thin bg-canvas outline-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-h-[90vh] sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl',
    closeButton: 'sticky top-2 mt-2 ml-2 -mb-11 hover:bg-ink/10',
};

const modalExpandImageClassNames = {
    overlay: modalClassNames.overlay,
    content: 'absolute top-1/2 left-1/2 max-h-[90vh] max-w-[90vw] -translate-x-1/2 -translate-y-1/2 outline-none',
    closeButton: 'absolute top-2 left-2 bg-black/40 text-white hover:bg-black/60',
};

Modal.setAppElement('#root');

function App() {

    const location = useLocation();
    const navigate = useNavigate();

    const { key: locationKey, pathname } = location;

    // settings validation
    const [postersAddressInvalid, setPostersAddressInvalid] = useState<boolean>(false);
    const postersAddressInvalidRef = useRef<boolean>(postersAddressInvalid);
    const [indexerApiUrlInvalid, setIdenaIndexerApiUrlInvalid] = useState<boolean>(false);
    const indexerApiUrlInvalidRef = useRef(indexerApiUrlInvalid);
    const [credentialsInvalid, setCredentialsInvalid] = useState<string>('Invalid key or password');
    const [messageSettingsInvalid, setMessageSettingsInvalid] = useState<boolean>(false);

    // settings
    const [nodeUrl, setNodeUrl] = useState<string>(initSettings.nodeUrl);
    const [nodeKey, setNodeKey] = useState<string>(initSettings.nodeKey);
    const [makePostsWith, setMakePostsWith] = useState<string>(initSettings.makePostsWith);
    const [webAppUrl, setWebAppUrl] = useState<string>(initSettings.webAppUrl);
    const [postersAddress, setPostersAddress] = useState<string>(initSettings.postersAddress);
    const postersAddressRef = useRef<string>(postersAddress);
    const [findPostsWith, setFindPostsWith] = useState<string>(initSettings.findPostsWith);
    const findPostsWithRef = useRef(findPostsWith);
    const [indexerApiUrl, setIndexerApiUrl] = useState<string>(initSettings.indexerApiUrl);
    const indexerApiUrlRef = useRef(indexerApiUrl);
    const [encryptedPrivateKey, setEncryptedPrivateKey] = useState<string>(initSettings.encryptedPrivateKey);
    const [password, setPassword] = useState<string>(initSettings.password);
    const encryptedPrivateKeyRef = useRef(initSettings.encryptedPrivateKey);
    const passwordRef = useRef(initSettings.password);
    const [saveEncryptedKey, setSaveEncryptedKey] = useState<boolean>(initSettings.saveEncryptedKey);
    const [savePassword, setSavePassword] = useState<boolean>(initSettings.savePassword);

    // node
    const [nodeAvailable, setNodeAvailable] = useState<boolean>(true);
    const nodeAvailableRef = useRef(nodeAvailable);
    const rpcClientRef = useRef(undefined as undefined | RpcClient);
    const [viewOnlyNode, setViewOnlyNode] = useState<boolean>(false);
    const encryptedPrivateKeyFromNodeRef = useRef('');
    const passwordFromNodeRef = useRef('');

    // ads
    const [ads, setAds] = useState<ApprovedAd[]>([]);
    const [currentAd, setCurrentAd] = useState<ApprovedAd | null>(null);
    const currentAdRef = useRef(currentAd);

    // blocks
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

    // posts, posters, tips, messages
    const [latestPosts, setLatestPosts] = useState<string[]>([]);
    const [latestActivity, setLatestActivity] = useState<string[]>([]);
    // Kept in step with the states above by the scanners, which build on them without waiting for a render.
    const latestPostsRef = useRef<string[]>([]);
    const latestActivityRef = useRef<string[]>([]);
    const postsRef = useRef({} as Record<string, Post>);
    const postersRef = useRef({} as Record<string, Poster>);
    const replyPostsTreeRef = useRef({} as Record<string, string>);
    const deOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const forwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const backwardOrphanedReplyPostsTreeRef = useRef({} as Record<string, string>);
    const continuationTokenRef = useRef(undefined as undefined | string);
    const pastContractAddressRef = useRef(contractAddressCurrent);
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [submittingPost, setSubmittingPost] = useState<string>('');
    const [submittingLike, setSubmittingLike] = useState<string>('');
    const [submittingTip, setSubmittingTip] = useState<string>('');
    const [submittingMessage, setSubmittingMessage] = useState<string>('');
    const [inputPostDisabled, setInputPostDisabled] = useState<boolean>(false);
    const browserStateHistoryRef = useRef<Record<string, BrowserStateHistorySettings>>({});
    const postMediaAttachmentsRef = useRef<Record<string, PostMediaAttachment[] | undefined>>({});
    const copyTxHandlerEnabledRef = useRef<boolean>(true);
    const tipsRef = useRef<Record<string, Tip>>({});
    const postTipsRef = useRef<Record<string, PostTips>>({});
    const [idenaWalletBalance, setIdenaWalletBalance] = useState<string>('0');
    const postLatestActivityRef = useRef({} as Record<string, number>);
    const latestMessagesForwardQueueRef = useRef([] as (EventTransaction | TransactionCached)[]);
    const latestMessagesBackwardQueueRef = useRef([] as (EventTransaction | TransactionCached)[]);
    const [latestConversationActivity, setLatestConversationActivity] = useState<string[]>([]);
    const conversationsRef = useRef<Record<string, Conversation>>({});
    const messagesRef = useRef<Record<string, Message>>({});
    const profileActivityRef = useRef<Record<string, ProfileActivity>>({});
    const postActivityRef = useRef<Map<string, PostActivityItem>>(new Map());
    const [unreadPostActivities, setUnreadPostActivities] = useState<number>(0);
    const unreadPostActivityThisVisitRef = useRef<Set<string>>(new Set());
    const messageReadStatusRef = useRef<Map<string, boolean>>(new Map());
    const [unreadMessages, setUnreadMessages] = useState<number>(0);
    const unreadMessagesThisVisitRef = useRef<Map<string, string>>(new Map());
    const prevPathnameRef = useRef(pathname);

    // indexeddb cache of posts, posters, tips, messages
    const [cacheLoaded, setCacheLoaded] = useState<boolean>(false);
    const cachedPostsRef = useRef<Record<string, Post>>({});
    const cachedTipsRef = useRef<Record<string, Tip>>({});
    const cachedIgnoresRef = useRef<Record<string, IgnoreItem>>({});
    const [messagesCacheLoaded, setMessagesCacheLoaded] = useState<boolean>(false);
    const cachedMessagesRef = useRef<Record<string, Message>>({});

    // modals
    const [modalOpen, setModalOpen] = useState<string>('');
    const modalLikePostsRef = useRef<(Post | Message)[]>([]);
    const modalTipsRef = useRef<Tip[]>([]);
    const modalSendTipRef = useRef<{ location: string, postId: string }>(undefined);
    const modalAddMediaRef = useRef<string>('');
    const modalRpcMakePostRef = useRef<{ location: string, replyToPostId?: string, channelId?: string }>({ location: '' });
    const modalRpcSendMessageRef = useRef<{ location: string, recipients: string[], replyToMessageId?: string }>({ location: '', recipients: [] });
    const modalExpandImageRef = useRef<{ items: MediaItem[], index: number }>({ items: [], index: 0 });
    const modalSubmitPubkeyRef = useRef<{ address: string }>({ address: '' });
    const modalModerationRef = useRef<ModerationRequest>({ kind: 'moderate', address: '' });
    const modalLockedRef = useRef(false);
    const closeModal = () => {
        if (!modalLockedRef.current) setModalOpen('');
    };
    const [nodeKeyAddress, setNodeKeyAddress] = useState('');
    const revealedPostIdsRef = useRef<Set<string>>(new Set());
    const witnessVerifiedRef = useRef(false);
    const moderatorRoleRef = useRef<ModeratorRole | undefined>(undefined);

    // miscellaneous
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

    const addPostActivity = async (newPostActivity: PostActivityItem, owner: string) => {
        const postActivityKey = getPostActivityKey(newPostActivity);

        if (postActivityRef.current.has(postActivityKey)) {
            return false;
        }

        postActivityRef.current.set(postActivityKey, newPostActivity);
        await cachePostActivity(newPostActivity, owner);
        return true;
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

            if (!syncingResult) {
                alert('Your node has an issue! Please check if you typed in the correct details.');
                return;
            }
            if (syncingResult.syncing) {
                alert('Your node is still syncing! Please try again after syncing has completed.');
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

            if (getCoinbaseAddrResult) {
                setViewOnlyNode(false);
            } else {
                setViewOnlyNode(true);
            }

            if (getCoinbaseAddrResult && makePostsWith === 'rpc') {
                setPostersAddress(getCoinbaseAddrResult);

                const uuid = crypto.randomUUID();
                const { result: exportKeyResult } = await rpcClientRef.current!('dna_exportKey', [uuid]);

                encryptedPrivateKeyFromNodeRef.current = exportKeyResult;
                passwordFromNodeRef.current = uuid;

                // The node's key decrypts to its address: proof that this browser's user owns it.
                try {
                    const privateKey = await decryptAESGCM(exportKeyResult, new Uint8Array(sha3_256.array(uuid)));
                    setNodeKeyAddress(extractPubkeyAddressFromPrivateKey(privateKey).address);
                } catch (error) {
                    console.error(error);
                }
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

    useEffect(() => {
        setRpcClient(nodeUrl, nodeKey, setNodeAvailable);

        if (!cacheLoaded) {
            Promise.all([
                loadPostsCache(),
                loadTipsCache(),
                loadPostersCache(),
                loadIgnoresCache(),
                loadModeration(),
            ]).then(async ([cachedPosts, cachedTips, cachedPosters, cachedIgnores]) => {
                cachedPostsRef.current = { ...cachedPostsRef.current, ...cachedPosts };
                cachedTipsRef.current = { ...cachedTipsRef.current, ...cachedTips };
                postersRef.current = { ...postersRef.current, ...cachedPosters };
                cachedIgnoresRef.current = { ...cachedIgnoresRef.current, ...cachedIgnores };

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

        loadPostActivityCache(owner).then((cachedPostActivity) => {
            if (ignore || postersAddressRef.current.toLowerCase() !== owner) return;

            let totalUnread = 0;
            cachedPostActivity.forEach((postActivity, postActivityKey) => {
                if (!postActivityRef.current.has(postActivityKey)) {
                    postActivityRef.current.set(postActivityKey, postActivity);
                    if (postActivity.read === false) totalUnread++;
                }
            });
            setUnreadPostActivities(totalUnread);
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
        if (prevPathnameRef.current === '/postactivity' && pathname !== '/postactivity') {
            const readCount = unreadPostActivityThisVisitRef.current.size;
            setUnreadPostActivities((unread) => unread - readCount);
            unreadPostActivityThisVisitRef.current.clear();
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

    // A proof made for another address doesn't carry over.
    useEffect(() => {
        forgetOtherVerification(postersAddress);
        witnessVerifiedRef.current = false;
    }, [postersAddress]);

    useEffect(() => {
        const canUseIdenaApp = makePostsWith === 'idena-app' && !credentialsInvalid;
        const canUseRpc = makePostsWith === 'rpc' && !viewOnlyNode && !!nodeKeyAddress;

        if (nodeAvailable && (canUseIdenaApp || canUseRpc)) {
            const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKey;
            const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : password;
            loadMessagesCache(postersAddress, encryptedPrivateKeyActual, passwordyActual).then((cachedMessages) => {
                cachedMessagesRef.current = { ...cachedMessagesRef.current, ...cachedMessages };
                setMessagesCacheLoaded(true);
            });
        }
    }, [postersAddress, nodeAvailable, makePostsWith, credentialsInvalid, viewOnlyNode, nodeKeyAddress]);

    useEffect(() => {
        if (makePostsWith === 'idena-app') {
            validatePostersAddress(postersAddress);
        }
        if (findPostsWith === 'indexer-api') {
            applyIndexerApiUrl(indexerApiUrl);
        }
        validateCredentials();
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
        if (
            !nodeAvailable ||
            makePostsWith === 'idena-app' && credentialsInvalid ||
            makePostsWith === 'rpc' && viewOnlyNode
        ) {
            setMessageSettingsInvalid(true);
        } else {
            setMessageSettingsInvalid(false);
        }
    }, [nodeAvailable, makePostsWith, credentialsInvalid, viewOnlyNode]);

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

    useEffect(() => {
        encryptedPrivateKeyRef.current = encryptedPrivateKey;
        passwordRef.current = password;
    }, [encryptedPrivateKey, password]);

    useEffect(() => {
        postersAddressInvalidRef.current = postersAddressInvalid;
    }, [postersAddressInvalid]);

    type RecurseForward = () => Promise<void>;
    useEffect(() => {
        let recurseForwardIntervalId: NodeJS.Timeout | undefined;

        if (initialBlock && nodeAvailable && cacheLoaded) {
            // Cleanup can only clear a pending timeout: a scan in flight still calls recurse when done, so it must stop there or two loops run.
            let cancelled = false;

            (async function recurseForward() {
                if (!cancelled && nodeAvailableRef.current) {
                    const recurseDirection = 'forward';
                    const contentSource = findPostsWithRef.current === 'rpc' ? 'rpc' : 'indexer-api';
                    const pendingBlock = currentBlockCapturedRef.current ? currentBlockCapturedRef.current + 1 : initialBlock;
                    const contractAddress = contractAddressCurrent;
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
    }, [initialBlock, nodeAvailable, cacheLoaded]);

    type RecurseBackward = (time: number) => Promise<void>;
    useEffect(() => {
        let recurseBackwardIntervalId: NodeJS.Timeout | undefined;

        if (scanningPastBlocks && initialBlock && initialBlockTimestamp && nodeAvailable && cacheLoaded) {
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
    }, [scanningPastBlocks, initialBlock, initialBlockTimestamp, nodeAvailable, cacheLoaded]);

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

                const [settledTexts, settledMedia] = await Promise.all([
                    Promise.allSettled(batch.filter((post) => post.message && !post.messageResolved).map((post) => getMessage(post.postId, post.message, rpcClientRef.current!))),
                    Promise.allSettled(batch.filter((post) => post.media && !post.mediaResolved).map((post) => getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!))),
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

    // Moderation: the poster record of the address in Settings, whose stake can make it a moderator.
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

                // Only a moderator who isn't verified yet looks for a witnessed transaction.
                if (!cancelled && moderatorRoleRef.current && !witnessVerifiedRef.current && await checkWitnesses(indexerApiUrlRef.current, postersAddressRef.current)) {
                    witnessVerifiedRef.current = true;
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

    const validatePostersAddress = (inputPostersAddress: string) => {
        setPostersAddress(inputPostersAddress);

        if (inputPostersAddress === zeroAddress) {
            localStorage.setItem('postersAddress', '');
            setPostersAddressInvalid(true);
        } else {
            localStorage.setItem('postersAddress', inputPostersAddress);
            (async function() {
                const { result: getBalanceResult } = await rpcClientRef.current!('dna_getBalance', [inputPostersAddress]);

                if (!getBalanceResult) {
                    setPostersAddressInvalid(true);
                } else {
                    if (Number(getBalanceResult.balance) === 0) {
                        alert('Your address has no idna, posting will fail!');
                    }
                    setIdenaWalletBalance(getBalanceResult.balance);
                    setPostersAddressInvalid(false);
                }
            })();
        }
    };

    const applyIndexerApiUrl = (newIndexerApiUrl: string) => {
        setIndexerApiUrl(newIndexerApiUrl);
        localStorage.setItem('indexerApiUrl', newIndexerApiUrl);

        (async function() {
            const { result, error } = await getPastTxsWithIdenaIndexerApi(newIndexerApiUrl, contractAddressCurrent, 1);

            if (!error && result?.length === 1 && result?.[0]?.contractAddress === contractAddressCurrent) {
                setIdenaIndexerApiUrlInvalid(false);
            } else {
                setIdenaIndexerApiUrlInvalid(true);
            }
        })();
    };

    const validateCredentials = (encryptedPrivateKeyToValidate = encryptedPrivateKey, passwordToValidate = password) => {
        if (encryptedPrivateKeyToValidate.length !== 120) {
            setCredentialsInvalid('Key must be 120 chars');
            return;
        }

        if (!passwordToValidate.length) {
            setCredentialsInvalid('Password missing');
            return;
        }

        const keyData = new Uint8Array(sha3_256.array(passwordToValidate));

        decryptAESGCM(encryptedPrivateKeyToValidate, keyData).then((privateKey) => {
            const { address: calculatedAddress } = extractPubkeyAddressFromPrivateKey(privateKey);

            if (calculatedAddress !== postersAddress.toLowerCase()) {
                setCredentialsInvalid('Key corresponds to wrong address');
                return;
            }

            if (saveEncryptedKey) {
                localStorage.setItem('encryptedPrivateKey', encryptedPrivateKeyToValidate);
            }

            if (savePassword) {
                localStorage.setItem('password', passwordToValidate);
            }

            setCredentialsInvalid('');
        }).catch(() => {
            setCredentialsInvalid('Invalid key or password');
        });
    };

    const handleMakePostsWithToggle = (value: string) => {
        setMakePostsWith(value);

        localStorage.setItem('makePostsWith', value);

        if (value === 'rpc') {
            setPostersAddressInvalid(false);
            setRpcClient(nodeUrl, nodeKey, setNodeAvailable);
        }

        if (value === 'idena-app') {
            if (postersAddress) {
                validatePostersAddress(postersAddress);
                localStorage.setItem('postersAddress', postersAddress);
            } else {
                setPostersAddress(zeroAddress);
                setPostersAddressInvalid(true);
            }
        }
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
                setPostersAddressInvalid(false);
                localStorage.setItem('indexerApiUrl', indexerApiUrl);
            } else {
                setIndexerApiUrl(initIndexerApiUrl);
            }

            clearBlocksCapturedRange().then(() => navigate(0));
        }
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

            try {
                
                let transactions: PostFinderTransaction[] = [];

                let cachedEndBlockHeight;

                if (isRecurseForwardWithRpcOnly || isRecurseBackwardWithRpcOnly) {
                    const cachedRange = isRecurseBackwardWithRpcOnly && await getBlocksCapturedRange(pendingBlock!);
                    if (cachedRange) {
                        cachedEndBlockHeight = cachedRange.end_block_height;
                        transactions = cachedRange.transactions
                            .map(transaction => {
                                const [ txHash, timestampStr ] = transaction.split('-');
                                return { txHash, timestamp: parseInt(timestampStr) };
                            })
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
                                if (getBlockByHeightResult.timestamp < breakingChanges.v5.timestamp) {
                                    pastContractAddressRef!.current = contractAddress1;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v9.timestamp) {
                                    pastContractAddressRef!.current = contractAddress2;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v10.timestamp) {
                                    pastContractAddressRef!.current = contractAddress3;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v11.timestamp) {
                                    pastContractAddressRef!.current = contractAddress4;
                                } else if (getBlockByHeightResult.timestamp < breakingChanges.v12.timestamp) {
                                    pastContractAddressRef!.current = contractAddress5;
                                }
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
                        ?.filter((transaction: any) => transaction.type === 'CallContract' && allMethods.includes(transaction.txReceipt?.method) && transaction.to === contractAddressCurrent && transaction.txReceipt?.success === true)
                        .map((transaction: any) => ({ txHash: transaction.hash, timestamp: getTimestampFromIndexerApi(transaction.timestamp), blockHeight: pendingBlock }))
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
                                .map((item: string) => {
                                    const [ txHash, timestampStr ] = item.split('-');
                                    return { txHash, timestamp: parseInt(timestampStr) };
                                })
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

                        const filteredBalanceUpdates = result ? filterIndexerApiBalanceUpdates(result, allMethods) : [];

                        transactions = filterTransactionsByCutoffTimestamp(
                            pastContractAddressRef!.current,
                            filteredBalanceUpdates,
                            [
                                { contract: contractAddressCurrent, timestamp: initialBlockTimestamp },
                                { contract: contractAddress5, timestamp: breakingChanges.v12.timestamp },
                                { contract: contractAddress4, timestamp: breakingChanges.v11.timestamp },
                                { contract: contractAddress3, timestamp: breakingChanges.v10.timestamp },
                                { contract: contractAddress2, timestamp: breakingChanges.v9.timestamp },
                                { contract: contractAddress1, timestamp: breakingChanges.v5.timestamp },
                            ],
                        );

                        if (continuationToken) {
                            continuationTokenRef!.current = continuationToken;
                        } else {
                            const nextContract = getNextContract(
                                pastContractAddressRef!.current, 
                                [
                                    contractAddressCurrent,
                                    contractAddress5,
                                    contractAddress4,
                                    contractAddress3,
                                    contractAddress2,
                                    contractAddress1,
                                ]
                            );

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

                    if (isIgnored(cachedIgnoresRef.current[transaction.txHash], address, sendMessageMethod)) {
                        continue;
                    } else if (cachedPostsRef.current[transaction.txHash]) {
                        const cachedItem = cachedPostsRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: makePostMethod,
                            blockHeight: transaction.blockHeight,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (cachedTipsRef.current[transaction.txHash]) {
                        const cachedItem = cachedTipsRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: sendTipMethod,
                            blockHeight: transaction.blockHeight,
                            cachedItem,
                        };
                        transactionsWithDetailsPromises.push(item);
                    } else if (cachedMessagesRef.current[transaction.txHash]) {
                        const cachedItem = cachedMessagesRef.current[transaction.txHash];
                        const item = {
                            txHash: cachedItem.txHash,
                            timestamp: cachedItem.timestamp,
                            method: sendMessageMethod,
                            blockHeight: transaction.blockHeight,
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
                                allMethods.includes(receipt.result.method);
                            if (!conditional) {
                                return;
                            }
                            return {
                                eventArgs: receipt.result.events?.[0]?.args,
                                eventArgs2nd: receipt.result.events?.[1]?.args,
                                method: receipt.result.method,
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
                            return {
                                eventArgs: receipt.result?.[0]?.data,
                                eventArgs2nd: receipt.result?.[1]?.data,
                                method: receipt.result?.[0]?.eventName,
                                txHash: transaction.txHash,
                                timestamp: transaction.timestamp,
                                blockHeight: transaction.blockHeight,
                            };
                        });
                        transactionsWithDetailsPromises.push(promisedItem);
                    }
                }

                const transactionsWithDetails: (EventTransaction | TransactionCached)[] = (await Promise.all(transactionsWithDetailsPromises)).filter(item => !!item);

                // Applied before the block's posts, so a post by an account banned in the same block isn't fetched.
                let moderationChanged = false;
                for (const moderationReceipt of moderationReceipts) {
                    if (moderationReceipt && applyScannedTransaction(moderationReceipt.txHash, moderationReceipt.timestamp, moderationReceipt.events)) {
                        moderationChanged = true;
                    }
                }
                if (moderationChanged) forceUpdate();

                const newLatestPosts: string[] = [];
                // Posts whose latest activity this step changed, to move in the Latest activity feed.
                const changedActivityPostIds = new Set<string>();

                const posterPromises: Promise<Poster | undefined>[] = [];
                const messagePromises = [];
                const mediaPromises: PostMediaPromise[] = [];

                const transactionsAccepted: (EventTransaction | TransactionCached)[] = [];

                for (let index = 0; index < transactionsWithDetails.length; index++) {
                    const transaction = transactionsWithDetails[index];
                    const cachedTx = (transaction as TransactionCached).cachedItem;

                    if ([sendTipMethod].includes(transaction.method)) {

                        const { newTip, continued: tipContinued } = cachedTx ? { newTip: (cachedTx as Tip) } : await processTip(transaction as EventTransaction, tipsRef);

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

                        const updatedPostTips: PostTips = {
                            postId: newTip!.postId,
                            totalAmount: (existingPostTips?.totalAmount ?? 0) + newTip!.amount,
                            tips: isRecurseForward ? [ newTip!.txHash, ...(existingPostTips?.tips ?? []) ] : [ ...(existingPostTips?.tips ?? []), newTip!.txHash ],
                        };

                        tipsRef.current[newTip!.txHash] = newTip!;
                        postTipsRef.current[newTip!.postId] = updatedPostTips;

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
                        profileActivity.tips = isRecurseForward ? [`${newTip!.postId}|${newTip!.txHash}`, ...profileActivity.tips] : [...profileActivity.tips, `${newTip!.postId}|${newTip!.txHash}`];
                        profileActivityRef.current[newTip!.tipper] = profileActivity;

                        if (postsRef.current[newTip!.postId!]?.poster === address.toLowerCase()) {
                            const newPostActivity: PostActivityItem = { timestamp: newTip!.timestamp, postId: newTip!.postId, type: 'tip', read: false, tipTxHash: newTip!.txHash };
                            const added = await addPostActivity(newPostActivity, address);
                            if (added) setUnreadPostActivities(current => current + 1);
                        }

                        continue;
                    }

                    if ([sendMessageMethod].includes(transaction.method)) {
                        if (transaction.timestamp > breakingChanges.v12.timestamp) {
                            if (isRecurseForward) {
                                latestMessagesForwardQueueRef.current.push(transaction);
                            } else {
                                latestMessagesBackwardQueueRef.current.push(transaction);
                            }
                        } else {
                            await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: MESSAGE_BEFORE_V12 });
                        }

                        transactionsAccepted.push(transaction);

                        continue;
                    }

                    const {
                        newPost,
                        continued: postContinued,
                    } = cachedTx ? { newPost: (cachedTx as Post) } : await getNewPost(
                        transaction as EventTransaction,
                        thisChannelId,
                        discussPrefix,
                        postsRef,
                    );

                    const continued = newPost && postsRef.current[newPost.postId] ? 'already-captured' : postContinued;

                    if (continued) {
                        if (continued === 'already-captured') {
                            transactionsAccepted.push(transaction);
                        } else {
                            await cacheIgnore({ txHash: transaction.txHash, method: transaction.method, reason: 'non-compliance' });
                        }
                        continue;
                    }

                    transactionsAccepted.push(transaction);

                    // Hidden posts' text and media aren't fetched, so viewers' browsers don't download or keep them. Text and
                    // media stored on IPFS are fetched when the post is about to show (requestPostContent): only inline ones
                    // here, which need no download.
                    const postHidden = !!getPostHiddenStatus(newPost!);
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
                    Object.assign(replyPostsTreeRef.current, newReplyPosts);
                    Object.assign(deOrphanedReplyPostsTreeRef.current, newDeOrphanedReplyPosts);
                    Object.assign(forwardOrphanedReplyPostsTreeRef.current, newForwardOrphanedReplyPosts);
                    Object.assign(backwardOrphanedReplyPostsTreeRef.current, newBackwardOrphanedReplyPosts);

                    const profileActivity = { ...(profileActivityRef.current[newPost!.poster] ?? defaultProfileActivity) };
                    if (newPost!.isLike) {
                        profileActivity.likes = isRecurseForward ? [newPost!.postId, ...profileActivity.likes] : [...profileActivity.likes, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Comment' && !newPost!.isLike) {
                        profileActivity.comments = isRecurseForward ? [newPost!.postId, ...profileActivity.comments] : [...profileActivity.comments, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Reply' && !newPost!.isLike) {
                        profileActivity.replies = isRecurseForward ? [newPost!.postId, ...profileActivity.replies] : [...profileActivity.replies, newPost!.postId];
                    }
                    if (newPost!.postLevel === 'Post' && !newPost!.isLike) {
                        profileActivity.posts = isRecurseForward ? [newPost!.postId, ...profileActivity.posts] : [...profileActivity.posts, newPost!.postId];
                    }
                    if (newPost!.media) {
                        profileActivity.media = isRecurseForward ? [newPost!.postId, ...profileActivity.media] : [...profileActivity.media, newPost!.postId];
                    }
                    profileActivityRef.current[newPost!.poster] = profileActivity;


                    let newPostActivities: PostActivityItem[] = [];

                    if (newPost!.poster === address.toLowerCase()) {
                        const postTips = postTipsRef.current[newPost!.postId];

                        if (postTips) {
                            const tips = postTips.tips;

                            for (let index = 0; index < tips.length; index++) {
                                const tip = tipsRef.current[tips[index]];
                                newPostActivities = [ ...newPostActivities, { timestamp: tip.timestamp, postId: tip.postId, type: 'tip', read: false, tipTxHash: tip.txHash } ];
                            }
                        }
                    }

                    if (!newPost!.orphaned) {
                        newPostActivities = [ ...newPostActivities, ...getPostActivities(newPost!, address, postsRef) ];
                    }

                    const updatedDeorphanedPostsArray = Object.keys(updatedDeorphanedPosts);
                    for (let index = 0; index < updatedDeorphanedPostsArray.length; index++) {
                        const post = updatedDeorphanedPosts[updatedDeorphanedPostsArray[index]];
                        newPostActivities = post ? [ ...newPostActivities, ...getPostActivities(post, address, postsRef) ] : newPostActivities;
                    }

                    newPostActivities = newPostActivities.filter((postActivity) => {
                        const activityPost = postsRef.current[postActivity.postId];
                        return postActivity.type === 'tip' || !activityPost || !getPostHiddenStatus(activityPost);
                    });

                    for (let index = 0; index < newPostActivities.length; index++) {
                        const added = await addPostActivity(newPostActivities[index], address);
                        if (added) setUnreadPostActivities(current => current + 1);
                    }
                }

                // Posts show before their posters' details (name, picture, identity), which are looked up in the background
                // and drawn when they arrive: a new poster's profile picture comes from IPFS, which can be slow. A lookup
                // that fails is tried again on the poster's next post.
                if (posterPromises.length) {
                    Promise.allSettled(posterPromises).then(() => forceUpdate());
                }

                await resolveNewTextForPosts(messagePromises, postsRef);
                await resolveNewMediaForPosts(mediaPromises, postsRef);

                if (newLatestPosts.length) {
                    latestPostsRef.current = isRecurseForward ? [...newLatestPosts, ...latestPostsRef.current] : [...latestPostsRef.current, ...newLatestPosts];
                    setLatestPosts(latestPostsRef.current);
                }

                const latestActivityUpdated = mergeLatestActivity(latestActivityRef.current, newLatestPosts, changedActivityPostIds, postLatestActivityRef.current, isRecurseForward);

                if (latestActivityUpdated !== latestActivityRef.current) {
                    latestActivityRef.current = latestActivityUpdated;
                    setLatestActivity(latestActivityUpdated);
                }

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
                        const filterFn = (tx: EventTransaction | TransactionCached) => `${tx.txHash}-${tx.timestamp}`;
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
                    const transactionTxHashArray = transactionsAccepted.map((transaction) => `${transaction.txHash}-${transaction.timestamp}`);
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

    type RecurseForwardMessages = () => Promise<void>;
    useEffect(() => {
        const canUseIdenaApp = makePostsWith === 'idena-app' && !credentialsInvalid;
        const canUseRpc = makePostsWith === 'rpc' && !viewOnlyNode && !!nodeKeyAddress;

        let recurseForwardIntervalId: NodeJS.Timeout | undefined;

        if (initialBlock && nodeAvailable && (canUseIdenaApp || canUseRpc)) {
            let cancelled = false;

            (async function recurseForwardMessages() {
                if (!cancelled && nodeAvailableRef.current) {
                    const recurseDirection = 'forward';
                    recurseForwardIntervalId = setTimeout(messagesProcessorFactory(recurseDirection, recurseForwardMessages, latestMessagesForwardQueueRef), POLLING_INTERVAL);
                }
            } as RecurseForwardMessages)();

            return () => {
                cancelled = true;
                clearInterval(recurseForwardIntervalId);
            };
        } else {
            recurseForwardIntervalId && clearInterval(recurseForwardIntervalId);
        }
    }, [initialBlock, nodeAvailable, makePostsWith, credentialsInvalid, viewOnlyNode, nodeKeyAddress]);

    type RecurseBackwardMessages = () => Promise<void>;
    useEffect(() => {
        const canUseIdenaApp = makePostsWith === 'idena-app' && !credentialsInvalid;
        const canUseRpc = makePostsWith === 'rpc' && !viewOnlyNode && !!nodeKeyAddress;

        let recurseBackwardIntervalId: NodeJS.Timeout | undefined;

        if (initialBlock && nodeAvailable && (canUseIdenaApp || canUseRpc) && messagesCacheLoaded) {

            let cancelled = false;

            (async function recurseBackwardMessages() {
                if (!cancelled && nodeAvailableRef.current && (scanningPastBlocks || latestMessagesBackwardQueueRef.current.length)) {
                    const recurseDirection = 'backward';
                    recurseBackwardIntervalId = setTimeout(messagesProcessorFactory(recurseDirection, recurseBackwardMessages, latestMessagesBackwardQueueRef), SCANNING_INTERVAL_MESSAGES);
                }
            } as RecurseBackwardMessages)();

            return () => {
                cancelled = true;
                clearInterval(recurseBackwardIntervalId);
            };
        } else {
            recurseBackwardIntervalId && clearInterval(recurseBackwardIntervalId);
        }
    }, [initialBlock, nodeAvailable, makePostsWith, credentialsInvalid, viewOnlyNode, scanningPastBlocks, messagesCacheLoaded, nodeKeyAddress]);

    const messagesProcessorFactory = (
        recurseDirection: string,
        recurse: RecurseForwardMessages | RecurseBackwardMessages,
        latestMessagesQueueRef: React.RefObject<(EventTransaction | TransactionCached)[]>,
    ) => {
        const isRecurseForward = recurseDirection === 'forward';

        return async function messageProcessor() {
            const address = postersAddressRef.current;
            const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKeyRef.current;
            const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : passwordRef.current;

            try {
                const posterPromises = [];
                const messagePromises: MessagePromise[] = [];
                const mediaPromises: MediaPromise[] = [];
                const newMessages: Message[] = [];

                while (latestMessagesQueueRef.current.length) {
                    const firstMessage = latestMessagesQueueRef.current.shift()!;
                    const cachedTx = (firstMessage as TransactionCached).cachedItem;

                    let decoded: Awaited<ReturnType<typeof processMessage>>;
                    try {
                        decoded = cachedTx ? { newMessage: (cachedTx as Message) } : await processMessage(
                            (firstMessage as EventTransaction),
                            encryptedPrivateKeyActual,
                            passwordyActual,
                            address,
                            messagesRef,
                            thisChannelId,
                        );
                    } catch (error) {
                        console.error(`message ${firstMessage.txHash} skipped`, error);
                        continue;
                    }

                    const { newMessage, continued: messageContinued } = decoded;
                    const continued = newMessage && messagesRef.current[newMessage.messageId] ? 'already-captured' : messageContinued;

                    if (continued) {
                        if (continued === 'already-captured') {
                            // do nothing
                        } else {
                            await cacheIgnore({ txHash: firstMessage.txHash, method: firstMessage.method, reason: 'non-compliance', owner: address.toLowerCase() });
                        }
                        continue;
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
                        );

                        if (!isObjectEmpty(newForwardOrphanedReplyPosts) || !isObjectEmpty(newBackwardOrphanedReplyPosts)) {
                            newMessage!.orphaned = true;
                        }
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
                await resolveNewTextForMessages(messagePromises, address, encryptedPrivateKeyActual, passwordyActual, messagesRef);
                await resolveNewMediaForMessages(mediaPromises, address, encryptedPrivateKeyActual, passwordyActual, messagesRef);

                const conversationKeys: string[] = [];

                for (let index = 0; index < newMessages.length; index++) {
                    const newMessage = newMessages[index];

                    try {
                        const participants = newMessage.participants;
                        for (let index = 0; index < participants.length; index++) {
                            const participantAddress = participants[index];
                            const participant = postersRef.current[participantAddress];
                            if (participant && !participant.pubkey) {
                                try {
                                    const pubkey = findPostsWithRef.current === 'indexer-api'
                                        ? await getPubkeyWithIdenaIndexerApi(indexerApiUrlRef.current, participantAddress)
                                        : await getPubkeyWithRpc(rpcClientRef.current!, participantAddress);

                                    postersRef.current = { ...postersRef.current, [participantAddress]: { ...participant, pubkey } };
                                } catch (error) {
                                    console.error(error);
                                }
                            }
                        }

                        const conversationKey = newMessage.conversationKey;
                        const conversationMessages = conversationsRef.current[conversationKey]?.messages ?? [];
                        const messages = isRecurseForward ? [ newMessage.messageId, ...conversationMessages ] : [ ...conversationMessages, newMessage.messageId ];

                        const conversation = { participants, messages };
                        conversationsRef.current = { ...conversationsRef.current, [conversationKey]: conversation };

                        conversationKeys.push(conversationKey);

                        if (newMessage.sender !== address.toLowerCase() && !newMessage.isLike) {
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

                setLatestConversationActivity((currentValue) => {
                    let newLatestConversationActivity = currentValue;
                    if (isRecurseForward) {
                        for (let index = 0; index < conversationKeys.length; index++) {
                            const conversationKey = conversationKeys[index];
                            const currentValueExcluding = newLatestConversationActivity.filter(item => item !== conversationKey);
                            newLatestConversationActivity = [ conversationKey, ...currentValueExcluding ];
                        }
                    } else {
                        for (let index = 0; index < conversationKeys.length; index++) {
                            const conversationKey = conversationKeys[index];
                            const conversationKeyExists = newLatestConversationActivity.includes(conversationKey);
                            newLatestConversationActivity = conversationKeyExists ? newLatestConversationActivity : [...newLatestConversationActivity, conversationKey];
                        }
                    }

                    return newLatestConversationActivity;
                });

            } catch (error) {
                console.error(error);
            } finally {
                recurse();
            }
        };
    };


    useEffect(() => {
        let intervalSubmittingPost: NodeJS.Timeout;
        if (submittingPost || submittingLike || submittingTip || submittingMessage) {
            intervalSubmittingPost = setTimeout(() => {
                setSubmittingPost('');
                setSubmittingLike('');
                setSubmittingTip('');
                setSubmittingMessage('');
            }, SUBMITTING_POST_INTERVAL);
        }
        return () => clearInterval(intervalSubmittingPost);
    }, [submittingPost, submittingLike, submittingTip, submittingMessage]);

    useEffect(() => {
        setSubmitting(!!submittingPost || !!submittingLike || !!submittingTip || !!submittingMessage);
    }, [submittingPost, submittingLike, submittingTip, submittingMessage]);

    useEffect(() => {
        setInputPostDisabled((makePostsWith === 'rpc' && viewOnlyNode) || postersAddressInvalid);
    }, [makePostsWith, viewOnlyNode, postersAddressInvalid]);

    const setPostMediaAttachmentHandler = async (attachmentId: string, pickedFile: File, ipfsUrl?: string) => {
        if (!ipfsUrl && pickedFile.size > MAX_PICKED_MEDIA_BYTES) {
            alert(getMediaTooLargeMessage(pickedFile));
            return;
        }

        const prepared = await prepareMediaAttachment(pickedFile, !!ipfsUrl);

        if ('error' in prepared) {
            alert(prepared.error);
            return;
        }

        const { file } = prepared;
        const attachments = postMediaAttachmentsRef.current[attachmentId] ?? [];

        if (makePostsWith === 'rpc' && file.size > MAX_POST_MEDIA_BYTES) {
            alert(getMediaTooLargeMessage(file));
            return;
        }

        if (makePostsWith === 'idena-app' && !ipfsUrl && getInlineMediaBytes(attachments) + file.size > MAX_POST_MEDIA_BYTES_WEBAPP) {
            alert(`5KB${attachments.length ? ' in total' : ''} is the maximum media size when using the Idena App. Use RPC for media of up to 900 KB each.`);
            return;
        }

        // Sounds go after the pictures and videos, as posts show them, so a post's media are posted in the order shown.
        const soundsStart = attachments.findIndex((attachment) => getMediaKind(attachment.file.type) === 'audio');
        const insertAt = getMediaKind(file.type) === 'audio' || soundsStart === -1 ? attachments.length : soundsStart;

        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [attachmentId]: [...attachments.slice(0, insertAt), { file, ipfsUrl }, ...attachments.slice(insertAt)] };
    };

    const copyPostTxHandler = async (location: string, replyToPostId?: string, channelId?: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot copy!');
            return;
        }

        const copyTxTextElement = document.getElementById(`post-copytx-${location}`) as HTMLElement;
        const savedInnerText = copyTxTextElement!.innerText;

        if (copyTxHandlerEnabledRef.current) {
            copyTxHandlerEnabledRef.current = false;
            copyTxTextElement!.innerText = 'Copying';

            const postTextareaElement = document.getElementById(`post-input-${location}`) as HTMLTextAreaElement;
            const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

            const { inputText, media, mediaType } = await getTextAndMediaForPost(postTextareaElement, postMediaAttachments);

            if (!inputText && !postMediaAttachments.length) {
                alert('No text or media provided!');
                copyTxTextElement!.innerText = savedInnerText;
                copyTxHandlerEnabledRef.current = true;
                return;
            }

            copyPostTx(
                postersAddress,
                contractAddressCurrent,
                makePostMethod,
                inputText,
                media,
                mediaType,
                replyToPostId ?? null,
                channelId ?? null,
                rpcClientRef.current!,
            ).then((res) => {

                if (res?.success) {
                    copyTxTextElement!.innerText = 'Copied ✅';
                } else {
                    copyTxTextElement!.innerText = 'Copied ❌';
                }

                setTimeout(() => {
                    copyTxTextElement!.innerText = savedInnerText;
                    copyTxHandlerEnabledRef.current = true;
                }, 1000);
            });
        }
    };

    // Why a post made with RPC can't send its media as chosen: stored on IPFS, or in the post itself.
    const getRpcPostMediaError = (postMediaAttachments: PostMediaAttachment[], storeMediaIpfs?: boolean) => {
        const tooLargeAttachment = postMediaAttachments.find((attachment) => !attachment.ipfsUrl && attachment.file.size > MAX_POST_MEDIA_BYTES);

        if (storeMediaIpfs && tooLargeAttachment) {
            return getMediaTooLargeMessage(tooLargeAttachment.file);
        }

        if (!storeMediaIpfs && getInlineMediaBytes(postMediaAttachments) > MAX_POST_MEDIA_BYTES_WEBAPP) {
            return `5KB${postMediaAttachments.length > 1 ? ' in total' : ''} is the maximum media size when storing on the blockchain. Store media on IPFS instead.`;
        }
    };

    // What submitPostHandler would send for this composer, estimated without sending anything (RPC only).
    const estimatePostCostHandler = async (location: string, replyToPostId: string | undefined, channelId: string | undefined, storeTextIpfs: boolean, storeMediaIpfs: boolean) => {
        const text = (document.getElementById(`post-input-${location}`) as HTMLTextAreaElement | null)?.value ?? '';
        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

        if (!text && !postMediaAttachments.length) {
            throw new Error('No text or media provided.');
        }

        const mediaError = getRpcPostMediaError(postMediaAttachments, storeMediaIpfs);

        if (mediaError) {
            throw new Error(mediaError);
        }

        return estimatePostCost(rpcClientRef.current!, {
            from: postersAddress,
            contract: contractAddressCurrent,
            method: makePostMethod,
            text,
            storeText: storeTextIpfs,
            attachments: postMediaAttachments,
            storeMedia: storeMediaIpfs,
            replyToPostId: replyToPostId ?? null,
            channelId: channelId ?? null,
        });
    };

    // With RPC, the node's dry run can refuse a call, which then isn't sent.
    const alertIfNotSent = (what: string, result: { error?: string }) => {
        if (result.error) {
            alert(`The ${what} wasn't sent: ${result.error}`);
        }
    };

    const submitPostHandler = async (location: string, replyToPostId?: string, channelId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot post!');
            return;
        }

        const postTextareaElement = document.getElementById(`post-input-${location}`) as HTMLTextAreaElement;
        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${location}`] ?? [];

        const { inputText: textareaText, media, mediaType } = await getTextAndMediaForPost(postTextareaElement, postMediaAttachments);
        let inputText = textareaText;

        if (!inputText && !postMediaAttachments.length) {
            alert('No text or media provided!');
            return;
        }

        const mediaError = makePostsWith === 'rpc' ? getRpcPostMediaError(postMediaAttachments, storeMediaIpfs) : undefined;

        if (mediaError) {
            alert(mediaError);
            return;
        }

        if (makePostsWith === 'rpc' && storeTextIpfs && inputText) {
            const fileBytes = str2bytes(inputText);
            const cidAddress = await storeFileToIpfs(rpcClientRef.current!, fileBytes, postersAddressRef.current);

            if (!cidAddress) {
                alert('Something went wrong. Probably you have insufficient iDNA.');
            }
            
            inputText = cidAddress!;
        }

        if (makePostsWith === 'rpc' && storeMediaIpfs) {
            // One storeToIpfs transaction per media; media[index] is its attachment's.
            for (let index = 0; index < postMediaAttachments.length; index++) {
                const { file, ipfsUrl } = postMediaAttachments[index];

                if (ipfsUrl) {
                    continue;
                }

                const fileBytes = new Uint8Array(await file.arrayBuffer());

                const cidAddress = await storeFileToIpfs(rpcClientRef.current!, fileBytes, postersAddressRef.current);

                if (!cidAddress) {
                    alert('Something went wrong. Probably you have insufficient iDNA.');
                    return;
                }

                media[index] = cidAddress;
            }
        }

        postTextareaElement.value = '';
        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [`post-${location}`]: undefined };

        setSubmittingPost(location);

        alertIfNotSent('post', await submitPost(postersAddress, contractAddressCurrent, makePostMethod, inputText, media, mediaType, replyToPostId ?? null, channelId ?? null, makePostsWith, rpcClientRef.current!, callbackUrl, webAppUrl));
    };

    const submitLikeHandler = async (emoji: string, location: string, replyToPostId?: string, channelId?: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot like!');
            return;
        }

        setSubmittingLike(location);

        alertIfNotSent('like', await submitPost(postersAddress, contractAddressCurrent, makePostMethod, emoji, [], [], replyToPostId ?? null, channelId ?? null, makePostsWith, rpcClientRef.current!, callbackUrl, webAppUrl));
    };

    const submitSendTipHandler = async (location: string, tipToPostId: string, tipAmount: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot tip!');
            return;
        }

        setSubmittingTip(location);

        alertIfNotSent('tip', await submitSendTip(postersAddress, contractAddressCurrent, sendTipMethod, tipToPostId, tipAmount, makePostsWith, rpcClientRef.current!, callbackUrl, webAppUrl));
    };

    const copyMessageTxHandler = async (location: string, recipients: string[], replyToMessageId?: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return;
        }

        const copyTxTextElement = document.getElementById(`message-copytx-${location}`) as HTMLElement;
        const savedInnerText = copyTxTextElement!.innerText;

        if (copyTxHandlerEnabledRef.current) {
            copyTxHandlerEnabledRef.current = false;
            copyTxTextElement!.innerText = 'Copying';

            const messageTextareaElement = document.getElementById(`message-input-${location}`) as HTMLTextAreaElement;
            const postMediaAttachments = postMediaAttachmentsRef.current['message-' + location] ?? [];

            const { inputText, media, mediaType } = await getTextAndMediaForPost(messageTextareaElement, postMediaAttachments);

            if (!inputText && !postMediaAttachments.length) {
                alert('No text or media provided!');
                copyTxTextElement!.innerText = savedInnerText;
                copyTxHandlerEnabledRef.current = true;
                return;
            }

            const textPassword = '';
            const mediaPassword = '';

            const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKey;
            const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : password;
            const { message, rawMessageHash } = await encryptRecipientsMessage(
                postersAddress,
                recipients,
                inputText,
                textPassword,
                media,
                mediaType,
                mediaPassword,
                encryptedPrivateKeyActual,
                passwordyActual,
                postersRef,
                replyToMessageId,
            );

            messageTextareaElement.value = '';

            copyMessageTx(
                postersAddress,
                contractAddressCurrent,
                sendMessageMethod,
                message,
                rawMessageHash,
                rpcClientRef.current!,
            ).then((res) => {

                if (res?.success) {
                    copyTxTextElement!.innerText = 'Copied ✅';
                } else {
                    copyTxTextElement!.innerText = 'Copied ❌';
                }

                setTimeout(() => {
                    copyTxTextElement!.innerText = savedInnerText;
                    copyTxHandlerEnabledRef.current = true;
                }, 1000);
            });
        }
    };

    const submitMessageHandler = async (location: string, recipients: string[], replyToMessageId?: string, storeTextIpfs?: boolean, storeMediaIpfs?: boolean) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return;
        }

        const messageTextareaElement = document.getElementById(`message-input-${location}`) as HTMLTextAreaElement;
        // A message holds one media.
        const postMediaAttachments = postMediaAttachmentsRef.current[`message-${location}`] ?? [];
        const postMediaAttachment = postMediaAttachments[0];

        let { inputText, media, mediaType } = await getTextAndMediaForPost(messageTextareaElement, postMediaAttachments);

        if (!inputText && !postMediaAttachment) {
            alert('No text or media provided!');
            return;
        }

        let textPassword = '';
        let mediaPassword = '';

        if (makePostsWith === 'rpc' && storeTextIpfs && inputText) {

            const textBytes = str2bytes(inputText);

            const rawSecretKey = crypto.getRandomValues(new Uint8Array(32));

            // @ts-ignore: Uint8Array.toBase64 not recognized yet
            textPassword = rawSecretKey.toBase64();

            const combined = await encryptAESGCM(textBytes, rawSecretKey);

            const cidAddress = await storeFileToIpfs(rpcClientRef.current!, combined, postersAddressRef.current);

            if (!cidAddress) {
                alert('Something went wrong. Probably you have insufficient iDNA.');
            }
            
            inputText = cidAddress!;
        }

        if (makePostsWith === 'rpc' && postMediaAttachment && !postMediaAttachment.ipfsUrl) {
            if (storeMediaIpfs) {
                if (postMediaAttachment.file.size > MAX_POST_MEDIA_BYTES) {
                    alert(getMediaTooLargeMessage(postMediaAttachment.file));
                    return;
                }

                const fileBytes = new Uint8Array(await postMediaAttachment.file.arrayBuffer());

                const rawSecretKey = crypto.getRandomValues(new Uint8Array(32));

                // @ts-ignore: Uint8Array.toBase64 not recognized yet
                mediaPassword = rawSecretKey.toBase64();

                const combined = await encryptAESGCM(fileBytes, rawSecretKey);

                const cidAddress = await storeFileToIpfs(rpcClientRef.current!, combined, postersAddressRef.current);

                if (!cidAddress) {
                    alert('Something went wrong. Probably you have insufficient iDNA.');
                }

                media = [cidAddress!];
                mediaType = [postMediaAttachment.file.type];
            } else {
                if (postMediaAttachment.file.size > MAX_POST_MEDIA_BYTES_WEBAPP) {
                    alert('5KB is the maximum size when storing on the blockchain. Store media on IPFS instead.');
                    return;
                }
            }
        }

        const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKey;
        const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : password;
        const { message, rawMessageHash } = await encryptRecipientsMessage(
            postersAddress,
            recipients,
            inputText,
            textPassword,
            media,
            mediaType,
            mediaPassword,
            encryptedPrivateKeyActual,
            passwordyActual,
            postersRef,
            replyToMessageId,
        );

        messageTextareaElement.value = '';
        postMediaAttachmentsRef.current = { ...postMediaAttachmentsRef.current, [`message-${location}`]: undefined };

        setSubmittingMessage(location);

        alertIfNotSent('message', await submitMessage(postersAddress, contractAddressCurrent, sendMessageMethod, message, rawMessageHash, makePostsWith, rpcClientRef.current!, callbackUrl, webAppUrl));
    };

    const submitMessageLikeHandler = async (emoji: string, location: string, recipients: string[], replyToMessageId: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot like!');
            return;
        }

        setSubmittingLike(location);

        const inputText = emoji;
        const media: string[] = [];
        const mediaType: string[] = [];
        const textPassword = '';
        const mediaPassword = '';

        const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKey;
        const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : password;
        const { message, rawMessageHash } = await encryptRecipientsMessage(
            postersAddress,
            recipients,
            inputText,
            textPassword,
            media,
            mediaType,
            mediaPassword,
            encryptedPrivateKeyActual,
            passwordyActual,
            postersRef,
            replyToMessageId,
        );

        alertIfNotSent('like', await submitMessage(postersAddress, contractAddressCurrent, sendMessageMethod, message, rawMessageHash, makePostsWith, rpcClientRef.current!, callbackUrl, webAppUrl));
    };

    const handleOpenLikesModal = (e: MouseEventLocal, likes: (Post | Message)[]) => {
        e.stopPropagation();
        modalLikePostsRef.current = [ ...likes ];
        setModalOpen('likes');
    };

    const handleOpenTipsModal = (e: MouseEventLocal, txHashArray: string[]) => {
        e.stopPropagation();
        const tips = txHashArray.map(txHash => tipsRef.current[txHash]);
        modalTipsRef.current = [ ...tips ];
        setModalOpen('tips');
    };

    const handleOpenSendTipModal = (e: MouseEventLocal, location: string, tipToPost: Post) => {
        e.stopPropagation();

        const isBreakingChangeDisabled = tipToPost.timestamp <= breakingChanges.v12.timestamp;

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        (async function() {
            const { result: getBalanceResult } = await rpcClientRef.current!('dna_getBalance', [postersAddress]);
            if (!getBalanceResult) {
                return;
            }
            setIdenaWalletBalance(getBalanceResult.balance);
        })();

        modalSendTipRef.current = { location, postId: tipToPost.postId };
        setModalOpen('sendTip');
    };

    const handleOpenAddMediaModal = (e: MouseEventLocal, location: string, source: string) => {
        e.stopPropagation();

        if (source === 'post') {
            const replyToPost = location !== 'main' && postsRef.current[location];

            const isBreakingChangeDisabled = replyToPost && replyToPost.timestamp <= breakingChanges.v12.timestamp;

            if (isBreakingChangeDisabled) {
                return;
            }
        }

        if (source === 'message') {
            if (messageSettingsInvalid) {
                return;
            }
        }

        if (inputPostDisabled || submitting) {
            return;
        }

        modalAddMediaRef.current = `${source}-${location}`;
        setModalOpen('addMedia');
    };

    const handleOpenRpcMakePostModal = (e: MouseEventLocal, location: string, replyToPostId?: string, channelId?: string) => {
        e.stopPropagation();

        if (!nodeAvailable) {
            alert('Node unavailable, cannot post!');
            return;
        }

        const replyToPost = location !== 'main' && postsRef.current[location];

        const isBreakingChangeDisabled = replyToPost && replyToPost.timestamp <= breakingChanges.v12.timestamp;

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        modalRpcMakePostRef.current = { location, replyToPostId, channelId };
        setModalOpen('rpcMakePost');
    };

    const handleOpenRpcSendMessageModal = (location: string, recipients: string[], replyToMessageId?: string) => {
        if (!nodeAvailable) {
            alert('Node unavailable, cannot message!');
            return;
        }

        if (messageSettingsInvalid) {
            return;
        }

        modalRpcSendMessageRef.current = { location, recipients, replyToMessageId };
        setModalOpen('rpcSendMessage');
    };

    // items are all of a post's media; the modal pages through its pictures, starting at items[index].
    const handleExpandImageModal = (e: MouseEventLocal, items: MediaItem[], index: number) => {
        e.stopPropagation();
        modalExpandImageRef.current = { items, index };
        setModalOpen('expandImage');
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
        return sendModerationCall(rpcClientRef.current!, postersAddress, prepared, makePostsWith, callbackUrl, webAppUrl);
    };

    const moderationChangedHandler = () => {
        forceUpdate();
    };

    const handleOpenVerifyModal = () => {
        setModalOpen('verifyModerator');
    };

    const revealPostHandler = async (postId: string) => {
        if (!moderatorVerified) {
            handleOpenVerifyModal();
            return;
        }

        revealedPostIdsRef.current = new Set(revealedPostIdsRef.current).add(postId);
        forceUpdate();

        const post = postsRef.current[postId];
        if (!post) return;

        try {
            const [text, media] = await Promise.all([
                post.message && !post.messageResolved ? getMessage(post.postId, post.message, rpcClientRef.current!) : undefined,
                post.media && !post.mediaResolved ? getPostMedia(post.postId, post.media, post.mediaType, rpcClientRef.current!) : undefined,
            ]);
            if (!text && !media) return;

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
        return sendProfileCall(rpcClientRef.current!, postersAddress, prepared, makePostsWith, callbackUrl, webAppUrl);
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

        const encryptedPrivateKeyActual = makePostsWith === 'rpc' ? encryptedPrivateKeyFromNodeRef.current : encryptedPrivateKey;
        const passwordyActual = makePostsWith === 'rpc' ? passwordFromNodeRef.current : password;

        await resolveNewMediaForMessages([getMedia(messageId, message.media, message.mediaType, rpcClientRef.current, message.mediaPassword)], postersAddress, encryptedPrivateKeyActual, passwordyActual, messagesRef);
        forceUpdate();

        return !hasRetryableMediaError(messagesRef.current[messageId]);
    };

    // A post holds up to MAX_POST_MEDIA_ITEMS media, a message one.
    const getFreeMediaSlots = (attachmentId: string) =>
        (attachmentId.startsWith('post-') ? MAX_POST_MEDIA_ITEMS : 1) - (postMediaAttachmentsRef.current[attachmentId]?.length ?? 0);

    const addMediaHandler = async (attachmentId: string, files: File[], ipfsUrl?: string) => {
        const freeSlots = Math.max(getFreeMediaSlots(attachmentId), 0);

        if (files.length > freeSlots) {
            alert(`A post holds up to ${MAX_POST_MEDIA_ITEMS} media${freeSlots ? `, so only the first ${freeSlots} selected will be added` : ''}.`);
        }

        for (const file of files.slice(0, freeSlots)) {
            await setPostMediaAttachmentHandler(attachmentId, file, ipfsUrl);
        }

        forceUpdate();
    };

    const scrollToTop = () => {
        window.scrollTo({ top: 0, behavior: 'instant' });
    };

    const isConversationPage = pathname.startsWith('/conversation/');

    const moderatorAddress = postersAddress.toLowerCase();
    const moderatorRole = getModeratorRole(moderatorAddress, postersRef.current[moderatorAddress]?.stake);
    const moderatorVerified = !!moderatorRole && (
        (makePostsWith === 'idena-app' && !credentialsInvalid) ||
        (makePostsWith === 'rpc' && !!nodeKeyAddress && nodeKeyAddress.toLowerCase() === moderatorAddress) ||
        !!readWitnessVerification(moderatorAddress)
    );

    useEffect(() => {
        moderatorRoleRef.current = moderatorRole;
    }, [moderatorRole]);

    const newReportGroups = moderatorRole ? countNewReportGroups(moderatorAddress, postsRef.current) : 0;
    const showModeration = !!moderatorRole || (!!moderationConfig && getVouchesGiven(moderatorAddress).length > 0);

    const appContextValue: AppContextValue = {
        // settings
        nodeUrl,
        setNodeUrl,
        nodeAvailable,
        nodeKey,
        setNodeKey,
        makePostsWith,
        setMakePostsWith,
        handleMakePostsWithToggle,
        webAppUrl,
        setWebAppUrl,
        viewOnlyNode,
        postersAddress,
        postersAddressInvalid,
        validatePostersAddress,
        findPostsWith,
        findPostsWithRef,
        handleInputFindPostsWithToggle,
        indexerApiUrl,
        indexerApiUrlRef,
        setIndexerApiUrl,
        indexerApiUrlInvalid,
        applyIndexerApiUrl,
        encryptedPrivateKey,
        setEncryptedPrivateKey,
        password,
        setPassword,
        credentialsInvalid,
        validateCredentials,
        saveEncryptedKey,
        setSaveEncryptedKey,
        savePassword,
        setSavePassword,
        messageSettingsInvalid,
        rpcClientRef,
        noMorePastBlocks,

        // posts
        latestPosts,
        latestActivity,
        postLatestActivityRef,
        postsRef,
        postersRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        tipsRef,
        postTipsRef,
        postMediaAttachmentsRef,
        profileActivityRef,
        postActivityRef,
        unreadPostActivityThisVisitRef,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,

        // messages
        latestConversationActivity,
        conversationsRef,
        messagesRef,
        messageReadStatusRef,
        unreadMessagesThisVisitRef,

        // submitting
        inputPostDisabled,
        submitting,
        submittingPost,
        submittingLike,
        submittingTip,
        submittingMessage,
        copyPostTxHandler,
        submitPostHandler,
        submitLikeHandler,
        copyMessageTxHandler,
        submitMessageHandler,
        submitMessageLikeHandler,
        retryPostMediaHandler,
        requestPostContent,
        retryMessageMediaHandler,

        // modals
        handleOpenLikesModal,
        handleOpenTipsModal,
        handleOpenSendTipModal,
        handleOpenAddMediaModal,
        handleOpenRpcMakePostModal,
        handleOpenRpcSendMessageModal,
        handleExpandImageModal,
        handleSubmitPubkeyModal,
        handleOpenEditProfileModal,

        // moderation
        moderatorRole,
        moderatorVerified,
        handleOpenModerationSheet,
        handleOpenVerifyModal,
        revealedPostIdsRef,
        revealPostHandler,
        concealPostHandler,
        getProfileActivityPostIds,
        reportsSeenHandler,
    };

    return (
        <div className={`flex ${isConversationPage ? 'min-h-dvh' : 'min-h-screen'} w-full justify-center`}>
            <header className="hidden flex-none sm:block">
                <div className="sticky top-0 flex h-dvh w-[88px] flex-col overflow-y-auto overscroll-contain no-scrollbar px-2 xl:w-[275px] xl:px-3">
                    <Link to="/" aria-label="Idena Social" title="Idena Social" onClick={scrollToTop} className="mt-0.5 flex justify-center xl:justify-start">
                        <span className="flex h-16 items-center gap-3 px-2.5 short:h-12 xl:pr-5">
                            <span className="size-11 short:size-9 flex-none overflow-hidden rounded-full"><img className="size-full" src={IdenaLogo} alt="" /></span>
                            <span className="hidden text-[26px]/8 font-extrabold xl:inline">Idena Social</span>
                        </span>
                    </Link>
                    <MenuComponent postersAddress={postersAddress} unreadPostActivities={unreadPostActivities} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="sidebar" />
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
                    <footer className="mt-auto flex justify-center py-3 text-center text-[13px]/4 border-t border-line text-ink-muted xl:justify-start xl:px-4 xl:text-left">
                        <a className="flex flex-col items-center gap-1 hover:underline xl:flex-row xl:gap-1.5" href={termsOfServiceUrl} target="_blank" rel="noopener noreferrer">
                            <DocumentIcon className="size-4 flex-none" />
                            Terms of Service
                        </a>
                    </footer>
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
                        <span className="text-[19px] font-extrabold">Idena Social</span>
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
                {!['/settings'].includes(pathname) && <div>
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
                <MenuComponent postersAddress={postersAddress} unreadPostActivities={unreadPostActivities} unreadMessages={unreadMessages} showModeration={showModeration} newReportGroups={newReportGroups} variant="bottom" />
            </div>
            <ScrollToTopButtonComponent variant="fab" className="fixed right-4 bottom-[calc(69px+env(safe-area-inset-bottom))] z-30 sm:bottom-6 lg:hidden" />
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
                    {modalOpen === 'sendTip' && <ModalSendTipComponent modalSendTipRef={modalSendTipRef} idenaWalletBalance={idenaWalletBalance} submitSendTipHandler={submitSendTipHandler} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'addMedia' && <ModalAddMediaComponent modalAddMediaRef={modalAddMediaRef} freeSlots={getFreeMediaSlots(modalAddMediaRef.current)} addMediaHandler={addMediaHandler} rpcClient={rpcClientRef.current!} postersAddress={postersAddress} makePostsWith={makePostsWith} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcMakePost' && <ModalRpcMakePostComponent modalRpcMakePostRef={modalRpcMakePostRef} estimatePostCostHandler={estimatePostCostHandler} submitPostHandler={submitPostHandler} postersAddress={postersAddress} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'rpcSendMessage' && <ModalRpcSendMessageComponent modalRpcSendMessageRef={modalRpcSendMessageRef} submitMessageHandler={submitMessageHandler} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'expandImage' && <ModalExpandImageComponent modalExpandImageRef={modalExpandImageRef} />}
                    {modalOpen === 'submitPubkey' && <ModalSubmitPubkeyComponent modalSubmitPubkeyRef={modalSubmitPubkeyRef} postersRef={postersRef} closeModal={() => setModalOpen('')} />}
                    {modalOpen === 'moderation' && <ModalModerationComponent
                        request={modalModerationRef.current}
                        rpcClient={rpcClientRef.current!}
                        postersAddress={postersAddress}
                        makePostsWith={makePostsWith}
                        useIndexer={findPostsWithRef.current === 'indexer-api'}
                        indexerApiUrlRef={indexerApiUrlRef}
                        postersRef={postersRef}
                        postsRef={postsRef}
                        profileActivityPostIds={getProfileActivityPostIds}
                        moderatorRole={moderatorRole}
                        sendModerationCallHandler={sendModerationCallHandler}
                        moderationChangedHandler={moderationChangedHandler}
                        closeModal={closeModal}
                        lockModal={(locked) => {
                            modalLockedRef.current = locked;
                        }}
                    />}
                    {modalOpen === 'verifyModerator' && <ModalVerifyModeratorComponent
                        rpcClient={rpcClientRef.current!}
                        postersAddress={postersAddress}
                        makePostsWith={makePostsWith}
                        webAppUrl={webAppUrl}
                        callbackUrl={callbackUrl}
                        indexerApiUrlRef={indexerApiUrlRef}
                        verifiedHandler={() => {
                            witnessVerifiedRef.current = true;
                            forceUpdate();
                        }}
                        closeModal={() => setModalOpen('')}
                    />}
                    {modalOpen === 'editProfile' && <ModalEditProfileComponent rpcClient={rpcClientRef.current!} postersAddress={postersAddress} makePostsWith={makePostsWith} sendProfileCallHandler={sendProfileCallHandler} profileUpdatedHandler={profileUpdatedHandler} />}
                </Modal>
            </div>
        </div>
    );
};

export default App;
