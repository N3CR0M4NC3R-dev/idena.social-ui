import Decimal from "decimal.js";
import { CallContractAttachment, contractArgumentFormat, hexToUint8Array, privateKeyToPublicKey, publicKeyToAddress, toHexString, Transaction } from "idena-sdk-js-lite";
import type { NotificationItem, PostFinderTransaction, PostMediaAttachment } from "../App.exports";
import { type Post, type Poster } from "./asyncUtils";
import { MAX_POST_MEDIA_ITEMS } from "./media";
import { isAddressBanned } from "./moderation";
import { cutOutsideTag, getTagStatus, splitTags } from "./userTags";

export const likeEmoji = '❤️';
export const dnaBase = 1e18;

export function getProfileName(poster?: Poster) {
    if (poster?.address && isAddressBanned(poster.address)) return undefined;
    return poster?.name || undefined;
}

export function getDisplayAddress(address: string, poster?: Poster) {
    return getProfileName(poster) ?? `${address.slice(0, 7)}...${address.slice(-5)}`;
}

export function getDisplayAddressShort(address: string, poster?: Poster) {
    return getProfileName(poster) ?? `${address.slice(0, 5)}...${address.slice(-3)}`;
}

export function getDisplayAddressVeryShort(address: string, poster?: Poster) {
    return getProfileName(poster) ?? `${address.slice(0, 4)}...${address.slice(-2)}`;
}

// A tag as shown: "@name", or "@" and the short address.
export const getDisplayTag = (address: string, poster?: Poster) => `@${getDisplayAddressShort(address, poster)}`;

// A text with its tags as shown, where they aren't links.
export const getTextWithDisplayTags = (text: string, posters: Record<string, Poster> = {}) =>
    splitTags(text).map((part) => part.address ? getDisplayTag(part.address, posters[part.address]) : part.text).join('');

export function getDisplayDateTime(timestamp: number) {
    const datePost = new Date(timestamp * 1000);
    const dateToday = new Date();
    const dateYesterday = new Date(dateToday.getTime() - 24 * 60 * 60 * 1000);
    const postLocaleDateString = datePost.toLocaleDateString('en-GB');
    const displayDate = postLocaleDateString === dateToday.toLocaleDateString('en-GB') ? 'Today' : postLocaleDateString === dateYesterday.toLocaleDateString('en-GB') ? 'Yesterday' : postLocaleDateString;
    const postLocaleTimeString = datePost.toLocaleTimeString(['en-US'], { hour: '2-digit', minute: '2-digit'});
    const displayTime = postLocaleTimeString.replace(/^0+/, '');

    return { displayDate, displayTime };
}

