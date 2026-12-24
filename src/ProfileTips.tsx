import { useLocation, useOutletContext } from 'react-router';
import { useAppContext } from './AppContext';
import { defaultProfileActivity } from './App.exports';
import PostComponent from './components/PostComponent';
import { getDisplayTimeAgo, getDisplayTipAmount, getSpotlightPostDetails } from './logic/utils';
import { useInfiniteScroll } from './logic/useInfiniteScroll';
import { createPostDisplayResolverFromRefs, isSpotlightShown } from './logic/postDisplay';

function ProfileTips() {

    const address = useOutletContext<string>();

    const {
        postsRef,
        tipsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        profileActivityRef,
    } = useAppContext();

    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);

    const { key: locationKey } = useLocation();

    const { visibleItems: visibleTipPostIdTxHashes, hasMore, sentinelRef } = useInfiniteScroll(
        // A tip stays in its tipper's profile after its post is deleted, without the post.
        (profileActivityRef.current[address] ?? defaultProfileActivity).tips.filter((tipPostIdTxHash) => {
            const post = postsRef.current[tipPostIdTxHash.split('|')[0]];
            return !!post?.deleted || isSpotlightShown(resolveDisplay, post, postsRef);
        }),
        locationKey,
    );

    return (<>
        <ul>
            {visibleTipPostIdTxHashes.map((tipPostIdTxHash: string) => {
                const [tipPostId, txHash] = tipPostIdTxHash.split('|');
                const post = postsRef.current[tipPostId];
                const tip = tipsRef.current[txHash];

                if (post?.deleted && tip) {
                    return <li key={tipPostIdTxHash} className="border-b border-line px-4 py-3 text-[15px]/5 text-ink-muted">
                        {`Tipped ${getDisplayTipAmount(tip.amount)} iDNA to a post its author deleted · ${getDisplayTimeAgo(tip.timestamp)}`}
                    </li>;
                }

                const {
                    replyPostId,
                    discussionPostId,
                    postItemKey,
                    parentPost,
                } = getSpotlightPostDetails(post, postsRef);

                const showPostComponent = parentPost && !post!.isLike;
                if (!showPostComponent) {
                    return null;
                }

                const postItemKeyUnique = `${postItemKey}-${txHash}`;

                return <li key={postItemKeyUnique}>
                    <PostComponent
                        uniqueKey={postItemKeyUnique}
                        postId={parentPost.postId}
                        spotlightReplyPostId={replyPostId}
                        spotlightDiscussionPostId={discussionPostId}
                    />
                </li>;
            })}
        </ul>
        {hasMore && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
    </>);
}

export default ProfileTips;
