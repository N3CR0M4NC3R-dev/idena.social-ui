import Decimal from "decimal.js";
import imageType from 'image-type';
import isSvg from 'is-svg';
import { cleanDisplayText, encryptAESGCM, fileToDataUrl, getBase64FromDataUrl, getMakePostTransactionPayload, getSendMessageTransactionPayload, hex2str, isValidAddress, sanitizeStr, decryptAESGCM, extractSenderInfoFromRawTx, extractPubkeyAddressFromPrivateKey, str2bytes } from "./utils";
import { BlockBody, CallContractAttachment, contractArgumentFormat, hexToUint8Array, publicKeyToAddress, toHexString, transactionType } from "idena-sdk-js-lite";
// Inlined as a data URL: it stands in for media that failed to load, often because the network is down, so it must load without it.
import ErrorLoadingMedia from '../assets/error-loading-media.png?inline';
import { cachePoster, completePoster, isPosterMissingOrStale, noteIncompletePoster, notePosterLookup } from "./postersStore";
import { cachePost } from "./postsStore";
import { cacheAnyMessage } from "./messagesStore";
import type { PostMediaAttachment } from '../App.exports';
import { isAddressBanned } from "./moderation";
import { getFallbackMaxFee, getMaxFeeFromReceipt, sendNodeCall, sendSignedCall, sendViaIdenaApp, type CallContractArg, type CallReceipt, type SentTx, type TxSigner, type UnlockKey } from "./signedTx";
import { readRawTxPayload, readRpcTxPayload, tipToBaseUnits, type PayloadExpectation } from "./contract";
import { decrypt, encrypt } from "./ecies";
import { encodePrivateMessage, encodePublicMessage, type MessageBody, type MessageKind } from "./messageFormat";
import { ERROR_LOADING_MEDIA_FILE_NAME, getAvMediaType, getMediaKind, sniffMediaFormat, splitPostMedia, withoutMediaDetails } from "./media";
import { findUnsentFile, keepUnsentFile, type UnsentFile } from "./unsentFiles";

export const supportedImageTypes = ['image/apng', 'image/avif', 'image/gif', 'image/jpeg', 'image/png', 'image/svg+xml', 'image/webp'];
const supportedVideoAndSoundTypes = ['video/mp4', 'video/webm', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/webm'];
export const mediaInputAccept = [...supportedImageTypes, ...supportedVideoAndSoundTypes, '.mp4', '.webm', '.mp3', '.m4a', '.ogg', '.oga', '.opus'].join(',');

export const identityStateConversion: Record<number, string> = {
    0: 'Undefined',
    1: 'Invite',
    2: 'Candidate',
    3: 'Verified',
    4: 'Suspended',
    5: 'Killed',
    6: 'Zombie',
    7: 'Newbie',
    8: 'Human',
};

export type Post = {
    timestamp: number,
    postId: string,
    poster: string,
    posterDetails_atTimeOfPost: { stake: number, state: string, age: number },
    channelId: string,
    channelPostId: string,
    message: string,
    messageResolved: boolean,
    // As the contract emits them: each media and each type joined with commas (see splitPostMedia).
    media: string,
    mediaType?: string,
    mediaResolved: boolean,
    mediaItems?: MediaItem[],
    txHash: string,
    replyToPostId: string,
    postLevel: 'Post' | 'Reply' | 'Comment',
    isLike: boolean,
    orphaned: boolean,
    // By its author: its content is gone; its replies stay, under a placeholder.
    deleted?: boolean,
    // Hidden or deleted when scanned: its text and media are fetched from its payload when it shows.
    payloadPending?: boolean,
    // The accounts it lists as tagged: what counts is its text (getTagStatus in userTags.ts).
    tags?: string[],
};
// cid is empty for media stored in the post itself.
export type MediaItem = { file: File, cid: string };
export type Message = {
    timestamp: number,
    txHash: string,
    messageId: string,
    sender: string,
    participants: string[], // includes sender
    conversationKey: string,
    channelId: string,
    message: string,
    messageResolved: boolean,
    media: string,
    mediaType?: string,
    mediaResolved: boolean,
    replyToMessageId: string,
    image?: File,
    video?: File,
    audio?: File,
    cid?: string,
    tags: string[],
    textPassword: string,
    mediaPassword: string,
    sendersDetails_atTimeOfMessage:  { stake: number, state: string, age: number },
    isLike: boolean,
    orphaned: boolean,
    kind: MessageKind,
};

// incomplete: part of the last lookup failed, so it's looked up again sooner (isPosterMissingOrStale).
// pictureUnavailable: the profile picture couldn't be read, and no earlier lookup read it (completePoster).
export type Poster = { address: string, stake: string, age: number, pubkey: string, state: string, name?: string, bio?: string, picture?: File | null, robohash1?: File, robohash5?: File, fetchedAt: number, incomplete?: boolean, pictureUnavailable?: boolean };
// A poster as looked up: a part that failed to load is undefined.
export type FetchedPoster = Omit<Poster, 'state' | 'age' | 'incomplete' | 'pictureUnavailable'> & { state?: string, age?: number };
// amount and leftoverAmount in base units. leftoverAmount: what was sent beyond the tip, which stays in the contract.
export type Tip = { postId: string, txHash: string, timestamp: number, tipper: string, tipperDetails_atTimeOfTip: { stake: number, state: string, age: number }, amount: number, leftoverAmount: number };
export type PostTips = { postId: string, totalAmount: number, tips: string[] };

export type NodeDetails = { idenaNodeUrl: string, idenaNodeApiKey: string };

export const getRpcClient = (nodeDetails: NodeDetails, setNodeAvailable: React.Dispatch<React.SetStateAction<boolean>>) =>
    async (method: string, params: any[], skipStateUpdate?: boolean) => {
        try {
            const response = await fetch(nodeDetails.idenaNodeUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    'method': method,
                    'params': params,
                    'id': 1,
                    'key': nodeDetails.idenaNodeApiKey
                }),
            });
            if (!response.ok) {
                throw new Error(`Response status: ${response.status}`);
            }

            !skipStateUpdate && setNodeAvailable(true);

            try {
                return await response.json();
            } catch (error) {
                console.error(error);
                return {};
            }
        } catch (error: unknown) {
            !skipStateUpdate && setNodeAvailable(false);
            console.error(error);
            return { error };
        }
    };
export type RpcClient = ReturnType<typeof getRpcClient>;

// The indexer (api.idena.io) counts requests per IP in fixed 30 s windows and answers 429 once over its limit, or 503 when its
// own request queue is full; neither comes with a Retry-After. So all indexer requests share this queue: at most
// INDEXER_MAX_IN_FLIGHT at a time, and a 429/503 pauses all of them, not just the one retrying, for a growing delay (the last
// spans a whole window). A request still refused after that fails with IndexerRateLimitedError.
// 6 matches the browser's per-host connection limit (the indexer only speaks HTTP/1.1): more would only wait in the browser's
// own queue, where the pause can no longer hold them back.
const INDEXER_MAX_IN_FLIGHT = 6;
const INDEXER_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

export class IndexerRateLimitedError extends Error {}