export function getDisplayTimeAgo(timestamp: number) {
    const datePost = new Date(timestamp * 1000);
    const dateNow = new Date();
    const secondsAgo = Math.max(0, Math.floor((dateNow.getTime() - datePost.getTime()) / 1000));

    if (secondsAgo < 60) return `${secondsAgo}s`;
    if (secondsAgo < 60 * 60) return `${Math.floor(secondsAgo / 60)}m`;
    if (secondsAgo < 24 * 60 * 60) return `${Math.floor(secondsAgo / (60 * 60))}h`;

    const sameYear = datePost.getFullYear() === dateNow.getFullYear();
    return datePost.toLocaleDateString('en-US', sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export function getDisplayFullDate(timestamp: number) {
    return new Date(timestamp * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const STACKED_MARKS_REGEX = /(\p{M}{4})\p{M}+/gu;
const BLANK_LINES_REGEX = /(\r?\n)(?:[^\S\r\n]*\r?\n){2,}/g;

// Stops untrusted text from breaking the layout. Keeps at most 4 combining marks in a row: stops "zalgo" text, which
// stacks marks far above and below the line, and is enough for real scripts (Vietnamese, Thai, Hindi, Hebrew).
// Collapses 2+ blank lines into one, keeping the text's own line break (\r\n or \n) for getMessageLines.
export function cleanDisplayText(text: string) {
    return text.replace(STACKED_MARKS_REGEX, '$1').replace(BLANK_LINES_REGEX, '$1$1');
}

export function getMessageLines(message?: string, calculateViewMoreIndex = false, maxLines = 10) {
    const limit = 30;

    if (!message) {
        return { messageLines: [''] };
    }

    message = cleanDisplayText(message);

    let messageLines = message.split(/\r\n/g, limit);
    if (messageLines.length === 1) {
        messageLines = message.split(/\n/g, limit);
    }

    if (!calculateViewMoreIndex) {
        return { messageLines };
    }

    const charsPerLine = 65;
    let accLines = 0;
    let index = 0;
    let textOverflows = false;
    let truncatedMessageLines: string[] = [];

    for (; index < messageLines.length; index++) {
        const messageLineItem = messageLines[index];
        const isLastIteration = index === messageLines.length - 1;
        const messagelineLength = messageLineItem.length;
        const addedLinesFloat = messagelineLength / charsPerLine;
        const addedLines = isLastIteration ? addedLinesFloat : Math.ceil(addedLinesFloat);

        accLines += addedLines;

        if (accLines >= maxLines) {
            const overflowChars = Math.floor((accLines - maxLines) * charsPerLine);
            truncatedMessageLines = messageLines.slice(0, index);

            const lastLineLength = cutOutsideTag(messageLineItem, messageLineItem.length - overflowChars);
            let lastLine = overflowChars === 0 ? messageLineItem : messageLineItem.slice(0, lastLineLength);
            
            if (overflowChars !== 0 && messageLineItem.charAt(lastLineLength - 1) !== ' ' && messageLineItem.charAt(lastLineLength) !== ' ') {
                lastLine += '...';
            }

            truncatedMessageLines.push(lastLine);
            textOverflows = true;
            break;
        }
    }

    return { messageLines, textOverflows, truncatedMessageLines };
}

export function calculateMaxFee(maxFeeResult: string, inputPostLength: number) {
    const perCharMaxFeeDivisor = 200;
    const maxFeeResultMultiplier = 2;
    const totalMaxFeeMultiplier = 10;

    const maxFeeDecimal = new Decimal(maxFeeResult).mul(maxFeeResultMultiplier).div(new Decimal(dnaBase));
    const additionalPerCharFee = maxFeeDecimal.div(perCharMaxFeeDivisor).mul(inputPostLength);
    const maxFeeCalculated = maxFeeDecimal.add(additionalPerCharFee).mul(totalMaxFeeMultiplier);
    const maxFeeCalculatedDna = maxFeeCalculated.mul(new Decimal(dnaBase));

    return { maxFeeDecimal: maxFeeCalculated.toString(), maxFeeDna: maxFeeCalculatedDna.toString() };
}

export function dna2num(dna: string | number) {
    return Number((new Decimal(dna).div(new Decimal(dnaBase))).toString());
}

export function numStr2dnaStr(num: string) {
    return (new Decimal(num).mul(new Decimal(dnaBase))).toString();
}

export function hex2str(hex: string) {
    return new TextDecoder().decode(hexToUint8Array(hex));
}

export function str2bytes(str: string) {
    return new TextEncoder().encode(str);
}

export function sanitizeStr(str: string) {
    return new DOMParser().parseFromString(str, 'text/html').body.textContent || '';
}

export function numToUint8Array(num: number, uint8ArrayLength: number) {
    const arr = new Uint8Array(uint8ArrayLength);

    for (let i = 0; i < 8; i++) {
        arr[i] = num % 256;
        num = Math.floor(num / 256);
    }

    return arr;
}

function bytesToDecimalNum(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const num = view.getUint32(0, true);

    return num;
}

export function hexToDecimal(hex: string) {
    if (!hex) return hex;

    const bytes = hexToUint8Array(hex);
    const decimalVal = bytesToDecimalNum(bytes);

    return decimalVal.toString();
}

export function decimalToHex(dec: string, uint8ArrayLength: number) {
    return toHexString(numToUint8Array(Number(dec), uint8ArrayLength));
}

export function isObjectEmpty(obj: object) {
    // @ts-ignore
    for (const i in obj) return false;
    return true;
}

export function getDisplayTipAmount(amount: number) {
    const num = dna2num(amount);
    return (Number(num.toFixed(2)) || '0.00').toString();
}

export function getShortDisplayTipAmount(amount: number) {
    const num = dna2num(amount);

    let display;

    if (num < 1) {
        display = '<1';
    }
    if (num >= 1) {
        display = num.toFixed(0);
    }
    if (num >= 1000) {
        display = '1K+';
    }
    if (num >= 10000) {
        display = '10K+';
    }
    if (num >= 100000) {
        display = '100K+';
    }
    if (num >= 1000000) {
        display = '1M+';
    }

    return display;
}

export function getIdentityStatus(state: string) {
    return state === 'Undefined' ? 'Not validated' : state;
}

export const fileToDataUrl = (file: File | Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onloadend = () => resolve(reader.result as string);

        reader.onerror = () => reject(reader.error);

        reader.readAsDataURL(file);
    });
};

export function getBase64FromDataUrl(dataUrl: string) {
    const dataUrlSplit = dataUrl.split(',');
    const base64Media = dataUrlSplit[1];
    const base64MediaType = dataUrlSplit[0].split(';')[0].split(':')[1];

    return { base64Media, base64MediaType };
}

// Media picked from an IPFS url go as that url, others inline as base64.
export async function getTextAndMediaForPost(postTextareaElement: HTMLTextAreaElement, postMediaAttachments: PostMediaAttachment[] = []) {
    const inputText = postTextareaElement.value ?? '';

    const media: string[] = [];
    const mediaType: string[] = [];

    for (const attachment of postMediaAttachments) {
        // A video in pieces only goes as an IPFS url, set once its pieces are stored.
        media.push(attachment.ipfsUrl ?? (attachment.longVideo ? '' : getBase64FromDataUrl(await fileToDataUrl(attachment.file)).base64Media));
        mediaType.push(attachment.file.type);
    }

    return { inputText, media, mediaType };
}

// The composers' attachments without the one at index of attachmentId's, or without any of them.
export const withoutMediaAttachment = (attachments: Record<string, PostMediaAttachment[] | undefined>, attachmentId: string, index?: number) => {
    const remaining = index === undefined ? [] : (attachments[attachmentId] ?? []).filter((_, attachmentIndex) => attachmentIndex !== index);

    return { ...attachments, [attachmentId]: remaining.length ? remaining : undefined };
};

// The composers' attachments with attachmentId's one at from moved to to, the others shifting.
export const withMovedMediaAttachment = (attachments: Record<string, PostMediaAttachment[] | undefined>, attachmentId: string, from: number, to: number) => {
    const moved = [...(attachments[attachmentId] ?? [])];
    moved.splice(to, 0, ...moved.splice(from, 1));

    return { ...attachments, [attachmentId]: moved };
};

export const hasLongVideo = (postMediaAttachments: PostMediaAttachment[] = []) => postMediaAttachments.some((attachment) => attachment.longVideo);

// How many media a post takes: a long video is the only one in its post.
export const getMaxPostMedia = (postMediaAttachments?: PostMediaAttachment[]) => hasLongVideo(postMediaAttachments) ? 1 : MAX_POST_MEDIA_ITEMS;

// The bytes of the media that would go inline (in the transaction) rather than as an IPFS url. A long video is never
// inline: it's on IPFS in pieces.
export const getInlineMediaBytes = (postMediaAttachments: PostMediaAttachment[] = []) =>
    postMediaAttachments.reduce((total, attachment) => total + (attachment.ipfsUrl || attachment.longVideo ? 0 : attachment.file.size), 0);

// Contract v7 doesn't read the amount sent with a post or message, so they're sent with none: any minimum fee against
// spam is the UI's to apply.
export function getMakePostTransactionPayload(makePostMethod: string, inputPost: string, replyToPostId: string | null, channelId: string | null, media: string[], mediaType: string[], tags: string[] = []) {
    const txAmount = new Decimal(0);
    const args = [
        {
            format: contractArgumentFormat.String,
            index: 0,
            value: JSON.stringify({
                message: inputPost,
                ...(replyToPostId && { replyToPostId }),
                ...(channelId && { channelId }),
                ...(media.length && { media }),
                ...(mediaType.length && { mediaType }),
                ...(tags.length && { tags }),
            }),
        }
    ];

    const payload = new CallContractAttachment();
    payload.setArgs(args);
    payload.method = makePostMethod;

    return { txAmount, args, payload };
}

// Contract v7: sendMessage(args, content) and sendPublicMessage(args, content). args is left at its default; content,
// the message as messageFormat encodes it, goes as raw bytes, which the contract never reads.
export function getSendMessageTransactionPayload(sendMessageMethod: string, content: Uint8Array) {
    const txAmount = new Decimal(0);
    const args = [
        {
            format: contractArgumentFormat.String,
            index: 0,
            value: '{}',
        },
        {
            format: contractArgumentFormat.Hex,
            index: 1,
            value: toHexString(content, true),
        },
    ];

    const payload = new CallContractAttachment();
    payload.setArgs(args);
    payload.method = sendMessageMethod;

    return { txAmount, args, payload };
}

export function getTimestampFromIndexerApi(indexerApiTimestamp: number) {
    if (!indexerApiTimestamp) return 0;
    return Math.floor((new Date(indexerApiTimestamp)).getTime() / 1000 );
}

export function extractPubkeyAddressFromPrivateKey(privateKey: string) {
    const pubkey = privateKeyToPublicKey(privateKey);
    const address = publicKeyToAddress(pubkey);

    return { pubkey, address };
}

export async function encryptAESGCM(data: Uint8Array<ArrayBuffer>, rawSecretKey: Uint8Array<ArrayBuffer>) {
    const secretKey = await crypto.subtle.importKey('raw', rawSecretKey, 'AES-GCM', false, ['encrypt']);
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secretKey, data);
    const combined = new Uint8Array(iv.length + ciphertext.byteLength);
    combined.set(iv);
    combined.set(new Uint8Array(ciphertext), iv.length);
    return combined;
}

export async function decryptAESGCM(data: string, keyData: Uint8Array<ArrayBuffer>) {
    const bytes = hexToUint8Array(data);
    const iv = bytes.slice(0, 12);
    const ciphertext = bytes.slice(12);
    const key = await window.crypto.subtle.importKey('raw', keyData, 'AES-GCM', false, ['decrypt']);
    const decryptedBuffer = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return toHexString(new Uint8Array(decryptedBuffer));
}

export function isValidAddress(address: string) {
    return /^0x[0-9a-fA-F]{40}$/.test(address);
};

export function isValidLowerCaseAddress(address: string) {
    return /^0x[0-9a-f]{40}$/.test(address);
};

export function extractSenderInfoFromRawTx(rawTx: string) {
    try {
        const tx = Transaction.fromHex(rawTx);
        return { address: tx.sender, pubkey: tx.senderPubKey };
    } catch (error) {
        return { error };
    }
}

export function getSpotlightPostDetails(spotlightPost: Post, postsRef: React.RefObject<Record<string, Post>>) {
    let discussionPostId = '';
    let postItemKey = '';
    let replyPostId = '';
    let parentPostId = '';
    let replyPost;
    let parentPost;

    switch (spotlightPost?.postLevel) {
    case 'Post': {
        parentPostId = spotlightPost.postId;
        parentPost = spotlightPost;
        postItemKey = parentPostId;
        break;
    }
    case 'Reply': {
        replyPostId = spotlightPost.postId;
        replyPost = postsRef.current[replyPostId];
        parentPostId = replyPost?.replyToPostId;
        parentPost = postsRef.current[parentPostId];
        postItemKey = `${parentPostId}-${replyPostId}`;
        break;
    }
    case 'Comment': {
        discussionPostId = spotlightPost.postId;
        const discussionPost = postsRef.current[discussionPostId];
        replyPostId = discussionPost.channelPostId;
        replyPost = postsRef.current[replyPostId];
        parentPostId = replyPost?.replyToPostId;
        parentPost = postsRef.current[parentPostId];
        postItemKey = `${parentPostId}-${replyPostId}-${discussionPostId}`;
        break;
    }
    default: {
        break;
    }
    }

    return { replyPostId, discussionPostId, postItemKey, parentPost };
}

export function getNotifications(post: Post, postersAddress: string, postsRef: React.RefObject<Record<string, Post>>) {
    const replyToPost = postsRef.current[post.replyToPostId];
    const ownAddress = postersAddress.toLowerCase();

    let newNotifications: NotificationItem[] = [];

    if (replyToPost?.poster === ownAddress && post.postLevel === 'Reply') {
        newNotifications = [ ...newNotifications, { timestamp: post.timestamp, postId: post.postId, type: 'reply', read: false } ];
    } else if (replyToPost?.poster === ownAddress && post.postLevel === 'Comment') {
        newNotifications = [ ...newNotifications, { timestamp: post.timestamp, postId: post.postId, type: 'commentReply', read: false } ];
    } else if (post.postLevel === 'Comment' && !post.isLike) {
        const postId = post.channelPostId;
        const channelPost = postsRef.current[postId];

        if (channelPost.poster === ownAddress) {
            newNotifications = [ ...newNotifications, { timestamp: post.timestamp, postId: post.postId, type: 'comment', read: false } ];
        }
    }

    // Once per post: a reply or comment to you that also tags you notifies as that. When its text is still on IPFS, App
    // reads it before it notifies.
    if (!newNotifications.length && getTagStatus(post, ownAddress)) {
        newNotifications = [ { timestamp: post.timestamp, postId: post.postId, type: 'tag', read: false } ];
    }

    return newNotifications;
}

export function getNotificationKey(notification: Pick<NotificationItem, 'timestamp' | 'postId' | 'tipTxHash'>) {
    return `${notification.timestamp}|${notification.postId}${notification.tipTxHash ? `|${notification.tipTxHash}` : ''}`;
}

// A contract's balance updates, as the backward indexer scan lists them: only successful calls of methods, sent straight
// to contract. The contract the app uses refuses calls made through another contract, so its events are only ever in
// those.
export function filterIndexerApiBalanceUpdates(balanceUpdates: any[], methods: string[], contract: string) {
    const filtered = balanceUpdates.filter((balanceUpdate: any) => 
        balanceUpdate.type === 'CallContract' &&
        methods.includes(balanceUpdate.txReceipt?.method) &&
        balanceUpdate.from === balanceUpdate.address &&
        balanceUpdate.to?.toLowerCase() === contract.toLowerCase() &&
        balanceUpdate.txReceipt?.success === true
    );
    return filtered.map((balanceUpdate: any) => ({ txHash: balanceUpdate.hash, timestamp: getTimestampFromIndexerApi(balanceUpdate.timestamp), contract: contract.toLowerCase() }));
}

export function filterTransactionsByCutoffTimestamp(currentContract: string, transactions: PostFinderTransaction[], contractCutoffs: { contract: string, timestamp: number }[]) {
    const cutoff = contractCutoffs.find(({ contract }) => contract === currentContract);

    return cutoff ? transactions.filter((transaction) => transaction.timestamp < cutoff.timestamp) : transactions;
}

export function getNextContract(currentContract: string, allContracts: string[]) {
    const index = allContracts.indexOf(currentContract);

    return index >= 0 ? allContracts[index + 1] : undefined;
}

// contracts: newest first; until: when the next one replaced it.
export function getContractAt(contracts: { address: string, until: number }[], timestamp: number) {
    return [...contracts].reverse().find(({ until }) => timestamp < until)?.address;
}

export function getProfilePic(profile: Poster, stateOverride?: string) {
    if (!profile) return;
    const state = stateOverride ?? profile.state;
    if (profile.picture && state === 'Human' && !isAddressBanned(profile.address)) return profile.picture;
    return state === 'Human' ? profile.robohash5 : profile.robohash1;
}

// Whether the picture getProfilePic gives isn't the one it should be: a Human's own picture, or the robohash shown
// otherwise, failed to load.
export const isProfilePicUnavailable = (profile: Poster) =>
    (profile.state === 'Human' && !isAddressBanned(profile.address) && !!profile.pictureUnavailable) || !getProfilePic(profile);
