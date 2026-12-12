import type { RefObject } from 'react';
import { getChildPostIds, type Message, type Post } from './asyncUtils';
import { contractMethods } from './contract';
import { createPostDisplayResolver, type PostDisplay } from './moderation';
import { getReportedTransaction } from './moderationReports';
import { getSpotlightPostDetails } from './utils';

export type PostDisplayResolver = (postId: string) => PostDisplay;

// How each post displays under moderation: 'visible', 'placeholder' or 'removed'. Build one per render: it memoises,
// and the threads change between renders.
export const createPostDisplayResolverFromRefs = (
    postsRef: RefObject<Record<string, Post>>,
    replyPostsTreeRef: RefObject<Record<string, string>>,
    deOrphanedReplyPostsTreeRef: RefObject<Record<string, string>>,
): PostDisplayResolver => createPostDisplayResolver({
    // postsRef also holds 'discuss:' bookkeeping entries and cleared ids: only real posts count.
    getPost: (postId) => {
        const post = postsRef.current[postId];
        return post?.postId ? post : undefined;
    },
    getChildIds: (treeKey) => [
        ...getChildPostIds(treeKey, replyPostsTreeRef.current),
        ...getChildPostIds(treeKey, deOrphanedReplyPostsTreeRef.current),
    ],
});

// Public messages by their transaction hash, lowercased as the moderation contract's events give it: moderators hide
// and restore them as posts.
export const getPublicMessagesByTxHash = (messages: Record<string, Message>) => new Map(Object.values(messages)
    .filter((message) => message?.kind === 'public')
    .map((message) => [message.txHash.toLowerCase(), message]));

// timestamp: unix seconds, 0 if unknown. conversationKey: only for a message this browser has read.
export type PublicMessagePreview = { hash: string, sender: string, timestamp: number, conversationKey?: string };

// The public message a transaction is, from the messages this browser has read or else from the indexer's lookup
// (useTransactionLookups): a message hidden before this browser first scanned it is never read, as hidden content
// isn't downloaded.
export const findPublicMessage = (publicMessagesByTxHash: Map<string, Message>, hash: string): PublicMessagePreview | undefined => {
    const message = publicMessagesByTxHash.get(hash.toLowerCase());
    if (message) return { hash, sender: message.sender, timestamp: message.timestamp, conversationKey: message.conversationKey };

    const transaction = getReportedTransaction(hash);
    if (transaction?.method === contractMethods.sendPublicMessage) return { hash, sender: transaction.from, timestamp: transaction.timestamp };
};

// Whether a thread item can be shown: none of its root post, reply or comment is removed.
export const isThreadItemShown = (resolveDisplay: PostDisplayResolver, ...postIds: (string | undefined)[]) =>
    postIds.every((postId) => !postId || resolveDisplay(postId) !== 'removed');

// Whether a profile tab or Notifications item that spotlights spotlightPost can be shown. Posts that haven't loaded
// yet pass: the page already skips those.
export const isSpotlightShown = (resolveDisplay: PostDisplayResolver, spotlightPost: Post | undefined, postsRef: RefObject<Record<string, Post>>) => {
    if (!spotlightPost) return true;
    const { replyPostId, discussionPostId, parentPost } = getSpotlightPostDetails(spotlightPost, postsRef);
    return isThreadItemShown(resolveDisplay, parentPost?.postId, replyPostId, discussionPostId);
};