let indexerInFlight = 0;
const indexerWaiting: (() => void)[] = [];
let indexerPausedUntil = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchIndexerApi = async (url: string) => {
    if (indexerInFlight < INDEXER_MAX_IN_FLIGHT) {
        indexerInFlight++;
    } else {
        // A finishing request hands its slot straight to the next waiting one, so the count stays as is.
        await new Promise<void>((resolve) => indexerWaiting.push(resolve));
    }

    try {
        for (let attempt = 0; ; attempt++) {
            while (indexerPausedUntil > Date.now()) {
                await sleep(indexerPausedUntil - Date.now());
            }

            const response = await fetch(url);

            if (response.status === 429 || response.status === 503) {
                if (attempt === INDEXER_RETRY_DELAYS_MS.length) {
                    throw new IndexerRateLimitedError(`Response status: ${response.status}`);
                }
                indexerPausedUntil = Math.max(indexerPausedUntil, Date.now() + INDEXER_RETRY_DELAYS_MS[attempt]);
                continue;
            }

            if (!response.ok) {
                throw new Error(`Response status: ${response.status}`);
            }

            return await response.json();
        }
    } finally {
        const next = indexerWaiting.shift();
        if (next) {
            next();
        } else {
            indexerInFlight--;
        }
    }
};

export const getPastTxsWithIdenaIndexerApi = async (indexerApiUrl: string, contractAddress: string, limit: number, continuationToken?: string) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
            ...(continuationToken && { continuationToken }),
        });

        const path = `api/Contract/${contractAddress}/BalanceUpdates`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getLastBlockWithIdenaIndexerApi = async (indexerApiUrl: string) => {
    try {
        const path = `/api/Block/Last`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getBlockAtWithIdenaIndexerApi = async (indexerApiUrl: string, blockHeight: number) => {
    try {
        const path = `api/Block/${blockHeight}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getblockTxsWithIdenaIndexerApi = async (indexerApiUrl: string, blockHeight: number) => {
    try {
        const limit = 100;
        let continuationToken = '';

        let transactions: any[] = [];

        do {
            const params = new URLSearchParams({
                limit: limit.toString(),
                ...(continuationToken && { continuationToken }),
            });

            const path = `api/Block/${blockHeight}/Txs`;

            const responseBody = await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);

            transactions = responseBody.result ? [ ...transactions, ...responseBody.result ] : transactions;

            continuationToken = responseBody.continuationToken ?? '';

        } while (continuationToken);

        return { result: transactions };
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getTxEventsWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string, limit: number) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
        });

        const path = `api/Transaction/${txHash}/Events`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getAddressTxsWithIdenaIndexerApi = async (indexerApiUrl: string, address: string, limit: number, continuationToken?: string) => {
    try {
        const params = new URLSearchParams({
            limit: limit.toString(),
            ...(continuationToken && { continuationToken }),
        });

        const path = `api/Address/${address}/Txs`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}?${params}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getRawTxWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string) => {
    try {
        const path = `api/Transaction/${txHash}/Raw`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getTxWithIdenaIndexerApi = async (indexerApiUrl: string, txHash: string) => {
    try {
        const path = `api/Transaction/${txHash}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

// An error the indexer answered with, rather than a failed request (thrown, so an Error).
const isIndexerNoDataFound = (error: unknown) =>
    !!error && !(error instanceof Error) && (error as { message?: unknown }).message === 'no data found';

export const getAddressWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Address/${posterAddress}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getIdentityWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Identity/${posterAddress}`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getIdentityAgeWithIndexerApi = async (indexerApiUrl: string, posterAddress: string) => {
    try {
        const path = `api/Identity/${posterAddress}/Age`;

        return await fetchIndexerApi(`${indexerApiUrl}/${path}`);
    } catch (error: unknown) {
        console.error(error);
        return { error };
    }
};

export const getChildPostIds = (parentId: string, postsTreeRef: Record<string, string>) => {
    const childPostIds = [];
    let childPostId;
    let index = 0;

    do {
        childPostId = postsTreeRef[`${parentId}-${index}`];
        childPostId && (childPostIds.push(childPostId));
        index++;
    } while (childPostId);

    return childPostIds;
};

// Shown for a text that couldn't be read from IPFS.
export const TEXT_NOT_LOADED = 'Issue loading message from IPFS';

export type MessagePromise = Promise<{ id: string, message: string }>;
export const getMessage = async (id: string, message: string, rpcClient: RpcClient, textPassword?: string): MessagePromise => {
    if (message.startsWith('ipfs://')) {
        const cid = message.split('ipfs://')[1];
        const { result: getCidResult } = await rpcClient('ipfs_get', [cid], true);

        if (!getCidResult) {
            message = TEXT_NOT_LOADED;
            return { id, message };
        }

        if (textPassword) {
            // @ts-ignore: Uint8Array.fromBase64 not recognized yet
            const keyData = Uint8Array.fromBase64(textPassword);
            message = sanitizeStr(hex2str(await decryptAESGCM(getCidResult, keyData)));
        } else {
            message = sanitizeStr(hex2str(getCidResult));
        }
    }

    return { id, message };
};

type MediaFiles = { image: File | undefined, video: File | undefined, audio: File | undefined };

export type MediaPromise = Promise<MediaFiles & { id: string, cid: string }>;
export const getMedia = async (id: string, media: string, mediaType: string | undefined, rpcClient: RpcClient, mediaPassword?: string): MediaPromise => {
    let cid = '';
    let bytes: Uint8Array;

    if (media.startsWith('ipfs://')) {
        cid = media.split('ipfs://')[1];
        const { result: getCidResult } = await rpcClient('ipfs_get', [cid], true);

        if (!getCidResult) {
            return { id, image: await getErrorLoadingMediaFile(), video: undefined, audio: undefined, cid };
        }

        if (mediaPassword) {
            // @ts-ignore: Uint8Array.fromBase64 not recognized yet
            const keyData = Uint8Array.fromBase64(mediaPassword);
            bytes = hexToUint8Array(await decryptAESGCM(getCidResult, keyData));
        } else {
            bytes = hexToUint8Array(getCidResult);
        }
    } else {
        // @ts-ignore: Uint8Array.fromBase64 not recognized yet
        bytes = Uint8Array.fromBase64(media);
    }

    return { id, ...await getMediaFromBytes(bytes, mediaType ?? ''), cid };
};

export type PostMediaPromise = Promise<{ id: string, mediaItems: MediaItem[] }>;
export const getPostMedia = async (id: string, media: string, mediaType: string | undefined, rpcClient: RpcClient): PostMediaPromise => {
    const mediaItems = await Promise.all(splitPostMedia(media, mediaType).map(async (item) => {
        try {
            const resolved = await getMedia(id, item.media, item.mediaType, rpcClient);
            return { file: getMediaFile(resolved) ?? await getErrorLoadingMediaFile(), cid: resolved.cid };
        } catch {
            // e.g. inline media that isn't base64
            return { file: await getErrorLoadingMediaFile(), cid: item.media.startsWith('ipfs://') ? item.media.split('ipfs://')[1] : '' };
        }
    }));

    return { id, mediaItems };
};

const getMediaFromBytes = async (bytes: Uint8Array, mediaType: string): Promise<MediaFiles> => {
    const media: MediaFiles = { image: undefined, video: undefined, audio: undefined };
    const bytesCopy = new Uint8Array(bytes);

    const imageType = await getImageTypeFromBuffer(bytes);

    if (imageType && supportedImageTypes.includes(imageType)) {
        const file = new File([bytesCopy], '', { type: imageType });

        media.image = await isValidImageFileCheck(file) ? file : await getErrorLoadingMediaFile();
        return media;
    }

    const avType = !imageType && getAvMediaType(sniffMediaFormat(bytes), getMediaKind(mediaType) === 'audio');

    if (avType) {
        media[getMediaKind(avType) === 'video' ? 'video' : 'audio'] = new File([bytesCopy], '', { type: avType });
        return media;
    }

    media.image = await getErrorLoadingMediaFile();
    return media;
};

const getImageTypeFromBuffer = async (bytes: Uint8Array) => {
    const imageTypeResult = await imageType(bytes);

    if (imageTypeResult) {
        return imageTypeResult.mime;
    }

    if (getAvMediaType(sniffMediaFormat(bytes), false)) {
        return;
    }

    const svgString = new TextDecoder().decode(bytes);
    const isSvgResult = isSvg(svgString);

    if (isSvgResult) {
        return 'image/svg+xml';
    }

    return;
};

const isValidImageUrlCheck = (url: string, wait = 10000): Promise<boolean> => {
    return new Promise((resolve) => {
        const img = new Image();

        const process = (validImageUrl: boolean) => {
            clearTimeout(timer);

            img.onload = null;
            img.onerror = null;

            resolve(validImageUrl);
        };

        const timer = setTimeout(() => {
            img.onload = null;
            img.onerror = null;
            // removing src aborts the in-flight image request
            img.removeAttribute('src');
            process(false);
        }, wait);

        img.onload = () => process(true);

        img.onerror = () => process(false);

        img.src = url;
    });
};

const isValidImageFileCheck = async (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    const validImage = await isValidImageUrlCheck(objectUrl);
    URL.revokeObjectURL(objectUrl);

    return validImage;
};

const hasVideoTrackCheck = (file: File, wait = 5000): Promise<boolean | undefined> => {
    return new Promise((resolve) => {
        const video = document.createElement('video');
        const objectUrl = URL.createObjectURL(file);

        const process = (hasVideoTrack: boolean | undefined) => {
            clearTimeout(timer);

            video.onloadedmetadata = null;
            video.onerror = null;
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(objectUrl);

            resolve(hasVideoTrack);
        };

        const timer = setTimeout(() => process(undefined), wait);

        video.onloadedmetadata = () => process(video.videoWidth > 0);

        video.onerror = () => process(undefined);

        video.muted = true;
        video.preload = 'metadata';
        video.src = objectUrl;
    });
};

export const prepareMediaAttachment = async (file: File, keepBytes: boolean): Promise<{ file: File } | { error: string }> => {
    const pickedBytes = new Uint8Array(await file.arrayBuffer());

    const imageType = await getImageTypeFromBuffer(pickedBytes);
    const format = sniffMediaFormat(pickedBytes);

    if (imageType && !supportedImageTypes.includes(imageType)) {
        return { error: 'Image format not supported. Use JPEG, PNG, GIF, WebP, AVIF or SVG.' };
    }

    if (!imageType && !getAvMediaType(format, false)) {
        return { error: 'Media format not supported. Videos can be MP4 or WebM, sounds MP3, M4A, Ogg or WebM.' };
    }

    const bytes = keepBytes ? pickedBytes : withoutMediaDetails(pickedBytes);

    if (!bytes) {
        return { error: 'This file cannot be read, so its details (place, camera, date) cannot be removed.' };
    }

    if (imageType) {
        const image = new File([bytes], file.name, { type: imageType });

        if (!await isValidImageFileCheck(image)) {
            return { error: 'This image cannot be read.' };
        }

        return { file: image };
    }

    let isAudio = true;

    if (format === 'mp4' || format === 'webm') {
        const hasVideoTrack = await hasVideoTrackCheck(file);
        isAudio = hasVideoTrack === undefined ? file.type.startsWith('audio/') : !hasVideoTrack;
    }

    return { file: new File([bytes], file.name, { type: getAvMediaType(format, isAudio)! }) };
};

export const getErrorLoadingMediaFile = async () => {
    const response = await fetch(ErrorLoadingMedia);
    const blob = await response.blob();
    const errorLoadingMediaFile = new File([blob], ERROR_LOADING_MEDIA_FILE_NAME, { type: 'image/png' });

    return errorLoadingMediaFile;
};

export const getMediaFile = (item?: Partial<MediaFiles>) => item?.image ?? item?.video ?? item?.audio;

export const hasRetryableMediaError = (item?: Pick<Message, 'media' | 'image'>) =>
    !!item?.media?.startsWith('ipfs://') && item.image?.name === ERROR_LOADING_MEDIA_FILE_NAME;

// A post whose text or media hasn't been fetched (or decoded, when inline) yet.
export const postNeedsContent = (post?: Post) => !!post?.postId && (!!post.payloadPending || (!!post.message && !post.messageResolved) || (!!post.media && !post.mediaResolved));

// Text or media stored on IPFS, fetched when the post is about to show. A post's media can be several, comma-joined.
export const isPostTextOnIpfs = (post: Post) => !!post.message?.startsWith('ipfs://');
export const isPostMediaOnIpfs = (post: Post) => !!post.media?.split(',').some((item) => item.startsWith('ipfs://'));

// Shown as loading until fetched: text only when it's on IPFS (inline text reads the same either way), any media. A
// post whose payload isn't fetched yet shows its text as loading: whether it has media isn't known yet.
export const isPostTextPending = (post: Post) => !!post.payloadPending || (isPostTextOnIpfs(post) && !post.messageResolved);
export const isPostMediaPending = (post: Post) => !!post.media && !post.mediaResolved;

export const getPostMediaItems = (post?: Post): MediaItem[] => post?.mediaItems ?? [];

// Media from IPFS that didn't load. Retry fetches all of the post's media again.
export const hasRetryablePostMediaError = (post?: Post) =>
    getPostMediaItems(post).some((item) => !!item.cid && item.file.name === ERROR_LOADING_MEDIA_FILE_NAME);

// A video among them, by the type its post gives: what didn't load can't tell. mediaItems are in splitPostMedia's order.
export const hasPostVideoError = (post: Post) => {
    const items = getPostMediaItems(post);

    return splitPostMedia(post.media ?? '', post.mediaType).some(({ mediaType }, index) =>
        getMediaKind(mediaType) === 'video' && !!items[index]?.cid && items[index].file.name === ERROR_LOADING_MEDIA_FILE_NAME);
};

export const getPlaceholderPoster = (address: string): Poster => ({ address, stake: '0', age: 0, pubkey: '', state: 'Undefined', fetchedAt: 0 });

const postersInFlight: Record<string, Promise<Poster | undefined>> = {};
export const getPosterPromise = (
    address: string,
    postersRef: React.RefObject<Record<string, Poster>>,
    useIndexer: boolean,
    rpcClient?: RpcClient,
    indexerApiUrlRef?: React.RefObject<string>,
    // Looks the poster up even if it's fresh: a retry.
    force = false,
) => {
    const inFlight = postersInFlight[address];
    if (inFlight) return inFlight;

    const poster = postersRef.current[address];
    // Both fetchers read the profile with the RPC client, which App creates after its first render: fetch on a later one.
    if (rpcClient && (force || isPosterMissingOrStale(poster))) {
        const posterPromise = ((useIndexer ? getPosterWithIndexerApi(indexerApiUrlRef!.current, address, rpcClient!) : getPosterWithRpc(rpcClient!, address)) as Promise<FetchedPoster | undefined>)
            .then((fetchedPoster) => {
                if (!fetchedPoster) return postersRef.current[address];
                const newPoster = completePoster(fetchedPoster, postersRef.current[address]);
                postersRef.current[address] = newPoster;
                cachePoster(newPoster);
                return newPoster;
            })
            .finally(() => {
                delete postersInFlight[address];
                // Not for a malformed address, which never loads.
                if (isValidAddress(address)) notePosterLookup(address, postersRef.current[address]);
            });
        postersInFlight[address] = posterPromise;
        return posterPromise;
    }
    if (poster?.incomplete) noteIncompletePoster(address);
    return poster;
};

export const getPosterWithRpc = async (rpcClient: RpcClient, posterAddress: string, skipStateUpdate?: boolean) => {
    const { result: getDnaIdentityResult, error: getDnaIdentityError } = await rpcClient('dna_identity', [posterAddress], skipStateUpdate);

    if (!skipStateUpdate && getDnaIdentityError) {
        throw 'rpc unavailable';
    }

    if (!getDnaIdentityResult) {
        return;
    }

    const { address, stake, age, pubkey, state } = getDnaIdentityResult;

    const [ robohash1, robohash5, { name, bio, picture } ] = await Promise.all([getRobohash(address, '1'), getRobohash(address, '5'), getProfileWithRpc(rpcClient, address)]);

    return { address, stake, age, pubkey, state, name, bio, picture, robohash1, robohash5, fetchedAt: Date.now() };
};

export const getPosterWithIndexerApi = async (indexerApiUrl: string, posterAddress: string, rpcClient: RpcClient) => {
    const getAddressPromise = getAddressWithIndexerApi(indexerApiUrl, posterAddress);
    const getIdentityPromise = getIdentityWithIndexerApi(indexerApiUrl, posterAddress);
    const getIdentityAgePromise = getIdentityAgeWithIndexerApi(indexerApiUrl, posterAddress);

    const resolvedPromises = await Promise.all([getAddressPromise, getIdentityPromise, getIdentityAgePromise]);

    // When rate limited, skip the poster, so it is fetched again on its next sighting, rather than looking up all its other
    // parts for nothing.
    if (resolvedPromises.some(({ error }) => error instanceof IndexerRateLimitedError)) {
        return;
    }

    // The indexer answers "no data found" for an address without a transaction yet, as a new account's: it gets a poster
    // with no stake, as dna_identity gives one. A malformed address gets the same answer, so its format is checked too.
    // On a failed request, skip the poster so it is fetched again on its next sighting.
    const addressNotFound = isIndexerNoDataFound(resolvedPromises[0].error) && isValidAddress(posterAddress);

    if (addressNotFound) {
        resolvedPromises[0] = { result: { address: posterAddress, stake: '0' } };
    } else if (resolvedPromises[0].error) {
        return;
    }

    // The indexer answers "no data found" for an address that has no identity. Another error leaves the state, or the
    // age (0 for no identity), unknown: undefined, which keeps what was known before (completePoster).
    if (resolvedPromises[1].error) {
        resolvedPromises[1] = { result: { state: isIndexerNoDataFound(resolvedPromises[1].error) ? 'Not validated' : undefined } };
    }

    if (resolvedPromises[2].error) {
        resolvedPromises[2] = { result: undefined };
    }

    const { result: { address: addressRaw, stake } } = resolvedPromises[0];
    const { result: { state } } = resolvedPromises[1];
    const { result: age } = resolvedPromises[2];

    const address = addressRaw.toLowerCase();

    // Without a transaction, there's none to read the pubkey from.
    const pubkey = addressNotFound ? '' : await getPubkeyWithIdenaIndexerApi(indexerApiUrl, posterAddress) ?? '';

    const [ robohash1, robohash5, { name, bio, picture } ] = await Promise.all([getRobohash(address, '1'), getRobohash(address, '5'), getProfileWithRpc(rpcClient, address)]);

    return { address, stake, age, pubkey, state, name, bio, picture, robohash1, robohash5, fetchedAt: Date.now() };
};

// idena-profile contract (github.com/truongfelix/idena-profile), mainnet. Maps keyed by address: 'a:' name, 'b:' bio,
// 'p:' picture ("ipfs://<cid>"). Keyed by name: 'n:' the address that holds it.
export const PROFILE_CONTRACT_ADDRESS = '0xd558483330925f169bbe692d8ea15b2faa83c17f';
const PROFILE_NAME_REGEX = /^[a-z0-9_]{3,20}$/;
export const isProfileName = (name: string) => PROFILE_NAME_REGEX.test(name);
const PROFILE_BIO_MAX_LENGTH = 160;
const PROFILE_BIO_MAX_LINE_BREAKS = 4;
const PROFILE_PICTURE_MAX_BYTES = 32 * 1024;
const PROFILE_PICTURE_MAX_SIDE = 256;

// Returns '' when unset (the node answers "data is nil"), and undefined when the read failed.
const tryReadProfileMapWithRpc = async (rpcClient: RpcClient, map: string, addressOrName: string) => {
    const key = toHexString(new TextEncoder().encode(addressOrName.toLowerCase()), true);
    const { result, error } = await rpcClient('contract_readMap', [PROFILE_CONTRACT_ADDRESS, map, key, 'string'], true);

    if (typeof result === 'string') return result;
    return error?.message === 'data is nil' ? '' : undefined;
};

// Returns '' when unset and on a failed read.
export const readProfileMapWithRpc = async (rpcClient: RpcClient, map: string, address: string) =>
    (await tryReadProfileMapWithRpc(rpcClient, map, address)) ?? '';

// The address that holds a name: '' when nobody does, and undefined when it couldn't be read.
export const getNameHolderWithRpc = async (rpcClient: RpcClient, name: string) => {
    if (!isProfileName(name)) return '';

    const holder = await tryReadProfileMapWithRpc(rpcClient, 'n:', name);
    return holder === undefined || isValidAddress(holder) ? holder : '';
};

// Names that start with prefix, in alphabetical order, with the addresses that hold them: the node goes through the map
// in the order of its keys, from the one given on. Empty when it couldn't be read, as from a node without this method.
export const findNamesWithRpc = async (rpcClient: RpcClient, prefix: string, limit: number): Promise<{ name: string, address: string }[]> => {
    const startKey = toHexString(new TextEncoder().encode(`n:${prefix}`), true);
    const { result } = await rpcClient('contract_iterateMap', [PROFILE_CONTRACT_ADDRESS, 'n:', startKey, 'string', 'string', limit], true);
    const items: { key?: unknown, value?: unknown }[] = Array.isArray(result?.items) ? result.items : [];

    return items.flatMap(({ key: name, value: address }) =>
        typeof name === 'string' && isProfileName(name) && name.startsWith(prefix) && typeof address === 'string' && isValidAddress(address)
            ? [{ name, address: address.toLowerCase() }]
            : []);
};

// A part that couldn't be read is undefined, so that the poster lookup keeps what it knew before (completePoster).
export const getProfileTextWithRpc = async (rpcClient: RpcClient, address: string) => {
    const [ name, bio, pictureUrl ] = await Promise.all([
        tryReadProfileMapWithRpc(rpcClient, 'a:', address),
        tryReadProfileMapWithRpc(rpcClient, 'b:', address),
        tryReadProfileMapWithRpc(rpcClient, 'p:', address),
    ]);

    return {
        // Tested apart: the regex would accept the string "undefined".
        name: name === undefined ? undefined : isProfileName(name) ? name : '',
        bio: bio === undefined ? undefined : cleanBio(bio),
        pictureUrl,
    };
};

export const getProfileWithRpc = async (rpcClient: RpcClient, address: string) => {
    const { name, bio, pictureUrl } = await getProfileTextWithRpc(rpcClient, address);
    // A banned account's picture isn't downloaded: null, as for no picture. After the ban, the poster TTL fetches it.
    const picture = isAddressBanned(address) ? null
        : pictureUrl === undefined ? undefined
            : await getProfilePictureWithRpc(rpcClient, pictureUrl, address);

    return { name, bio, picture };
};

// The idena-profile apps store a still WebP of 256x256 at most 32 KB and refuse to show a larger one. Returns null
// for no picture or one that breaks those rules, and undefined when it couldn't be fetched: the node answers "timeout
// while reading data from ipfs" after about 30 s when it can't find the file, which can be passing.
export const getProfilePictureWithRpc = async (rpcClient: RpcClient, pictureUrl: string, address: string): Promise<File | null | undefined> => {
    if (!pictureUrl.startsWith('ipfs://')) return null;

    const { result } = await rpcClient('ipfs_get', [pictureUrl.slice('ipfs://'.length)], true);
    if (typeof result !== 'string') return undefined;
    if (result.length > 2 + 2 * PROFILE_PICTURE_MAX_BYTES) return null;

    const bytes = hexToUint8Array(result);
    const size = getStillWebpSize(bytes);
    if (!size || size.width > PROFILE_PICTURE_MAX_SIDE || size.height > PROFILE_PICTURE_MAX_SIDE) return null;

    return new File([new Uint8Array(bytes)], `picture-${address}`, { type: 'image/webp' });
};

// Reads a WebP's size from its header without decoding it: a tiny WebP can declare a huge canvas, and decoding that
// can exhaust the browser's memory. Returns undefined for anything that isn't a still WebP.
const getStillWebpSize = (bytes: Uint8Array) => {
    const fourCC = (start: number) => String.fromCharCode(...bytes.subarray(start, start + 4));
    if (bytes.length < 30 || fourCC(0) !== 'RIFF' || fourCC(8) !== 'WEBP') return;

    switch (fourCC(12)) {
    case 'VP8X': // extended: 24-bit canvas width - 1 and height - 1; flag 0x02 = animated
        if (bytes[20] & 0x02) return;
        return { width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16), height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16) };
    case 'VP8L': { // lossless: signature 0x2f, then 14-bit width - 1 and height - 1
        if (bytes[20] !== 0x2f) return;
        const bits = bytes[21] | bytes[22] << 8 | bytes[23] << 16 | bytes[24] << 24;
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    case 'VP8 ': // lossy: start code 9d 01 2a, then 14-bit width and height
        if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return;
        return { width: (bytes[26] | bytes[27] << 8) & 0x3fff, height: (bytes[28] | bytes[29] << 8) & 0x3fff };
    }
};

// The contract caps bios at 160 characters; capping again guards against a misbehaving node. Line breaks past the
// first 4 become spaces, so a bio of short lines can't push the profile page down.
const cleanBio = (bio: string) => {
    let lineBreaks = 0;
    return cleanDisplayText(bio.slice(0, PROFILE_BIO_MAX_LENGTH)).trim()
        .replace(/\r?\n/g, (lineBreak) => ++lineBreaks <= PROFILE_BIO_MAX_LINE_BREAKS ? lineBreak : ' ');
};

// robohash.org draws an address's image when it's first asked for, which takes up to about 10 s. A poster shows once all
// its parts are in, so a request that hangs is given up, to be tried again with the poster.
const ROBOHASH_TIMEOUT_MS = 20_000;

export const getRobohash = async (address: string, setNumber: string) => {
    try {
        const profilePicResponse = await fetch(`https://robohash.org/${address}?set=set${setNumber}`, { signal: AbortSignal.timeout(ROBOHASH_TIMEOUT_MS) });

        if (!profilePicResponse.ok) {
            return undefined;
        }

        const blob = await profilePicResponse.blob();

        return new File([blob], `robohash${setNumber}-${address}`, { type: blob.type });
    } catch {
        return undefined;
    }
};

export const saveReplyPostId = (
    newReplyPostId: string,
    replyToPostId: string,
    replyToPost: Post | Message,
    isRecurseForward: boolean,
    replyPostsTreeRef: Record<string, string>,
    forwardOrphanedReplyPostsTreeRef: Record<string, string>,
    backwardOrphanedReplyPostsTreeRef: Record<string, string>,
    newReplyPosts: Record<string, string>,
    newForwardOrphanedReplyPosts: Record<string, string>,
    newBackwardOrphanedReplyPosts: Record<string, string>,
    // Places the reply by time, rather than last: one you sent is added once it's in a block, before the scan gets to
    // those ahead of it.
    timeOf?: (replyPostId: string) => number,
) => {
    if (replyToPostId) {
        if (!replyToPost || replyToPost.orphaned) {
            if (isRecurseForward) {
                const childPostIds = getChildPostIds(replyToPostId, forwardOrphanedReplyPostsTreeRef);
                newForwardOrphanedReplyPosts[`${replyToPostId}-${childPostIds.length}`] = newReplyPostId;
            } else {
                const childPostIds = getChildPostIds(replyToPostId, backwardOrphanedReplyPostsTreeRef);
                newBackwardOrphanedReplyPosts[`${replyToPostId}-${childPostIds.length}`] = newReplyPostId;
            }
        } else {
            const childPostIds = getChildPostIds(replyToPostId, replyPostsTreeRef);
            let index = childPostIds.length;

            for (; timeOf && index > 0 && timeOf(childPostIds[index - 1]) > timeOf(newReplyPostId); index--) {
                newReplyPosts[`${replyToPostId}-${index}`] = childPostIds[index - 1];
            }

            newReplyPosts[`${replyToPostId}-${index}`] = newReplyPostId;
        }
    }
};

export const deOrphanReplyPosts = (
    parentId: string,
    parentPost: Post | Message,
    forwardOrphanedReplyPostsTreeRef: Record<string, string>,
    backwardOrphanedReplyPostsTreeRef: Record<string, string>,
    postsRef: Record<string, Post> | Record<string, Message>,
    newForwardOrphanedReplyPosts: Record<string, string>,
    newBackwardOrphanedReplyPosts: Record<string, string>,
    newDeOrphanedReplyPosts: Record<string, string>,
    newPosts: Record<string, Post> | Record<string, Message>,
) => {
    const newForwardDeOrphanedIds = getChildPostIds(parentId, forwardOrphanedReplyPostsTreeRef).map((deOrphanedId, index) => ({ recurseForward: true, oldKey: `${parentId}-${index}`, deOrphanedId }));
    const newBackwardDeOrphanedIds = getChildPostIds(parentId, backwardOrphanedReplyPostsTreeRef).map((deOrphanedId, index) => ({ recurseForward: false, oldKey: `${parentId}-${index}`, deOrphanedId }));

    const childDetailsOrdered = [ ...newForwardDeOrphanedIds.reverse(), ...newBackwardDeOrphanedIds ];

    for (let index = 0; index < childDetailsOrdered.length; index++) {
        const newKey = `${parentId}-${index}`;
        const childDetails = childDetailsOrdered[index];

        if (childDetails.recurseForward) {
            newForwardOrphanedReplyPosts[childDetails.oldKey] = '';
        } else {
            newBackwardOrphanedReplyPosts[childDetails.oldKey] = '';
        }

        if (parentPost.isLike) {
            newPosts[childDetails.deOrphanedId] = undefined as unknown as (Post | Message);
            continue;
        }

        newDeOrphanedReplyPosts[newKey] = childDetails.deOrphanedId;
        newPosts[childDetails.deOrphanedId] = { ...postsRef[childDetails.deOrphanedId], orphaned: false };
    }
};

export const submitPost = async (
    postersAddress: string,
    contractAddress: string,
    makePostMethod: string,
    inputPost: string,
    media: string[],
    mediaType: string[],
    tags: string[],
    replyToPostId: string | null,
    channelId: string | null,
    signer: TxSigner,
    rpcClient: RpcClient,
) => {
    const { txAmount, args, payload } = getMakePostTransactionPayload(makePostMethod, inputPost, replyToPostId, channelId, media, mediaType, tags);

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        makePostMethod,
        signer,
        rpcClient,
        txAmount,
        args,
        payload,
    );
};

// A tip's call, for its cost and for sending it. amount: in iDNA, as typed; exactly it is sent, in base units. Undefined
// when it isn't a valid tip.
export const getSendTipCall = (sendTipMethod: string, postId: string, amount: string) => {
    const tip = tipToBaseUnits(amount);

    if (!tip) return;

    const args = [
        {
            format: contractArgumentFormat.String,
            index: 0,
            value: JSON.stringify({ postId, tipAmount: tip.baseUnits }),
        }
    ];
    const payload = new CallContractAttachment();
    payload.setArgs(args);
    payload.method = sendTipMethod;

    return { txAmount: tip.amount, args, payload };
};

// amount: in iDNA, as typed.
export const submitSendTip = async (
    postersAddress: string,
    contractAddress: string,
    sendTipMethod: string,
    postId: string,
    amount: string,
    signer: TxSigner,
    rpcClient: RpcClient,
): Promise<SentTx> => {
    const call = getSendTipCall(sendTipMethod, postId, amount);

    if (!call) {
        return { error: 'A tip is more than 0 iDNA, with up to 18 decimal places.' };
    }

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        sendTipMethod,
        signer,
        rpcClient,
        call.txAmount,
        call.args,
        call.payload,
    );
};

