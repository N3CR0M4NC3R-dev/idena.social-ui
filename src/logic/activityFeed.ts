import type { Post, Tip } from './asyncUtils';
import { mergeSortedByTime } from './latestActivity';

// The Activity page: every account's posts, replies, comments, likes and tips, newest first. App merges each scan
// step's new items into the sorted list of keys; the page skips the ones it can't show yet, or at all.

const POST_KEY_PREFIX = 'post:';
const TIP_KEY_PREFIX = 'tip:';

// Post ids are the contract's, tips are known by their transaction hash.
export const getPostActivityKey = (postId: string) => POST_KEY_PREFIX + postId;
export const getTipActivityKey = (txHash: string) => TIP_KEY_PREFIX + txHash;

export type ActivityKind = 'post' | 'reply' | 'comment' | 'commentReply' | 'like' | 'tip';

export type ActivityDetails = {
    kind: ActivityKind,
    actor: string,
    // The actor's identity state when they acted, for their avatar.
    actorState: string,
    timestamp: number,
    // The post, reply, comment or like itself. Tips have none.
    activityPost?: Post,
    // What the row links to: the item itself, or what was liked or tipped.
    targetPost: Post,
    // Completed with "from <actor>".
    message: string,
};

// The posts map also holds 'discuss:' bookkeeping entries: only real posts count.
const getLoadedPost = (posts: Record<string, Post>, postId: string) => {
    const post = posts[postId];
    return post?.postId ? post : undefined;
};

const getActivityTimestamp = (key: string, posts: Record<string, Post>, tips: Record<string, Tip>) => (key.startsWith(TIP_KEY_PREFIX)
    ? tips[key.slice(TIP_KEY_PREFIX.length)]
    : posts[key.slice(POST_KEY_PREFIX.length)])?.timestamp ?? 0;

export const mergeActivityFeed = (
    sorted: string[],
    newKeys: string[],
    posts: Record<string, Post>,
    tips: Record<string, Tip>,
    isRecurseForward: boolean,
) => newKeys.length ? mergeSortedByTime(sorted, newKeys, (key) => getActivityTimestamp(key, posts, tips), isRecurseForward) : sorted;

// Undefined until the item, and what it likes or tips, have loaded.
export const getActivityDetails = (key: string, posts: Record<string, Post>, tips: Record<string, Tip>): ActivityDetails | undefined => {
    if (key.startsWith(TIP_KEY_PREFIX)) {
        const tip = tips[key.slice(TIP_KEY_PREFIX.length)];
        const tippedPost = tip && getLoadedPost(posts, tip.postId);
        if (!tippedPost) return;

        return {
            kind: 'tip',
            actor: tip.tipper,
            actorState: tip.tipperDetails_atTimeOfTip.state,
            timestamp: tip.timestamp,
            targetPost: tippedPost,
            message: `A ${tippedPost.postLevel.toLowerCase()} has received a tip`,
        };
    }

    const post = getLoadedPost(posts, key.slice(POST_KEY_PREFIX.length));
    if (!post) return;

    const actorDetails = {
        actor: post.poster,
        actorState: post.posterDetails_atTimeOfPost.state,
        timestamp: post.timestamp,
        activityPost: post,
    };

    if (post.isLike) {
        const likedPost = getLoadedPost(posts, post.replyToPostId);
        if (!likedPost) return;

        return { ...actorDetails, kind: 'like', targetPost: likedPost, message: `A ${likedPost.postLevel.toLowerCase()} has received a like` };
    }

    if (post.postLevel === 'Post') {
        return { ...actorDetails, kind: 'post', targetPost: post, message: 'A new post' };
    }

    if (post.postLevel === 'Reply') {
        return { ...actorDetails, kind: 'reply', targetPost: post, message: 'A post has received a reply' };
    }

    // A comment answering another comment names it; one on the reply itself doesn't.
    if (post.replyToPostId && getLoadedPost(posts, post.replyToPostId)?.postLevel !== 'Reply') {
        return { ...actorDetails, kind: 'commentReply', targetPost: post, message: 'A comment has received a reply comment' };
    }

    return { ...actorDetails, kind: 'comment', targetPost: post, message: 'A reply has received a comment' };
};
