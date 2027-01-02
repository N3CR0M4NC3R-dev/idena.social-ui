import type { MessageKind } from './logic/messageFormat';
import type { Message, Post, Tip } from "./logic/asyncUtils";
import type { ContractEvent, DeleteMarker, LikeAction } from "./logic/contract";
import type { LongVideoList } from './logic/longVideo';
import type { PreparedLongVideo } from './logic/longVideoPrepare';

export type BrowserStateHistorySettings = { sortPostsBy: string, postDomSettings: PostDomSettingsCollection };
export type PostDomSettingsCollection = Record<string, Record<string, PostDomSettings>>;
export type PostDomSettings = { textOverflowHidden: boolean, repliesHidden: boolean, replyInputHidden: boolean, showMaxReplies?: number, discussReplyToPostId?: string };
export type MouseEventLocal = React.MouseEvent<HTMLElement, MouseEvent>;
// A long video posted without network storage (longVideo.ts): piece 1's CID and bytes, and its list of the others.
export type LongVideoHosting = { firstCid: string, firstSize: number, list: LongVideoList };
// longVideo: a video posted in pieces (longVideo.ts); file is then the whole video, shown in the composer. storeTxHash:
// the transaction that stored the file at ipfsUrl, when it was stored from this composer.
export type PostMediaAttachment = { file: File; ipfsUrl?: string; storeTxHash?: string; longVideo?: PreparedLongVideo };
export type EventTransaction = {
    txHash: string;
    timestamp: number;
    blockHeight?: number | undefined;
    method: any;
    contract?: string; // lowercase
    events?: ContractEvent[];
    // The call's arguments, from a payload checked against the transaction. payloadUnavailable: it didn't match (a wrong
    // answer from the node or indexer); retried in a later session.
    payloadArgs?: Uint8Array[];
    payloadUnavailable?: boolean;
    // pre-v7: an earlier contract's events, by their place (preV7/scan.ts).
    eventArgs?: any;
    eventArgs2nd?: any;
};
export type TransactionCached = {
    txHash: string;
    timestamp: number;
    method: any;
    blockHeight?: number | undefined;
    contract?: string;
    cachedItem: Post | Tip | Message | LikeAction | DeleteMarker;
};
export type Conversation = { participants: string[], messages: string[], kind: MessageKind };
// contract: lowercase; missing from the RPC scan's listing, which reads it from the receipt.
export type PostFinderTransaction = { txHash: string, timestamp: number, blockHeight?: number, contract?: string };

// The channel of the app's own posts: none.
export const thisChannelId = '';
export const discussPrefix = 'discuss:';
export const messagePrefix = 'message:';
export const zeroAddress = '0x0000000000000000000000000000000000000000';
export const termsOfServiceUrl = '/terms-of-service.html';
// Keep in line with the terms of service.
export const deletePostNotice = 'It\'s removed from idena.social; it stays on the blockchain, and other apps and indexers may keep copies.';
// In place of Show on hidden posts, for a moderator logged in with their address: that login doesn't prove they own it.
export const showNeedsProofNotice = 'Log in with your private key or node to show it.';
export const messagesNeedKeyNotice = 'Messages need your private key, to encrypt and decrypt them, and you\'re logged in with your address. To use them, log out, then log in on the "Own node" or "Private key" tab.';
export const SET_NEW_POSTS_ADDED_DELAY = 20;

export const initDomSettings = { textOverflowHidden: true, repliesHidden: true, replyInputHidden: true, showMaxReplies: 5 };
export const initPostOutletDomSettings = { textOverflowHidden: false, repliesHidden: false, replyInputHidden: true };
export const initProfileRepliesDomSettings = { textOverflowHidden: true, repliesHidden: false, replyInputHidden: true, showMaxReplies: 1 };

export type ProfileActivity = { posts: string[], replies: string[], comments: string[], likes: string[], tips: string[], media: string[] }
export const defaultProfileActivity = { posts: [], replies: [], comments: [], likes: [], tips: [], media: [] };
// messageId: tagged in a message; postId is then messagePrefix and its id.
export type NotificationItem = { timestamp: number, postId: string, type: 'reply' | 'commentReply' | 'comment' | 'tip' | 'like' | 'tag', read: boolean,  tipTxHash?: string, messageId?: string };

// message: the transaction is a public message, which moderators hide, restore and report as a post.
export type ModerationRequest =
    | { kind: 'moderate', address: string }
    | { kind: 'ban', address: string }
    | { kind: 'unban', address: string }
    | { kind: 'hide', hash: string, author: string, message?: boolean }
    | { kind: 'restore', hash: string, author: string, message?: boolean }
    | { kind: 'batchHide', address: string, hashes: string[] }
    | { kind: 'reportAccount', address: string }
    | { kind: 'reportPost', hash: string, author: string, message?: boolean }
    | { kind: 'vouch' | 'withdrawVouch' | 'revokeVouches', address: string };

// The look of the app's modals (react-modal): a centered card, as tall as its content, with a margin around it on phones too.
export const modalClassNames = {
    overlay: 'fixed inset-0 z-50 bg-overlay',
    content: 'absolute top-1/2 left-1/2 max-h-[90dvh] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain scrollbar-thin rounded-2xl bg-canvas outline-none',
    closeButton: 'sticky top-2 mt-2 ml-2 -mb-11 hover:bg-ink/10',
};