export const submitMessage = async (
    postersAddress: string,
    contractAddress: string,
    sendMessageMethod: string,
    content: Uint8Array,
    signer: TxSigner,
    rpcClient: RpcClient,
) => {
    const { txAmount, args, payload } = getSendMessageTransactionPayload(sendMessageMethod, content);

    return makeCallTransaction(
        postersAddress,
        contractAddress,
        sendMessageMethod,
        signer,
        rpcClient,
        txAmount,
        args,
        payload,
    );
};

// A u64 argument as 8 little-endian bytes, in hex: the SDK's uint64 format needs Node's Buffer, which browsers lack.
export const u64Arg = (index: number, value: string): CallContractArg => {
    let remaining = BigInt(value);
    const bytes = new Uint8Array(8);

    for (let byte = 0; byte < 8; byte++) {
        bytes[byte] = Number(remaining & 0xffn);
        remaining >>= 8n;
    }

    return { format: contractArgumentFormat.Hex, index, value: toHexString(bytes, true) };
};

// A like's or unlike's call, for its cost and for sending it.
export const getLikeCall = (method: string, postId: string) => {
    const args = [u64Arg(0, postId)];
    const payload = new CallContractAttachment({ method });
    payload.setArgs(args);

    return { txAmount: new Decimal(0), args, payload };
};

