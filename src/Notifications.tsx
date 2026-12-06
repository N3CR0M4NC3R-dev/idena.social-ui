import { Link, useLocation } from 'react-router';
import { useAppContext } from './AppContext';
import { type NotificationItem } from './App.exports';
import PostComponent from './components/PostComponent';
import ObjectUrlImageComponent from './components/ObjectUrlImageComponent';
import PageHeaderComponent from './components/PageHeaderComponent';
import { BellIcon, HeartIcon, ReplyIcon, TipIcon } from './components/icons';
import { getNotificationKey, getProfilePic, getSpotlightPostDetails } from './logic/utils';
import { cacheNotification } from './logic/notificationsStore';
import { useInfiniteScroll } from './logic/useInfiniteScroll';
import { createPostDisplayResolverFromRefs, isSpotlightShown } from './logic/postDisplay';
import { getPostHiddenStatus } from './logic/moderation';

const sortFn = (a: NotificationItem, b: NotificationItem) => b.timestamp - a.timestamp;

function Notifications() {

    const {
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        postersRef,
        notificationsRef,
        unreadNotificationsThisVisitRef,
        markAllNotificationsRead,
        tipsRef,
        postersAddress,
    } = useAppContext();

    const { key: locationKey } = useLocation();

    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);

    // No activity for hidden replies and comments, even ones shown as placeholders, or for posts in removed threads.
    // Likes and tips still count, but what they're on can be removed.
    const isNotificationShown = (notification: NotificationItem) => {
        const post = postsRef.current[notification.postId];
        if (!post) return true;
        const spotlightPost = post.isLike ? postsRef.current[post.replyToPostId] : post;
        const activityPostShown = post.isLike || notification.type === 'tip' || !getPostHiddenStatus(post);
        return activityPostShown && isSpotlightShown(resolveDisplay, spotlightPost, postsRef);
    };

    // checked before the list below marks the shown ones read and highlights them for this visit
    const hasUnread = unreadNotificationsThisVisitRef.current.size > 0 || [...notificationsRef.current.values()].some((notification) => notification.read === false);

    const shownNotificationKeys = [...notificationsRef.current.values()].sort(sortFn).filter((notification) => {
        if (isNotificationShown(notification)) return true;

        // Unread activity that isn't listed counts as read on this visit, so the unread badge doesn't stay up for it.
        if (notification.read === false) {
            const notificationKey = getNotificationKey(notification);
            unreadNotificationsThisVisitRef.current.add(notificationKey);
            const newNotification = { ...notification, read: true };
            notificationsRef.current.set(notificationKey, newNotification);
            cacheNotification(newNotification, postersAddress);
        }
        return false;
    }).map(getNotificationKey);

    const { visibleItems: visibleNotificationKeys, hasMore, sentinelRef } = useInfiniteScroll(
        shownNotificationKeys,
        locationKey,
    );

    return (<>
        <PageHeaderComponent
            title="Notifications"
            action={<button type="button" className="btn-outline h-8 px-4 text-sm" disabled={!hasUnread} onClick={markAllNotificationsRead}>Mark All Read</button>}
        />
        <ul>
            {
                visibleNotificationKeys.map((notificationKey: string) => {
                    const notification = notificationsRef.current.get(notificationKey)!;
                    const { postId, type: postType, tipTxHash } = notification;
                    const post = postsRef.current[postId];
                    const spotlightPost = post?.isLike ? postsRef.current[post.replyToPostId] : post;
                    const tip = tipsRef.current[tipTxHash!];

                    // cached activity can load before the scan has loaded its posts and tips
                    if (!spotlightPost || (postType === 'tip' && !tip)) {
                        return null;
                    }

                    let notificationMessage;
                    let notificationIcon;
                    let notificationFrom = post.poster;
                    let notificationFromState = post.posterDetails_atTimeOfPost.state;
                    if (postType === 'tip') {
                        notificationMessage = `Your ${post.postLevel.toLowerCase()} has received a tip`;
                        notificationIcon = <TipIcon className="size-7 text-tip" />;
                        notificationFrom = tip.tipper;
                        notificationFromState = tip.tipperDetails_atTimeOfTip.state;
                    } else if (post.isLike) {
                        notificationMessage = `Your ${spotlightPost.postLevel.toLowerCase()} has received a like`;
                        notificationIcon = <HeartIcon filled className="size-7 text-like" />;
                    } else if (postType === 'comment') {
                        notificationMessage = 'Your reply has received a new comment';
                        notificationIcon = <ReplyIcon className="size-7 text-comment" />;
                    } else if (postType === 'commentReply') {
                        notificationMessage = 'Your comment has received a reply comment';
                        notificationIcon = <ReplyIcon className="size-7 text-comment" />;
                    } else if (postType === 'reply') {
                        notificationMessage = 'Your post has received a reply';
                        notificationIcon = <ReplyIcon className="size-7 text-comment" />;
                    } else {
                        notificationMessage = `You have received an interaction`;
                        notificationIcon = <BellIcon className="size-7 text-ink" />;
                    }

                    const notificationFromPic = getProfilePic(postersRef.current[notificationFrom], notificationFromState);

                    const {
                        replyPostId,
                        discussionPostId,
                        postItemKey,
                        parentPost,
                    } = getSpotlightPostDetails(spotlightPost, postsRef);

                    const showPostComponent = !!parentPost;
                    if (!showPostComponent) {
                        return null;
                    }

                    if (notification.read === false) {
                        unreadNotificationsThisVisitRef.current.add(notificationKey);
                        const newNotification = { ...notification, read: true };
                        notificationsRef.current.set(notificationKey, newNotification);
                        cacheNotification(newNotification, postersAddress);
                    }

                    const addedUniquity = postType === 'tip' ? `-${tipTxHash}` : post.isLike ? `-${post.postId}` : '';
                    const postItemKeyUnique = postItemKey + addedUniquity;

                    return <li key={postItemKeyUnique} className={unreadNotificationsThisVisitRef.current.has(notificationKey) ? 'bg-btn/50' : ''}>
                        <div className="flex gap-3 px-4 pt-3">
                            <div className="w-10 flex-none flex justify-end">
                                {notificationIcon}
                            </div>
                            <p className="min-w-0 flex-1 pt-1 text-[15px]/5 text-ink [word-break:break-word]">{notificationMessage} from <Link to={`/profile/${notificationFrom}`} className="group inline-flex items-center gap-1 align-top"><ObjectUrlImageComponent file={notificationFromPic} className="size-5 flex-none rounded-full bg-surface object-cover group-hover:opacity-85" /></Link></p>
                        </div>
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

export default Notifications;
