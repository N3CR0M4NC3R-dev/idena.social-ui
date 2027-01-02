import { discussPrefix, thisChannelId } from '../App.exports';
import type { Post } from './asyncUtils';
import type { IdentityDetails } from './contract';
import { buildFirstPiece, buildLongVideoList } from './longVideo';
import { startPending, type PendingContent } from './pendingContent';
import { getTopicFromChannelId } from './topics';
import { sanitizeStr } from './utils';

// Your posts, replies and comments not in a block yet, or that failed (pendingContent.ts).

export type PendingPost = PendingContent & {
    kind: 'post' | 'reply' | 'comment',
    // As it's shown, under its pending id.
    post: Post,
    // Its text and media as the post holds them: an IPFS url for what's stored there.
    held: { message: string, media: string },
};

type SentPost = Pick<PendingPost, 'held' | 'payloadArgs' | 'location' | 'text' | 'attachments'> & {
    poster: string,
    posterDetails: IdentityDetails,
    // Its text as it's sent, its tags as addresses.
    message: string,
    mediaType: string,
    tags: string[],
    replyToPostId?: string,
    channelId?: string,
};

export const createPendingPost = (sent: SentPost): PendingPost => {
    const { held, payloadArgs, location, text, attachments, poster, posterDetails, message, mediaType, tags, replyToPostId = '', channelId = thisChannelId } = sent;
    const channelPostId = channelId.startsWith(discussPrefix) ? channelId.slice(discussPrefix.length) : '';
    const topic = getTopicFromChannelId(channelId);
    const pending = startPending();

    return {
        ...pending,
        kind: channelPostId ? 'comment' : replyToPostId ? 'reply' : 'post',
        path: channelPostId ? `/post/${channelPostId}` : replyToPostId ? `/post/${replyToPostId}` : topic ? `/topics/${topic}` : '/',
        post: {
            timestamp: Math.floor(Date.now() / 1000),
            postId: pending.id,
            poster: poster.toLowerCase(),
            posterDetails_atTimeOfPost: posterDetails,
            channelId,
            channelPostId,
            txHash: '',
            replyToPostId,
            postLevel: channelPostId ? 'Comment' : replyToPostId ? 'Reply' : 'Post',
            isLike: false,
            message: sanitizeStr(message),
            messageResolved: true,
            media: held.media,
            mediaType,
            mediaResolved: true,
            // A long video in whole, not its first piece.
            mediaItems: attachments.map(({ file }) => ({ file: new File([file], '', { type: file.type }), cid: '' })),
            orphaned: false,
            tags,
        },
        held: { ...held, message: sanitizeStr(held.message) },
        payloadArgs,
        location,
        text,
        attachments,
        unsentFiles: [],
    };
};

// What it's listed under, as in the threads of scanned posts: a post, a reply's discussion, or '' for the feed.
export const getPendingPostParent = ({ post }: PendingPost) => post.channelPostId ? post.channelId : post.replyToPostId;

// Yours that the scan read: by its transaction, or else by what it holds, for one signed in the Idena Web App, whose hash
// isn't known until it's found in a block.
export const findSentPost = (pendingPosts: PendingPost[], { txHash, channelId, replyToPostId, message, media }: Post) =>
    pendingPosts.find((pending) => pending.txHash === txHash)
    ?? pendingPosts.find(({ txHash: knownTxHash, post, held }) => !knownTxHash && post.channelId === channelId && post.replyToPostId === replyToPostId && held.message === message && held.media === media);

// The post the scanner read, with the text and media you sent, which needn't be downloaded then: the same files, so that
// pictures don't flash. A long video's is its first piece, as everyone gets it: it lists the others, and who keeps them.
export const withSentContent = (post: Post, { post: shown, attachments }: PendingPost): Post => ({
    ...post,
    message: shown.message,
    messageResolved: !!shown.message,
    ...(post.media && {
        mediaResolved: true,
        mediaItems: attachments.map(({ file, ipfsUrl, longVideo }, index) => ({
            file: longVideo
                ? new File([buildFirstPiece(longVideo.cut.head, buildLongVideoList(longVideo.cut, longVideo.details, longVideo.stored, longVideo.hostedByPoster))], '', { type: file.type })
                : shown.mediaItems![index].file,
            cid: ipfsUrl?.slice('ipfs://'.length) ?? '',
        })),
    }),
});