export const submitLike = async (
    postersAddress: string,
    contractAddress: string,
    method: string,
    postId: string,
    signer: TxSigner,
    rpcClient: RpcClient,
) => {
    const { txAmount, args, payload } = getLikeCall(method, postId);

    return makeCallTransaction(postersAddress, contractAddress, method, signer, rpcClient, txAmount, args, payload);
};

export const submitDeletePost = async (
    postersAddress: string,
    contractAddress: string,
    method: string,
    postId: string,
    signer: TxSigner,
    rpcClient: RpcClient,
) => {
    const args = [{ format: contractArgumentFormat.String, index: 0, value: JSON.stringify({ postId }) }];
    const payload = new CallContractAttachment({ method });
    payload.setArgs(args);

    return makeCallTransaction(postersAddress, contractAddress, method, signer, rpcClient, new Decimal(0), args, payload);
};

const toPayloadError = (error: unknown) => error instanceof IndexerRateLimitedError ? 'indexer api rate limited' : 'indexer api unavailable';

// The call's arguments, or undefined when what came back isn't the expected transaction. Throws when the node or
// indexer can't be reached.
export const getPayloadWithRpc = async (rpcClient: RpcClient, expected: PayloadExpectation) => {
    const { result, error } = await rpcClient('bcn_transaction', [expected.txHash]);

    if (error) {
        throw 'rpc unavailable';
    }

    return readRpcTxPayload(result, expected);
};

