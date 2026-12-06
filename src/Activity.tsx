import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useAppContext } from './AppContext';
import AddressLinkComponent from './components/AddressLinkComponent';
import BannedLabelComponent from './components/BannedLabelComponent';
import ObjectUrlImageComponent from './components/ObjectUrlImageComponent';
import PageHeaderComponent from './components/PageHeaderComponent';
import { ComposeIcon, HeartIcon, ReplyIcon, TipIcon } from './components/icons';
import { getActivityDetails, type ActivityKind } from './logic/activityFeed';
import { getPostHiddenStatus } from './logic/moderation';
import { createPostDisplayResolverFromRefs, isSpotlightShown } from './logic/postDisplay';
import { useInfiniteScroll } from './logic/useInfiniteScroll';
import { getDisplayDateTime, getDisplayTimeAgo, getProfilePic, getSpotlightPostDetails } from './logic/utils';

const activityIcons: Record<ActivityKind, ReactNode> = {
    post: <ComposeIcon className="size-7 text-ink" />,
    reply: <ReplyIcon className="size-7 text-comment" />,
    comment: <ReplyIcon className="size-7 text-comment" />,
    commentReply: <ReplyIcon className="size-7 text-comment" />,
    like: <HeartIcon filled className="size-7 text-like" />,
    tip: <TipIcon className="size-7 text-tip" />,
};

// Everyone's activity, newest first: one line each, linking to the post. Unlike Notifications, nothing is unread.
function Activity() {

    const {
        activityFeed,
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        postersRef,
        tipsRef,
    } = useAppContext();

    const { key: locationKey } = useLocation();

    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);

    // As in Notifications: nothing for hidden posts, replies and comments, or for anything in a removed thread. Likes
    // and tips still count. Items whose thread hasn't loaded yet wait for it.
    const shownActivityKeys = activityFeed.filter((activityKey) => {
        const details = getActivityDetails(activityKey, postsRef.current, tipsRef.current);
        if (!details) return false;
        if (details.activityPost && getPostHiddenStatus(details.activityPost)) return false;
        if (!getSpotlightPostDetails(details.targetPost, postsRef).parentPost) return false;
        return isSpotlightShown(resolveDisplay, details.targetPost, postsRef);
    });

    const { visibleItems: visibleActivityKeys, hasMore, sentinelRef } = useInfiniteScroll(
        shownActivityKeys,
        locationKey,
    );

    return (<>
        <PageHeaderComponent title="Activity" />
        {!shownActivityKeys.length && <p className="px-8 py-6 text-center text-[15px] text-ink-muted">No activity yet.</p>}
        <ul>
            {visibleActivityKeys.map((activityKey) => {
                const { kind, actor, actorState, timestamp, targetPost, message } = getActivityDetails(activityKey, postsRef.current, tipsRef.current)!;
                const actorPic = getProfilePic(postersRef.current[actor], actorState);
                const { displayDate, displayTime } = getDisplayDateTime(timestamp);

                return <li key={activityKey} className="border-b border-line">
                    <div className="flex gap-3 px-4 py-3">
                        <div className="w-10 flex-none flex justify-end">
                            {activityIcons[kind]}
                        </div>
                        <div className="min-w-0 flex-1 pt-1 text-[15px]/5">
                            <p className="text-ink [word-break:break-word]">
                                {`${message} from `}
                                {/* the avatar, name and label wrap together */}
                                <span className="inline-flex max-w-full items-center gap-1 align-top">
                                    <Link to={`/profile/${actor}`} className="flex-none hover:opacity-85"><ObjectUrlImageComponent file={actorPic} className="size-5 rounded-full bg-surface object-cover" /></Link>
                                    <AddressLinkComponent address={actor} className="min-w-0 truncate" />
                                    <BannedLabelComponent address={actor} />
                                </span>
                                <span className="text-[13px] text-ink-muted" title={`${displayDate} ${displayTime}`}>{` · ${getDisplayTimeAgo(timestamp)}`}</span>
                            </p>
                            <Link to={`/post/${targetPost.postId}`} className="mt-1 inline-block text-[13px] text-link hover:underline">{`View ${targetPost.postLevel.toLowerCase()}`}</Link>
                        </div>
                    </div>
                </li>;
            })}
        </ul>
        {hasMore && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
    </>);
}

export default Activity;