export const getPayloadWithIndexerApi = async (indexerApiUrl: string, expected: PayloadExpectation) => {
    const { result, error } = await getRawTxWithIdenaIndexerApi(indexerApiUrl, expected.txHash);

    if (error) {
        throw toPayloadError(error);
    }

    return readRawTxPayload(result, expected);
};

// The indexer's copy, or the node's when the indexer's isn't the transaction: it has served a transaction's call data
// alone, for a few minutes after it was mined. Undefined when neither checks out, or the node can't be reached.
export const getPayloadWithIndexerApiOrRpc = async (indexerApiUrl: string, rpcClient: RpcClient | undefined, expected: PayloadExpectation) =>
    await getPayloadWithIndexerApi(indexerApiUrl, expected)
        ?? (rpcClient ? await getPayloadWithRpc(rpcClient, expected).catch(() => undefined) : undefined);

// The node's dry run of a contract call: about the fee it takes, and the max fee to send it with, in iDNA (see
// getMaxFeeFromReceipt). Throws with the contract's or the node's reason.
export const estimateContractCall = async (rpcClient: RpcClient, params: { from: string, contract: string, method: string, amount: number, args: CallContractArg[] }) => {
    const { result: receipt, error } = await rpcClient('contract_estimateCall', [params]) as { result?: CallReceipt, error?: { message?: string } };

    if (error || !receipt) {
        throw new Error(error?.message || 'The node could not estimate the call.');
    }

    return getMaxFeeFromReceipt(receipt);
};

// Sends a contract call: signed by your node (logged in with your node), or by this browser with the key you logged in
// with, sent through the node, or opened in the Idena Web App for you to sign (logged in with your address). An error is
// why it wasn't sent: the node's dry run refused it, or the node did, or the Web App's tab was blocked. With maybeSent,
// it may have been: the node's answer was lost, and what became of the call couldn't be found out.
export const makeCallTransaction = async (
    from: string,
    to: string,
    method: string,
    signer: TxSigner,
    rpcClient: RpcClient,
    txAmount: Decimal,
    args: CallContractArg[],
    payload: CallContractAttachment,
): Promise<SentTx> => {
    if (signer.loginMethod === 'rpc') {
        const amount = txAmount.toNumber();
        let maxFee: Decimal;

        try {
            ({ maxFee } = await estimateContractCall(rpcClient, { from, contract: to, method, amount, args }));
        } catch (error) {
            return { error: error instanceof Error ? error.message : String(error) };
        }

        return sendNodeCall(rpcClient, { from, contract: to, method, amount, args, maxFee: maxFee.toFixed() });
    }

    // Used only when the node's dry run of the signed call fails, and always for the Web App, which signs it as it is:
    // the restricted node has no contract_estimateCall, and runs an unsigned call as the zero address.
    const fields = { type: transactionType.CallContractTx, to, amount: txAmount, payload: payload.toBytes() };
    let fallbackMaxFee: Decimal;

    try {
        fallbackMaxFee = await getFallbackMaxFee(rpcClient, fields);
    } catch {
        return { error: 'The node did not answer. Please try again.' };
    }

    if (signer.loginMethod === 'address') {
        return sendViaIdenaApp(rpcClient, from, signer.webAppUrl, fields, fallbackMaxFee);
    }

    return sendSignedCall(rpcClient, from, signer.unlockKey, fields, fallbackMaxFee);
};

export const getNonceAndEpoch = async (rpcClient: RpcClient, address: string) => {
    const responses = await Promise.all([rpcClient('dna_getBalance', [address]), rpcClient('dna_epoch', [])]);

    const { result: getBalanceResult } = responses[0];
    const { result: epochResult } = responses[1];

    return { nonce: getBalanceResult.mempoolNonce + 1, epoch: epochResult.epoch as number };
};

// Adds a file to the node's IPFS, pinned, for free: only that node keeps it. Gives its IPFS url.
export const addFileToIpfs = async (rpcClient: RpcClient, bytes: Uint8Array) => {
    const { result: cid } = await rpcClient('ipfs_add', [toHexString(bytes), true], true);

    return typeof cid === 'string' && cid ? `ipfs://${cid}` : undefined;
};

// Pays a storeToIpfs transaction, signed by the node, so that nodes across the network keep a file. The node must hold
// the file: added to its IPFS, or just loaded with ipfs_get. Gives the transaction's hash, or the node's reason when it
// refuses.
export const storeCidToIpfs = async (rpcClient: RpcClient, cid: string, address: string): Promise<{ txHash?: string, error?: string }> => {
    const { nonce, epoch } = await getNonceAndEpoch(rpcClient, address);
    const { result, error } = await rpcClient('dna_storeToIpfs', [{ cid, nonce, epoch }]);

    if (result) return { txHash: typeof result === 'string' ? result : undefined };

    return { error: typeof error?.message === 'string' && error.message ? error.message : 'The node refused the transaction.' };
};

export const getNewPostLatestActivity = (
    isRecurseForward: boolean,
    newPost: Post,
    postsRef: React.RefObject<Record<string, Post>>,
    postLatestActivityRef: React.RefObject<Record<string, number>>,
) => {
    const newPostLatestActivity: Record<string, number> = {};

    if (isRecurseForward) {
        let loopPost: Post | undefined = newPost;

        while (loopPost) {
            // One you sent shows before the blocks ahead of its own are scanned: what's in those doesn't take the time back.
            newPostLatestActivity[loopPost!.postId] = Math.max(postLatestActivityRef.current[loopPost!.postId] ?? 0, newPost!.timestamp);

            const replyToPostId: string = loopPost!.replyToPostId;
            const postLevel = loopPost!.postLevel;

            if (replyToPostId) {
                loopPost = postsRef.current[replyToPostId];
            } else if (postLevel === 'Comment') {
                const discussionPostId = loopPost!.channelPostId as string;
                loopPost = postsRef.current[discussionPostId];
            } else {
                loopPost = undefined;
            }
        }
    } else {
        let newTimestamp = postLatestActivityRef.current[newPost!.postId] ?? newPost!.timestamp;
        postLatestActivityRef.current[newPost!.postId] = newTimestamp;

        const replyToPostId = newPost!.replyToPostId;
        const postLevel = newPost!.postLevel;

        if (replyToPostId) {
            newTimestamp = (postLatestActivityRef.current[replyToPostId] ?? 0) > newTimestamp ? postLatestActivityRef.current[replyToPostId] : newTimestamp;
            newPostLatestActivity[replyToPostId] = newTimestamp;
        } else if (postLevel === 'Comment') {
            const discussionPostId = newPost!.channelPostId;
            newTimestamp = (postLatestActivityRef.current[discussionPostId] ?? 0) > newTimestamp ? postLatestActivityRef.current[discussionPostId] : newTimestamp;
            newPostLatestActivity[discussionPostId] = newTimestamp;
        }
    }

    return newPostLatestActivity;
};

export const resolveNewTextForPosts = async (
    textPromises: MessagePromise[],
    postsRef: React.RefObject<Record<string, Post>>,
) => {
    const texts = await Promise.all(textPromises);
    for (let index = 0; index < texts.length; index++) {
        const { id, ...messagesPropsWithoutId } = texts[index];
        const updatedPost = { ...postsRef!.current[id], ...messagesPropsWithoutId, messageResolved: true };
        await cachePost(updatedPost as Post);
        postsRef!.current[id] = updatedPost;
    }
};

export const resolveNewTextForMessages = async (
    textPromises: MessagePromise[],
    postersAddress: string,
    unlockKey: UnlockKey | undefined,
    messagesRef: React.RefObject<Record<string, Message>>,
) => {
    const texts = await Promise.all(textPromises);
    for (let index = 0; index < texts.length; index++) {
        const { id, ...messagesPropsWithoutId } = texts[index];
        // Dropped meanwhile (a like of a like, see deOrphanReplyPosts): not brought back as a record holding only its text.
        if (!messagesRef!.current[id]) continue;
        const updatedMessage = { ...messagesRef!.current[id], ...messagesPropsWithoutId, messageResolved: true };
        await cacheAnyMessage(updatedMessage, postersAddress, unlockKey);
        messagesRef!.current[id] = updatedMessage;
    }
};

export const resolveNewMediaForPosts = async (
    mediaPromises: PostMediaPromise[],
    postsRef: React.RefObject<Record<string, Post>>,
) => {
    const media = await Promise.all(mediaPromises);
    for (let index = 0; index < media.length; index++) {
        const { id, mediaItems } = media[index];
        const updatedPost: Post = { ...postsRef!.current[id], mediaItems, mediaResolved: true };
        await cachePost(updatedPost);
        postsRef!.current[id] = updatedPost;
    }
};

export const resolveNewMediaForMessages = async (
    mediaPromises: MediaPromise[],
    postersAddress: string,
    unlockKey: UnlockKey | undefined,
    messagesRef: React.RefObject<Record<string, Message>>,
) => {
    // One message's media failing must not throw: the scan step would then leave all its messages out of their conversations.
    const settledMedia = await Promise.allSettled(mediaPromises);
    const media = settledMedia.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
    for (let index = 0; index < media.length; index++) {
        const { id, ...messagesPropsWithoutId } = media[index];
        // Dropped meanwhile (a like of a like, see deOrphanReplyPosts): not brought back as a record holding only its media.
        if (!messagesRef!.current[id]) continue;
        const updatedMessage = { ...messagesRef!.current[id], ...messagesPropsWithoutId, mediaResolved: true };
        await cacheAnyMessage(updatedMessage, postersAddress, unlockKey);
        messagesRef!.current[id] = updatedMessage;
    }
};

export const getPubkeyWithIdenaIndexerApi = async (indexerApiUrl: string, address: string) => {
    let pubkey = '';
    const limit = 100;
    let continuationToken = '';
    let txHash;

    outerLoop: do {
        const { result: getAddressTxsResult, error: getAddressTxsError, continuationToken: continuationTokenCurrent } = await getAddressTxsWithIdenaIndexerApi(indexerApiUrl, address, limit, continuationToken);
        
        if (!getAddressTxsError && getAddressTxsResult?.length) {
            for (let index = 0; index < getAddressTxsResult.length; index++) {
                const tx = getAddressTxsResult[index];
                if (tx.from.toLowerCase() === address.toLowerCase()) {
                    txHash = tx.hash;
                    break outerLoop;
                }
            }
        } else {
            break;
        }

        continuationToken = continuationTokenCurrent ?? '';

    } while (continuationToken);

    if (txHash) {
        const { result: getRawTxResult, error: getRawTxError } = await getRawTxWithIdenaIndexerApi(indexerApiUrl, txHash);

        if (!getRawTxError && getRawTxResult) {
            try {
                pubkey = extractSenderInfoFromRawTx(getRawTxResult).pubkey ?? '';
            } catch (error) {
                // do nothing
            }
        }
    }

    return pubkey;
};

// The public key that signed a transaction, from the body of its block (kept on IPFS), when it's address's key.
const getSenderPubkeyWithRpc = async (rpcClient: RpcClient, address: string, txHash: string, blockHash: string) => {
    const { result: block, error } = await rpcClient('bcn_block', [blockHash], true);
    if (error || !block?.ipfsCid || !Array.isArray(block.transactions)) return '';

    const txIndex = block.transactions.findIndex((hash: string) => hash.toLowerCase() === txHash.toLowerCase());
    if (txIndex === -1) return '';

    const { result: blockBodyData } = await rpcClient('ipfs_get', [block.ipfsCid], true);
    if (typeof blockBodyData !== 'string') return '';

    try {
        const pubkey = BlockBody.fromHex(blockBodyData).transactions[txIndex]?.senderPubKey;
        return pubkey && publicKeyToAddress(pubkey).toLowerCase() === address.toLowerCase() ? pubkey : '';
    } catch {
        return '';
    }
};

// An account's public key, from a transaction it sent: sentTxHash, one the app has seen, or else one the node lists
// for it. The default node (restricted.idena.io) doesn't list an account's transactions.
export const getPubkeyWithRpc = async (rpcClient: RpcClient, address: string, sentTxHash?: string) => {
    if (sentTxHash) {
        const { result: sentTx } = await rpcClient('bcn_transaction', [sentTxHash], true);
        const pubkey = typeof sentTx?.from === 'string' && sentTx.from.toLowerCase() === address.toLowerCase() && typeof sentTx.blockHash === 'string'
            ? await getSenderPubkeyWithRpc(rpcClient, address, sentTxHash, sentTx.blockHash)
            : '';
        if (pubkey) return pubkey;
    }

    const count = 100;
    let token;
    let txHash;
    let blockHash;

    outerLoop: do {
        const { result: getTransactionsResult, error: getTransactionsError } = await rpcClient('bcn_transactions', [{ address, count, ...(token && { token }) }], true);

        if (!getTransactionsError && getTransactionsResult?.transactions?.length) {
            for (let index = 0; index < getTransactionsResult.transactions.length; index++) {
                const tx = getTransactionsResult.transactions[index];
                if (tx.from.toLowerCase() === address.toLowerCase()) {
                    txHash = tx.hash;
                    blockHash = tx.blockHash;
                    break outerLoop;
                }
            }
        } else {
            break;
        }

        token = getTransactionsResult.token;

    } while (token);

    return txHash && blockHash ? getSenderPubkeyWithRpc(rpcClient, address, txHash, blockHash) : '';
};

// Stores a file on IPFS and gives its url, and the transaction that did, or undefined when it couldn't.
export type StoreFile = (bytes: Uint8Array) => Promise<Pick<PostMediaAttachment, 'ipfsUrl' | 'storeTxHash'> | undefined>;

type MessageBodyInput = {
    text: string,
    // A file, or media already on IPFS.
    media?: { file: File, ipfsUrl?: string },
    kind: MessageKind,
    replyToMessageId?: string,
    storeText: boolean,
    storeMedia: boolean,
    store: StoreFile,
    // What an earlier attempt to send it stored, which isn't stored again, or tried to. This attempt's are added to it.
    unsentFiles?: UnsentFile[],
};

// A message's body from its composer. Its text and media are in it, or stored on IPFS first, encrypted there unless the
// message is public. undefined when one couldn't be stored.
export const buildMessageBody = async ({ text, media, kind, replyToMessageId, storeText, storeMedia, store, unsentFiles = [] }: MessageBodyInput): Promise<MessageBody | undefined> => {
    const encrypted = kind !== 'public';

    const encryptFile = async (bytes: Uint8Array<ArrayBuffer>) => {
        const rawSecretKey = crypto.getRandomValues(new Uint8Array(32));

        // @ts-ignore: Uint8Array.toBase64 not recognized yet
        return { password: rawSecretKey.toBase64() as string, encryptedBytes: await encryptAESGCM(bytes, rawSecretKey) };
    };

    const storeFile = async (source: string | File, bytes: Uint8Array<ArrayBuffer>) => {
        const earlier = findUnsentFile(unsentFiles, source, encrypted);

        if (earlier?.ipfsUrl) return { ipfsUrl: earlier.ipfsUrl, password: earlier.password };

        const { password, encryptedBytes }: Partial<UnsentFile> = earlier ?? (encrypted ? await encryptFile(bytes) : {});
        const { ipfsUrl, storeTxHash } = await store(encryptedBytes ?? bytes) ?? {};

        keepUnsentFile(unsentFiles, ipfsUrl ? { source, ipfsUrl, storeTxHash, password } : { source, password, encryptedBytes });

        return ipfsUrl ? { ipfsUrl, password } : undefined;
    };

    const body: MessageBody = { text, replyToMessageId };

    if (storeText && text) {
        const file = await storeFile(text, new Uint8Array(str2bytes(text)));

        if (!file) return;

        body.text = file.ipfsUrl;
        body.textPassword = file.password;
    }

    if (media) {
        body.mediaType = media.file.type;

        if (media.ipfsUrl) {
            body.media = media.ipfsUrl;
        } else if (storeMedia) {
            const file = await storeFile(media.file, new Uint8Array(await media.file.arrayBuffer()));

            if (!file) return;

            body.media = file.ipfsUrl;
            body.mediaPassword = file.password;
        } else {
            body.media = getBase64FromDataUrl(await fileToDataUrl(media.file)).base64Media;
        }
    }

    return body;
};

export const buildMessageContent = async (
    kind: MessageKind,
    postersAddress: string,
    recipients: string[],
    body: MessageBody,
    unlockKey: UnlockKey,
    postersRef: React.RefObject<Record<string, Poster>>,
) => {
    const sender = postersAddress.toLowerCase();

    if (kind === 'public') {
        return encodePublicMessage([sender, ...recipients], body);
    }

    const { pubkey } = extractPubkeyAddressFromPrivateKey(await unlockKey());
    const recipientKeys = recipients.map((recipient) => {
        const recipientPubkey = postersRef.current[recipient]?.pubkey;

        if (!recipientPubkey) {
            throw new Error(`No public key for ${recipient}.`);
        }

        return { address: recipient, pubkey: recipientPubkey };
    });

    return encodePrivateMessage(kind, [{ address: sender, pubkey }, ...recipientKeys], body);
};

export const encryptTextWithPrivateKey = async (text: string, unlockKey: UnlockKey) => {
    const encodedMessage = new TextEncoder().encode(text);
    const myPrivateKey = await unlockKey();
    const { pubkey: myPubkey } = extractPubkeyAddressFromPrivateKey(myPrivateKey);
    const myEncryptedMessage = await encrypt(hexToUint8Array(myPubkey), encodedMessage);
    // @ts-ignore: Uint8Array.toBase64 not recognized yet
    return { encryptedMessage: myEncryptedMessage.toBase64(), encodedMessage };
};

export const decryptTextWithPrivateKey = async (text: string, unlockKey: UnlockKey) => {
    const myPrivateKey = await unlockKey();
    const myPrivateKeyBytes = hexToUint8Array(myPrivateKey);
    // @ts-ignore: Uint8Array.fromBase64 not recognized yet
    const encryptedMessage = Uint8Array.fromBase64(text);
    const myMessageDecrypted = await decrypt(myPrivateKeyBytes, encryptedMessage);
    return (new TextDecoder()).decode(myMessageDecrypted);
};
