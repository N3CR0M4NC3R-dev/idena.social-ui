import { useEffect, useReducer, useState, type FocusEventHandler, type ReactNode } from 'react';
import { getChildPostIds, getPostMediaItems, hasPostVideoError, hasRetryablePostMediaError, isPostMediaPending, isPostTextPending, type Post } from '../logic/asyncUtils';
import * as preV7 from '../logic/preV7';
import MediaGalleryComponent from './MediaGalleryComponent';
import MediaRetryButtonComponent from './MediaRetryButtonComponent';
import { getDisplayAddress, getDisplayAddressShort, getDisplayDateTime, getDisplayFullDate, getDisplayTimeAgo, getDisplayTipAmount, getIdentityStatus, getMaxPostMedia, getMessageLines, getProfilePic, getShortDisplayTipAmount, getTextWithDisplayTags, withMovedMediaAttachment, withoutMediaAttachment } from '../logic/utils';
import { countPostMediaNotShown, MAX_POST_MEDIA_ITEMS } from '../logic/media';
import { discussPrefix, initDomSettings, initPostOutletDomSettings, initProfileRepliesDomSettings, SET_NEW_POSTS_ADDED_DELAY, showNeedsProofNotice, type MouseEventLocal, type PostDomSettings } from '../App.exports';
import { useAppContext } from '../AppContext';
import { Link, useLocation, useNavigate } from 'react-router';
import { useInfiniteScroll } from '../logic/useInfiniteScroll';
import { getDisplayTopic, getTopicFromChannelId } from '../logic/topics';
import ObjectUrlImageComponent from './ObjectUrlImageComponent';
import ComposerToolbarComponent from './ComposerToolbarComponent';
import LoginPromptComponent from './LoginPromptComponent';
import { CloseIcon, HeartIcon, ReplyIcon, TipIcon, TopicsIcon } from './icons';
import { getPlaceholderText, getPostHiddenStatus, getTransactionBan } from '../logic/moderation';
import { createPostDisplayResolverFromRefs } from '../logic/postDisplay';
import OwnBanNoticeComponent from './OwnBanNoticeComponent';
import PostMenuComponent from './PostMenuComponent';
import PendingPostContentComponent from './PendingPostContentComponent';
import SendTipComponent from './SendTipComponent';
import TaggedTextComponent from './TaggedTextComponent';
import TagTextareaComponent from './TagTextareaComponent';
import { pendingStatusTexts, type PendingDelete, type PendingStatus } from '../logic/pendingActions';
import type { PendingPost } from '../logic/pendingPosts';
import PendingNoteComponent from './PendingNoteComponent';
import PendingStatusComponent from './PendingStatusComponent';
import { holdsPaidPieces } from '../logic/longVideoPost';
import { getStoringText } from '../logic/storePacing';

const avatarClassName = 'flex-none cursor-pointer rounded-full bg-surface object-cover hover:opacity-85';
const actionButtonClassName = 'inline-flex size-[34px] flex-none cursor-pointer items-center justify-center rounded-full';
const actionCountClassName = '-ml-0.5 cursor-pointer pr-3 hover:underline';
const commentActionButtonClassName = 'inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-full';

type PostComponentProps = {
    uniqueKey: string,
    postId: string,
    isPostOutlet?: boolean,
    // On a reply's or comment's own page: the post shows as in Notifications, with the reply or comment spotlighted.
    isSpotlightOutlet?: boolean,
    spotlightReplyPostId?: string,
    spotlightDiscussionPostId?: string,
};

function PostComponent(props: PostComponentProps) {

    const location = useLocation();
    const navigate = useNavigate();

    const {
        uniqueKey,
        postId,
        isPostOutlet,
        isSpotlightOutlet,
        spotlightReplyPostId,
        spotlightDiscussionPostId,
    } = props;

    const {
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        inputPostDisabled,
        submitting,
        submitPostHandler,
        submitLikeHandler,
        getPostLikes,
        isPostLikedByYou,
        getPendingLikeStatus,
        getPendingDelete,
        cancelPendingDeleteHandler,
        getPostTips,
        getPendingPosts,
        getPendingPost,
        getPostListKey,
        editPendingHandler,
        submittingPost,
        storingFiles,
        getComposerWarning,
        submittingLike,
        submittingTip,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,
        handleOpenLikesModal,
        handleOpenTipsModal,
        handleOpenAddMediaModal,
        showsCost,
        handleOpenRpcMakePostModal,
        handleExpandImageModal,
        retryPostMediaHandler,
        postMediaAttachmentsRef,
        loginMethod,
        sessionVerified,
        openLogin,
        postersRef,
        postersAddress,
        moderatorRole,
        canRevealHidden,
        revealedPostIdsRef,
        revealPostHandler,
        concealPostHandler,
        handleOpenModerationSheet,
    } = useAppContext();

    const [, forceUpdate] = useReducer(x => x + 1, 0);
    // The post, reply or comment whose tip area is open: one at a time.
    const [tipToPostId, setTipToPostId] = useState<string>();

    const { key: locationKey } = location;

    useEffect(() => {
        setTimeout(() => {
            if (spotlightReplyPostId && spotlightDiscussionPostId) {
                const container = document.getElementById(`spotlight-discussion-${uniqueKey}-${spotlightReplyPostId}-${spotlightDiscussionPostId}`) as HTMLElement;
                const target = document.getElementById(`spotlight-comment-${uniqueKey}-${spotlightReplyPostId}-${spotlightDiscussionPostId}`) as HTMLElement;

                if (!container || !target) return;

                const desiredTargetOffsetTop = 80;

                if (target.offsetTop < desiredTargetOffsetTop) {
                    const desiredScrollableAmount = desiredTargetOffsetTop - target.offsetTop;
                    const possibleScrollableAmount = container.scrollHeight - container.clientHeight;

                    const scrollAmount = possibleScrollableAmount > desiredScrollableAmount ? desiredScrollableAmount : possibleScrollableAmount;
                    container.scrollTop = -scrollAmount;
                }
            }
        }, 0);
    }, []);

    const defaultPostDomSettings = (childPostId: string): PostDomSettings => {
        if (childPostId === postId) {
            return isPostOutlet ? initPostOutletDomSettings : spotlightReplyPostId ? initProfileRepliesDomSettings : initDomSettings;
        }
        if (childPostId === spotlightReplyPostId) {
            // A spotlighted comment opens its reply's comments; a reply's own page shows it in full, with its comments
            // open if it has any. Only asked for once discussionPostsAll is built, while rendering the replies.
            if (spotlightDiscussionPostId) return initProfileRepliesDomSettings;
            if (isSpotlightOutlet) {
                const hasComments = !!discussionPostsAll[discussPrefix + childPostId]?.discussionPostComments.length;
                return { ...initPostOutletDomSettings, repliesHidden: !hasComments };
            }
        }
        return initDomSettings;
    };

    const getPostDomSettings = (childPostId: string): PostDomSettings => {
        return browserStateHistoryRef.current[locationKey]?.postDomSettings?.[uniqueKey]?.[childPostId] ?? defaultPostDomSettings(childPostId);
    };

    const setPostDomSettings = (childPostId: string, postDomSettings: Partial<PostDomSettings>, rerender?: boolean) => {
        const postDomSettingsUpdated = {
            ...browserStateHistoryRef.current[locationKey]?.postDomSettings ?? {},
            [uniqueKey]: {
                ...browserStateHistoryRef.current[locationKey]?.postDomSettings?.[uniqueKey] ?? {},
                [childPostId]: {
                    ...getPostDomSettings(childPostId),
                    ...postDomSettings,
                }
            }
        };

        setBrowserStateHistorySettings({ postDomSettings: postDomSettingsUpdated }, rerender);
    };

    // Your own, not in a block yet, or that failed.
    const pendingPost = getPendingPost(postId);
    const post = pendingPost?.post ?? postsRef.current[postId];
    const pending = pendingPost ?? getPendingDelete(postId);
    // Moderation: removed posts aren't rendered; hidden ones with visible replies or comments render as placeholders.
    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);
    const isPlaceholder = resolveDisplay(postId) === 'placeholder';
    // A verified moderator can reveal a placeholder on their own screen.
    const isRevealed = isPlaceholder && revealedPostIdsRef.current.has(postId);
    const showAsPlaceholder = isPlaceholder && !isRevealed;
    const placeholderText = (hiddenPost: Post) => getPlaceholderText(getPostHiddenStatus(hiddenPost));

    // A moderator's Show link on a placeholder; logged in with their address, what Show needs instead.
    const renderShowLink = (hiddenPost: Post) => moderatorRole && !hiddenPost.deleted && <>
        {' · '}
        {canRevealHidden ? <button type="button" className="cursor-pointer text-link hover:underline" onClick={(e) => {
            e.stopPropagation();
            revealPostHandler(hiddenPost.postId);
        }}>Show</button> : showNeedsProofNotice}
    </>;

    const renderRevealedBar = (hiddenPost: Post, toggle?: ReactNode) => {
        const status = getPostHiddenStatus(hiddenPost);
        const reason = status?.kind === 'hidden' && status.reason;
        return (
            <div className="mt-2 mb-1 flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" onClick={(e) => e.stopPropagation()}>
                <span className="font-bold text-ink-muted">{reason ? `Hidden from others · ${reason}` : 'Hidden from others'}</span>
                {toggle}
                <button type="button" className="cursor-pointer text-link hover:underline" onClick={() => concealPostHandler(hiddenPost.postId)}>Hide again</button>
                {getTransactionBan(hiddenPost.txHash)?.source === 'contract' && <button type="button" className="cursor-pointer text-link hover:underline" onClick={(e) => handleOpenModerationSheet(e, { kind: 'restore', hash: hiddenPost.txHash, author: hiddenPost.poster })}>Restore…</button>}
                <button type="button" className="cursor-pointer text-link hover:underline" onClick={(e) => handleOpenModerationSheet(e, { kind: 'moderate', address: hiddenPost.poster })}>{`Moderate ${getDisplayAddressShort(hiddenPost.poster, postersRef.current[hiddenPost.poster])}`}</button>
            </div>
        );
    };
    // Text stored on IPFS reads "ipfs://…" until it's fetched: show nothing until then (a post's own text shows Loading…).
    const shownMessage = (messagePost: Post) => !messagePost.messageResolved && messagePost.message?.startsWith('ipfs://') ? '' : messagePost.message;
    const postTips = getPostTips(postId);
    const posterStake = post.posterDetails_atTimeOfPost.stake;
    const posterState = post.posterDetails_atTimeOfPost.state;
    const posterAge = post.posterDetails_atTimeOfPost.age;
    const posterPic = getProfilePic(postersRef.current[post.poster], posterState);

    const { displayDate, displayTime } = getDisplayDateTime(post.timestamp);
    
    const { messageLines, textOverflows, truncatedMessageLines } = getMessageLines(shownMessage(post), true);

    const postDomSettingsItem = getPostDomSettings(postId);

    const showTruncatedMessageLines = textOverflows === true && postDomSettingsItem.textOverflowHidden === true;

    const messageLinesDisplay = showTruncatedMessageLines ? truncatedMessageLines : messageLines;

    const postMediaAttachments = postMediaAttachmentsRef.current[`post-${uniqueKey}-${post.postId}`] ?? [];

    const repliesToThisPost = [ ...getChildPostIds(post.postId, replyPostsTreeRef.current).reverse(), ...getChildPostIds(post.postId, deOrphanedReplyPostsTreeRef.current) ];
    const showReplies = !postDomSettingsItem.repliesHidden;
    const showReplyInput = !postDomSettingsItem.replyInputHidden;
    const showMaxReplies = postDomSettingsItem.showMaxReplies;

    const isBreakingChangeDisabled = preV7.isId(post.postId);

    // pre-v7: earlier contracts' likes were replies (preV7Likes).
    const getLikes = (likedPostId: string, preV7Likes: Post[]) => [...getPostLikes(likedPostId), ...preV7Likes];

    const replyPosts = repliesToThisPost.map(replyPostId => postsRef.current[replyPostId]);
    const replyLikes = getLikes(post.postId, replyPosts.filter(replyPost => replyPost.isLike));
    const replyComments = [
        ...getPendingPosts(post.postId).map(pending => pending.post),
        ...replyPosts.filter(replyPost => !replyPost.isLike && resolveDisplay(replyPost.postId) !== 'removed'),
    ];

    if (spotlightReplyPostId) {
        const fromIndex = replyComments.findIndex(value => value.postId === spotlightReplyPostId);
        // -1 when the spotlighted reply isn't listed (e.g. removed by moderation): leave the order alone.
        if (fromIndex > 0) {
            const element = replyComments.splice(fromIndex, 1)[0];
            replyComments.unshift(element);
        }
    }

    const { visibleItems: visibleReplyCommentIds, hasMore: hasMoreReplies, sentinelRef: repliesSentinelRef } = useInfiniteScroll(
        isPostOutlet && showReplies ? replyComments.map(replyPost => replyPost.postId) : [],
        `${locationKey}-replies-${uniqueKey}-${postId}`,
    );

    const visibleReplyComments = replyComments.slice(0, isPostOutlet ? visibleReplyCommentIds.length : showMaxReplies);

    // Less those that failed, which nobody else sees.
    const countPosts = (posts: Post[]) => posts.filter(({ postId }) => !getPendingPost(postId)?.failure).length;
    let totalNumberOfReplies = countPosts(replyComments);
    const discussionPostsAll = replyComments.reduce((acc, curr) => {
        const discussParentId = discussPrefix + curr.postId;
        const discussionPostIds = [ ...getChildPostIds(discussParentId, deOrphanedReplyPostsTreeRef.current).reverse(), ...getChildPostIds(discussParentId, replyPostsTreeRef.current) ].reverse(); // reverse for flex-col-reverse
        const discussionPosts = discussionPostIds.map(discussionPostId => postsRef.current[discussionPostId]);
        const discussionPostLikes = discussionPosts.filter(discussionPost => discussionPost.isLike);
        const discussionPostComments = [
            ...getPendingPosts(discussParentId).map(pending => pending.post),
            ...discussionPosts.filter(discussionPost => !discussionPost.isLike && resolveDisplay(discussionPost.postId) !== 'removed'),
        ];
        totalNumberOfReplies += countPosts(discussionPostComments);
        return { ...acc, [discussParentId]: { discussionPostLikes, discussionPostComments } };
    }, {}) as Record<string, { discussionPostLikes: Post[], discussionPostComments: Post[] }>;

    const toggleShowReplyInputHandler = (e: MouseEventLocal, post: Post) => {
        e?.stopPropagation();

        const newReplyInputHidden = !getPostDomSettings(post.postId).replyInputHidden;
        setPostDomSettings(post.postId, { replyInputHidden: newReplyInputHidden }, true);

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        if (!newReplyInputHidden) {
            setTimeout(() => {
                const replyToPostTextareaElement = document.getElementById(`post-input-${uniqueKey}-${post.postId}`) as HTMLTextAreaElement;
                replyToPostTextareaElement.focus();
            }, SET_NEW_POSTS_ADDED_DELAY);
        }
    };

    const toggleShowRepliesHandler = (e: MouseEventLocal, post: Post, replyPostIds: string[]) => {
        e.stopPropagation();
        const newRepliesHidden = !getPostDomSettings(post.postId).repliesHidden;

        if (newRepliesHidden || replyPostIds.length < 10 || isPostOutlet) {
            setPostDomSettings(post.postId, { repliesHidden: newRepliesHidden }, true);
        } else {
            // Many replies are shown on the post's page.
            navigate(`/post/${post.postId}`, { state: { spotlightReplyPostId, spotlightDiscussionPostId } });
        }
    };

    const toggleShowDiscussionHandler = (post: Post) => {
        const newRepliesHidden = !getPostDomSettings(post.postId).repliesHidden;
        setPostDomSettings(post.postId, { repliesHidden: newRepliesHidden }, true);
    };

    const increaseShowMaxReplies = (increaseAmount: number) => {
        const showMaxReplies = getPostDomSettings(post.postId).showMaxReplies;
        if (showMaxReplies !== undefined) {
            setPostDomSettings(post.postId, { showMaxReplies: showMaxReplies + increaseAmount }, true);
        }
    };

    const toggleReplyDiscussionHandler = (post: Post) => {
        if (isBreakingChangeDisabled) {
            return;
        }

        const postDomSettings = getPostDomSettings(post.postId);

        const newRepliesHidden = !postDomSettings.repliesHidden;

        if (postDomSettings.repliesHidden || postDomSettings.discussReplyToPostId === post.postId) {
            setPostDomSettings(post.postId, { repliesHidden: newRepliesHidden }, true);
        }

        if (!newRepliesHidden || (!postDomSettings.repliesHidden && postDomSettings.discussReplyToPostId !== post.postId)) {
            setDiscussReplyToPostIdHandler(post, post.postId);
        }
    };

    const replyInputOnFocusHandler: FocusEventHandler<HTMLTextAreaElement> = (e) => {
        e.target.rows = 4;
    };

    const replyInputOnBlurHandler: FocusEventHandler<HTMLTextAreaElement> = (e) => {
        if (e.target.value === '') e.target.rows = 1;
    };

    const setDiscussReplyToPostIdHandler = (post: Post, discussReplyToPostId?: string) => {
        setPostDomSettings(post.postId, { discussReplyToPostId }, true);

        if (inputPostDisabled || submitting || isBreakingChangeDisabled) {
            return;
        }

        setTimeout(() => {
            const postTextareaElement = document.getElementById(`post-input-${uniqueKey}-${post.postId}`) as HTMLTextAreaElement;
            postTextareaElement.focus();
        }, SET_NEW_POSTS_ADDED_DELAY);
    };

    const toggleViewMoreHandler = (post: Post, e?: MouseEventLocal) => {
        e?.stopPropagation();

        // Very long text opens the post's or reply's own page, where it shows in full.
        const to = `/post/${post.postId}`;

        if ((post.message?.length ?? 0) > 10000 && !isPostOutlet && to !== location.pathname && !getPendingPost(post.postId)) {
            navigate(to);
        } else {
            const newTextOverflowHidden = !getPostDomSettings(post.postId).textOverflowHidden;
            setPostDomSettings(post.postId, { textOverflowHidden: newTextOverflowHidden }, true);
        }
    };

    // without index, removes all the media
    const removeMediaHandler = (e: MouseEventLocal, location: string, index?: number) => {
        e.stopPropagation();

        postMediaAttachmentsRef.current = withoutMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, index);
        forceUpdate();
    };

    const reorderMediaHandler = (location: string, from: number, to: number) => {
        postMediaAttachmentsRef.current = withMovedMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, from, to);
        forceUpdate();
    };

    // composerPostId: the post, or the reply whose comments it's for, that the composer is under.
    const localSubmitPostHandler = async (e: MouseEventLocal, composerPostId: string, replyToPostId?: string, channelId?: string) => {
        e.stopPropagation();

        const location = `${uniqueKey}-${composerPostId}`;

        const onSend = async (sent: Promise<boolean>) => {
            const { discussReplyToPostId, showMaxReplies } = getPostDomSettings(composerPostId);

            // Your reply shows first, or right after a spotlighted one.
            if (composerPostId === postId) {
                setPostDomSettings(postId, { repliesHidden: false, showMaxReplies: spotlightReplyPostId && showMaxReplies ? showMaxReplies + 1 : showMaxReplies }, true);
            }

            // The comment quoted is no longer, unless the comment isn't sent. By then, its text box may not be on the page.
            if (!discussReplyToPostId) return;

            setPostDomSettings(composerPostId, { discussReplyToPostId: undefined }, true);

            if (!await sent && !getPostDomSettings(composerPostId).discussReplyToPostId) {
                setPostDomSettings(composerPostId, { discussReplyToPostId }, true);
            }
        };

        if (showsCost) {
            handleOpenRpcMakePostModal(e, location, replyToPostId, channelId, onSend);
            return;
        }

        onSend(submitPostHandler(location, replyToPostId, channelId));
    };

    const localSubmitLikeHandler = async (e: MouseEventLocal, location: string, likedPostId: string) => {
        e.stopPropagation();

        if (loginMethod === 'none') {
            openLogin();
            return;
        }

        if (inputPostDisabled || submitting || preV7.isId(likedPostId)) {
            return;
        }

        await submitLikeHandler(location, likedPostId);
    };

    const canTip = (tipToPost: Post) => !inputPostDisabled && !preV7.isId(tipToPost.postId) && !tipToPost.deleted && !getPendingDelete(tipToPost.postId);

    const toggleSendTipHandler = (e: MouseEventLocal, tipToPost: Post) => {
        e.stopPropagation();

        if (loginMethod === 'none') {
            openLogin();
            return;
        }

        if (!canTip(tipToPost)) {
            return;
        }

        setTipToPostId((current) => current === tipToPost.postId ? undefined : tipToPost.postId);
    };

    const renderSendTip = (tipToPost: Post, className: string) => tipToPostId === tipToPost.postId && canTip(tipToPost) && <SendTipComponent
        location={`${uniqueKey}-${tipToPost.postId}`}
        postId={tipToPost.postId}
        onClose={() => setTipToPostId((current) => current === tipToPost.postId ? undefined : current)}
        className={className}
    />;

    // What you sent that isn't in a block yet is faded, and its button says so.
    const withPendingStatus = (label: string, status: PendingStatus | undefined) => status ? `${label} · ${pendingStatusTexts[status]}` : label;
    const fadedIfPending = (status: PendingStatus | undefined) => status ? 'opacity-50' : '';
    // An unlike stays red, as an outline, until it's in a block: yours may be the only like, and a faded grey heart looks the
    // same as one you never liked.
    const likesClassName = (likedPostId: string, likes: Post[]) => {
        const status = getPendingLikeStatus(likedPostId);
        return `${likes.length || status ? 'text-like' : ''} ${fadedIfPending(status)}`;
    };
    const likeLabel = (likedPostId: string) => {
        const status = getPendingLikeStatus(likedPostId);
        return withPendingStatus(status === 'signing' ? 'Cancel' : isPostLikedByYou(likedPostId) ? 'Unlike' : 'Like', status);
    };
    const tipLabel = (status: PendingStatus | undefined) => withPendingStatus('Tip', status);

    // One that isn't in a block yet, or that you're deleting, can't be replied to, liked or tipped, so its buttons are greyed
    // out. In the place of its time, it says so.
    const fadedPostClassName = (pending: PendingPost | PendingDelete | undefined) => pending ? 'opacity-60' : '';
    const pendingActionsClassName = (pending: PendingPost | PendingDelete | undefined) => pending ? 'opacity-40' : '';

    // In the place of its buttons: that it failed, that you have yet to sign it or its delete, or that the page must stay
    // open for its video. Null for others.
    const renderPendingNote = (pending: PendingPost | PendingDelete | undefined, onEdit: (pending: PendingPost) => void) => {
        const className = 'mt-1.5 mb-1 basis-full';

        if (pending?.kind === 'delete') {
            return pending.status === 'signing' ? <div className={`text-[13px]/5 ${className}`}>
                <p className="text-ink-muted">Waiting for you to sign the delete in the Idena Web App.</p>
                <button type="button" className="mt-1 cursor-pointer text-link hover:underline" onClick={() => cancelPendingDeleteHandler(pending.postId)}>Cancel</button>
            </div> : null;
        }

        return pending && (pending.failure || pending.status === 'signing' || holdsPaidPieces(pending.attachments))
            ? <PendingNoteComponent pending={pending} onEdit={() => onEdit(pending)} className={className} />
            : null;
    };

    const focusComposer = (composerLocation: string) => {
        setTimeout(() => document.getElementById(`post-input-${composerLocation}`)?.focus(), SET_NEW_POSTS_ADDED_DELAY);
    };

    // Each goes back in the composer it's from, or in this page's for the same post.
    const editPendingFeedPostHandler = async (pending: PendingPost) => {
        if (!await editPendingHandler(pending.id, pending.location)) return;

        if (pending.path !== location.pathname) navigate(pending.path);
        focusComposer(pending.location);
    };

    const editPendingReplyHandler = async (pending: PendingPost) => {
        const composerLocation = `${uniqueKey}-${postId}`;
        if (!await editPendingHandler(pending.id, composerLocation)) return;

        setPostDomSettings(postId, { replyInputHidden: false }, true);
        focusComposer(composerLocation);
    };

    const editPendingCommentHandler = async (pending: PendingPost, replyPost: Post) => {
        if (!await editPendingHandler(pending.id, `${uniqueKey}-${replyPost.postId}`)) return;

        setDiscussReplyToPostIdHandler(replyPost, pending.post.replyToPostId || undefined);
    };

    // Clicking a post, reply or comment opens its own page. A slow press, such as selecting text, doesn't, and nor do
    // clicks on its buttons, links and composer.
    let mouseClicked = false;

    const handleItemMouseDown = () => {
        mouseClicked = true;
        setTimeout(() => {
            mouseClicked = false;
        }, 500);
    };
    const handleItemClick = (e: MouseEventLocal, itemPostId: string, state?: Record<string, string | undefined>) => {
        if (!mouseClicked || (e.target as Element).closest('a, button, textarea') || getPendingPost(itemPostId)) return;
        const to = `/post/${itemPostId}`;
        if (to !== location.pathname) {
            navigate(to, { state });
        }
    };
    const isOwnPage = (itemPostId: string) => location.pathname === `/post/${itemPostId}`;

    const handleClickAddress = (e: MouseEventLocal, to: string) => {
        e.stopPropagation();
        if (to !== location.pathname) {
            navigate(to);
        }
    };

    const renderMedia = (mediaPost: Post, wrapperClassName: string, mediaClassName: string, gridClassName: string) => {
        if (isPostMediaPending(mediaPost)) {
            return <div className={wrapperClassName}><PendingPostContentComponent post={mediaPost} kind="media" className={gridClassName} /></div>;
        }

        const mediaItems = getPostMediaItems(mediaPost);
        // A viewer logged in with their own node can keep a copy of a long video posted without network storage (see
        // ModalLongVideoKeepCopyComponent). The poster's node keeps its pieces already.
        const canKeepCopy = sessionVerified && loginMethod === 'rpc' && mediaPost.poster !== postersAddress.toLowerCase();
        // Not for a revealed hidden post: a retry caches the post, and hidden content is never cached.
        const retryable = hasRetryablePostMediaError(mediaPost) && !getPostHiddenStatus(mediaPost);
        const notShownCount = countPostMediaNotShown(mediaPost.media ?? '');

        return mediaItems.length > 0 && <div className={`${wrapperClassName} ${retryable ? 'flex flex-wrap items-center gap-x-3 gap-y-2' : ''}`}>
            <MediaGalleryComponent
                files={mediaItems.map((item) => item.file)}
                cids={mediaItems.map((item) => item.cid)}
                canKeepCopy={canKeepCopy}
                singleClassName={mediaClassName}
                gridClassName={gridClassName}
                onExpandImage={(e, index) => handleExpandImageModal(e, mediaItems, index)}
            />
            {retryable && <MediaRetryButtonComponent onRetry={() => retryPostMediaHandler(mediaPost.postId)} />}
            {hasPostVideoError(mediaPost) && <p className="mt-1 basis-full text-[13px] text-ink-muted">{`${mediaItems.length > 1 ? 'A video in this post' : 'This video'} could not be loaded. The node keeping it may be offline, so try again later.`}</p>}
            {notShownCount > 0 && <p className="mt-1 basis-full text-[13px] text-ink-muted">{`This post holds ${notShownCount} more media, not shown: up to ${MAX_POST_MEDIA_ITEMS} are shown per post.`}</p>}
        </div>;
    };

    const topic = getTopicFromChannelId(post.channelId);
    const showTopic = !!topic && location.pathname !== `/topics/${topic}` && !showAsPlaceholder;
    const rootRepliesToggle = replyComments.length ? <button type="button" className="cursor-pointer text-link hover:underline" onClick={(e) => toggleShowRepliesHandler(e, post, replyComments.map(replyPost => replyPost.postId))}>{showReplies ? 'Hide replies' : `Show replies (${totalNumberOfReplies})`}</button> : null;

    // Lists filter removed posts out before rendering; this only guards against one slipping through.
    if (resolveDisplay(postId) === 'removed') {
        return null;
    }

    return (<>
        <div className="border-b border-line">
            {showTopic && <div className="flex gap-3 px-4 pt-3 text-[13px]/4 font-bold text-ink-muted">
                <div className="flex w-10 flex-none justify-end"><TopicsIcon className="size-4" /></div>
                <Link to={`/topics/${topic}`} className="min-w-0 truncate hover:underline">{getDisplayTopic(topic)}</Link>
            </div>}
            <div className={`flex px-4 ${showTopic ? 'pt-1' : 'pt-3'} ${isPostOutlet ? 'flex-wrap items-center gap-x-3' : 'gap-3'} ${!isPostOutlet && !pendingPost ? 'hover:cursor-pointer' : ''} ${isRevealed ? 'bg-ink/[0.04]' : ''}`} onMouseDown={handleItemMouseDown} onClick={(e) => handleItemClick(e, postId, { spotlightReplyPostId, spotlightDiscussionPostId })}>
                <div className={isPostOutlet ? 'contents' : 'flex flex-none flex-col items-center'}>
                    {showAsPlaceholder ? <div className="size-10 flex-none rounded-full bg-surface" /> : <ObjectUrlImageComponent className={`size-10 ${avatarClassName}`} file={posterPic} onClick={(e) => handleClickAddress(e, `/profile/${post.poster}`)} />}
                    {!isPostOutlet && showReplies && replyComments.length > 0 && <div className="mt-1 w-0.5 flex-1 bg-line"></div>}
                </div>
                {showAsPlaceholder ? <div className={isPostOutlet ? 'min-w-0 flex-1 pb-3' : 'min-w-0 flex-1 pb-2'}>
                    <p className="pt-2.5 text-[15px]/5 text-ink-muted">{placeholderText(post)}{renderShowLink(post)}</p>
                    {replyComments.length ? <button type="button" className="mt-1 cursor-pointer text-[13px] text-link hover:underline" onClick={(e) => toggleShowRepliesHandler(e, post, replyComments.map(replyPost => replyPost.postId))}>{showReplies ? 'Hide replies' : `Show replies (${totalNumberOfReplies})`}</button> : null}
                </div> : <div className={isPostOutlet ? 'contents' : 'min-w-0 flex-1 pb-1'}>
                    <div className={`mb-1 min-w-0 text-[15px]/5 ${isPostOutlet ? 'flex-1' : 'flex flex-wrap items-center gap-x-1 sm:flex-nowrap'}`}>
                        <span className={`cursor-pointer font-bold text-ink hover:underline ${isPostOutlet ? 'block w-fit max-w-full truncate' : 'whitespace-nowrap'}`} onClick={(e) => handleClickAddress(e, `/profile/${post.poster}`)}>{getDisplayAddress(post.poster, postersRef.current[post.poster])}</span>
                        <span className={`truncate text-ink-muted ${isPostOutlet ? 'block' : 'min-w-0 max-sm:order-last max-sm:basis-full max-sm:text-[13px]/4'}`}>{`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}</span>
                        {!isPostOutlet && <>
                            <span className="text-ink-muted" aria-hidden="true">·</span>
                            {pending ? <PendingStatusComponent pending={pending} className="h-[30px]" /> : <>
                                <a className="whitespace-nowrap text-ink-muted hover:underline" href={`https://scan.idena.io/transaction/${post.txHash}`} target="_blank" rel="noopener noreferrer" title={`${displayDate}, ${displayTime}`} onClick={(e) => e.stopPropagation()}>{getDisplayTimeAgo(post.timestamp)}</a>
                                <PostMenuComponent post={post} />
                            </>}
                        </>}
                    </div>
                    {isPostOutlet && (pending ? <PendingStatusComponent pending={pending} className="h-[30px] text-[15px]/5" /> : <PostMenuComponent post={post} />)}
                    {isPostTextPending(post) ? <PendingPostContentComponent post={post} kind="text" className={`basis-full ${isPostOutlet ? 'mt-3' : ''}`} /> : <p className={`min-w-0 basis-full text-ink [word-break:break-word] ${isPostOutlet ? 'mt-3 text-[17px]/6' : 'text-[15px]/5'} ${fadedPostClassName(pending)}`}><TaggedTextComponent lines={messageLinesDisplay} />{showTruncatedMessageLines && <span> <a className="cursor-pointer whitespace-nowrap text-link hover:underline" onClick={(e) => toggleViewMoreHandler(post, e)}>Show more</a></span>}</p>}
                    {renderMedia(post, `mt-3 min-w-0 basis-full ${fadedPostClassName(pending)}`, 'max-h-120 max-w-full sm:max-w-100 size-auto rounded-2xl border border-line', 'w-full sm:max-w-100')}
                    {isPostOutlet && <div className="basis-full py-4 text-[15px] text-ink-muted">
                        <a className="hover:underline" href={`https://scan.idena.io/transaction/${post.txHash}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{`${displayTime} · ${getDisplayFullDate(post.timestamp)}`}</a>
                    </div>}
                    {isRevealed ? renderRevealedBar(post, rootRepliesToggle) : renderPendingNote(pending, editPendingFeedPostHandler) ?? <div inert={!!pending} className={`flex basis-full text-[13px] text-ink-muted ${isPostOutlet ? 'justify-between border-t border-line px-1 py-1' : 'mt-1 -ml-2 max-w-[425px]'} ${pendingActionsClassName(pending)}`}>
                        <div className={`flex items-center ${isPostOutlet ? '' : 'flex-1'} ${replyComments.length ? 'text-comment' : ''}`}>
                            <button type="button" aria-label="Reply" title="Reply" className={`${actionButtonClassName} hover:bg-comment/20 hover:text-comment`} onClick={(e) => toggleShowReplyInputHandler(e, post)}>
                                <ReplyIcon className={isPostOutlet ? 'size-[22.5px]' : 'size-[18.75px]'} />
                            </button>
                            {replyComments.length ? <button type="button" className={actionCountClassName} onClick={(e) => toggleShowRepliesHandler(e, post, replyComments.map(replyPost => replyPost.postId))}>{totalNumberOfReplies}<span className="sr-only"> replies</span></button> : null}
                        </div>
                        <div className={`flex items-center ${isPostOutlet ? '' : 'flex-1'} ${likesClassName(post.postId, replyLikes)}`}>
                            <button type="button" aria-label={likeLabel(post.postId)} title={likeLabel(post.postId)} className={`${actionButtonClassName} hover:bg-like/20 hover:text-like ${submittingLike === `${uniqueKey}-${post.postId}` ? 'bg-like/10 text-like' : ''}`} onClick={(e) => localSubmitLikeHandler(e, `${uniqueKey}-${post.postId}`, post.postId)}>
                                <HeartIcon className={isPostOutlet ? 'size-[22.5px]' : 'size-[18.75px]'} filled={isPostLikedByYou(post.postId)} />
                            </button>
                            {replyLikes.length ? <button type="button" className={actionCountClassName} onClick={(e) => handleOpenLikesModal(e, replyLikes)}>{replyLikes.length}<span className="sr-only"> likes</span></button> : null}
                        </div>
                        <div className={`flex items-center ${isPostOutlet ? '' : 'flex-1'} ${postTips.totalAmount ? 'text-tip' : ''} ${fadedIfPending(postTips.pendingStatus)}`}>
                            <button type="button" aria-label={tipLabel(postTips.pendingStatus)} title={tipLabel(postTips.pendingStatus)} aria-expanded={tipToPostId === post.postId} className={`${actionButtonClassName} hover:bg-tip/20 hover:text-tip ${submittingTip === `${uniqueKey}-${post.postId}` ? 'bg-tip/10 text-tip' : ''}`} onClick={(e) => toggleSendTipHandler(e, post)}>
                                <TipIcon className={isPostOutlet ? 'size-[22.5px]' : 'size-[18.75px]'} />
                            </button>
                            {postTips.totalAmount ? <button type="button" className={actionCountClassName} onClick={(e) => handleOpenTipsModal(e, postTips.tips)}>{getDisplayTipAmount(postTips.totalAmount)} iDNA</button> : null}
                        </div>
                    </div>}
                    {!isRevealed && renderSendTip(post, `basis-full ${isPostOutlet ? 'border-t border-line py-3' : 'pt-1 pb-2'}`)}
                    {!isBreakingChangeDisabled && showReplyInput && !isRevealed && <div className={`basis-full cursor-auto ${isPostOutlet ? 'border-t border-line pt-1 pb-3' : 'pb-2'}`} onClick={(e) => e.stopPropagation()}>
                        {!sessionVerified ? <LoginPromptComponent action="reply" className="mt-1" /> : <>
                            <OwnBanNoticeComponent postersAddress={postersAddress} className="mt-2" />
                            <TagTextareaComponent
                                id={`post-input-${uniqueKey}-${post.postId}`}
                                rows={1}
                                className="block w-full field-sizing-content min-h-[29px] max-h-[520px] resize-none border-b border-line bg-transparent py-2 text-[15px]/5 text-ink outline-none placeholder:text-ink-muted focus:border-accent scrollbar-thin"
                                placeholder="Post your reply"
                                disabled={inputPostDisabled || submitting || !!pending}
                                onFocus={replyInputOnFocusHandler}
                                onBlur={replyInputOnBlurHandler}
                                onClick={(e) => e.stopPropagation()}
                            />
                            {postMediaAttachments.length ? <div className="mt-3">
                                <MediaGalleryComponent
                                    files={postMediaAttachments.map((attachment) => attachment.file)}
                                    singleClassName="max-h-100 max-w-full sm:max-w-92 size-auto rounded-2xl border border-line"
                                    gridClassName="w-full sm:max-w-92"
                                    onRemove={(e, index) => removeMediaHandler(e, `${uniqueKey}-${post.postId}`, index)}
                                    onReorder={(from, to) => reorderMediaHandler(`${uniqueKey}-${post.postId}`, from, to)}
                                />
                            </div> : null}
                            <div className="pt-2">
                                <ComposerToolbarComponent
                                    compact
                                    attachmentCount={postMediaAttachments.length}
                                    maxAttachments={getMaxPostMedia(postMediaAttachments)}
                                    onAddImage={(e) => handleOpenAddMediaModal(e, `${uniqueKey}-${post.postId}`, 'post')}
                                    onRemoveImage={(e) => removeMediaHandler(e, `${uniqueKey}-${post.postId}`)}
                                    submitText={storingFiles?.attachmentId === `post-${uniqueKey}-${post.postId}` ? getStoringText(storingFiles) : submittingPost === `${uniqueKey}-${post.postId}` ? '...' : 'Reply'}
                                    onSubmit={(e) => localSubmitPostHandler(e, post.postId, post.postId)}
                                    submitDisabled={inputPostDisabled || submitting || !!pending}
                                    warning={getComposerWarning(`${uniqueKey}-${post.postId}`)}
                                />
                            </div>
                        </>}
                    </div>}
                </div>}
            </div>
            {showReplies && <div>
                <ul>
                    {visibleReplyComments.map((replyPost, index) => {

                        const pendingReply = getPendingPost(replyPost.postId) ?? getPendingDelete(replyPost.postId);
                        const postTips = getPostTips(replyPost.postId);
                        const posterDisplayAddress = getDisplayAddress(replyPost.poster, postersRef.current[replyPost.poster]);
                        const posterStake = replyPost.posterDetails_atTimeOfPost.stake;
                        const posterState = replyPost.posterDetails_atTimeOfPost.state;
                        const posterAge = replyPost.posterDetails_atTimeOfPost.age;
                        const posterPic = getProfilePic(postersRef.current[replyPost.poster], posterState);
                        const { displayDate, displayTime } = getDisplayDateTime(replyPost.timestamp);
                        const { messageLines, textOverflows, truncatedMessageLines } = getMessageLines(shownMessage(replyPost), true, 3);
                        const postDomSettingsItem = getPostDomSettings(replyPost.postId);

                        const showTruncatedMessageLines = textOverflows === true && postDomSettingsItem.textOverflowHidden === true;

                        const messageLinesDisplay = showTruncatedMessageLines ? truncatedMessageLines : messageLines;

                        const postMediaAttachments = postMediaAttachmentsRef.current[`post-${uniqueKey}-${replyPost.postId}`] ?? [];

                        const showDiscussion = !postDomSettingsItem.repliesHidden;
                        const discussParentId = discussPrefix + replyPost.postId;

                        const discussionPostComments = discussionPostsAll[discussParentId].discussionPostComments;
                        const discussionPostLikes = discussionPostsAll[discussParentId].discussionPostLikes;

                        const likesForReplyPost = getLikes(replyPost.postId, discussionPostLikes.filter(like => like.replyToPostId === replyPost.postId));

                        const discussReplyToPostId = postDomSettingsItem.discussReplyToPostId;
                        const discussReplyToPost = discussReplyToPostId && postsRef.current[discussReplyToPostId!];

                        const isSpotlightReply = !!spotlightReplyPostId && replyPost.postId === spotlightReplyPostId;
                        const replyIsPlaceholder = resolveDisplay(replyPost.postId) === 'placeholder';
                        const replyIsRevealed = replyIsPlaceholder && revealedPostIdsRef.current.has(replyPost.postId);
                        const replyShowAsPlaceholder = replyIsPlaceholder && !replyIsRevealed;
                        const commentsToggle = <button type="button" className="cursor-pointer text-link hover:underline" onClick={() => toggleShowDiscussionHandler(replyPost)}>{showDiscussion ? 'Hide comments' : `Show comments (${countPosts(discussionPostComments)})`}</button>;

                        const addAttrs = {
                            ...( isSpotlightReply && spotlightDiscussionPostId && { id: `spotlight-comment-${uniqueKey}-${spotlightReplyPostId}-${spotlightDiscussionPostId}`}),
                        };

                        return (
                            <li key={getPostListKey(replyPost.postId)} className={isPostOutlet ? 'border-t border-line' : ''}>
                                <div className={`flex gap-3 px-4 pb-1 ${isPostOutlet ? 'pt-3' : 'pt-1'} ${isOwnPage(replyPost.postId) || getPendingPost(replyPost.postId) ? '' : 'cursor-pointer'} ${isSpotlightReply && !spotlightDiscussionPostId ? 'bg-ink/10' : ''} ${replyIsRevealed ? 'bg-ink/[0.04]' : ''}`} onMouseDown={handleItemMouseDown} onClick={(e) => handleItemClick(e, replyPost.postId)}>
                                    <div className="flex flex-none flex-col items-center">
                                        {replyShowAsPlaceholder ? <div className="size-10 flex-none rounded-full bg-surface" /> : <ObjectUrlImageComponent className={`size-10 ${avatarClassName}`} file={posterPic} onClick={(e) => handleClickAddress(e, `/profile/${replyPost.poster}`)} />}
                                        {!isPostOutlet && index < replyComments.length - 1 && <div className="mt-1 w-0.5 flex-1 bg-line"></div>}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        {replyShowAsPlaceholder ? <>
                                            <p className="pt-2.5 text-[15px]/5 text-ink-muted">{placeholderText(replyPost)}{renderShowLink(replyPost)}</p>
                                            <button type="button" className="mt-1 mb-1 cursor-pointer text-[13px] text-link hover:underline" onClick={() => toggleShowDiscussionHandler(replyPost)}>{showDiscussion ? 'Hide comments' : `Show comments (${countPosts(discussionPostComments)})`}</button>
                                        </> : <>
                                            <div className="flex flex-wrap items-center gap-x-1 text-[15px]/5 sm:flex-nowrap">
                                                <span className="cursor-pointer whitespace-nowrap font-bold text-ink hover:underline" onClick={(e) => handleClickAddress(e, `/profile/${replyPost.poster}`)}>{posterDisplayAddress}</span>
                                                <span className="min-w-0 truncate text-ink-muted max-sm:order-last max-sm:basis-full max-sm:text-[13px]/4" title={`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}>{`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}</span>
                                                <span className="text-ink-muted" aria-hidden="true">·</span>
                                                {pendingReply ? <PendingStatusComponent pending={pendingReply} className="h-[30px]" /> : <>
                                                    <a className="whitespace-nowrap text-ink-muted hover:underline" href={`https://scan.idena.io/transaction/${replyPost.txHash}`} target="_blank" rel="noopener noreferrer" title={`${displayDate}, ${displayTime}`}>{getDisplayTimeAgo(replyPost.timestamp)}</a>
                                                    <PostMenuComponent post={replyPost} />
                                                </>}
                                            </div>
                                            {isPostTextPending(replyPost) ? <PendingPostContentComponent post={replyPost} kind="text" /> : <p className={`text-[15px]/5 text-ink [word-break:break-word] ${fadedPostClassName(pendingReply)}`}><TaggedTextComponent lines={messageLinesDisplay} />{showTruncatedMessageLines && <span> <a className="cursor-pointer whitespace-nowrap text-link hover:underline" onClick={(e) => toggleViewMoreHandler(replyPost, e)}>Show more</a></span>}</p>}
                                            {renderMedia(replyPost, `mt-3 ${fadedPostClassName(pendingReply)}`, 'max-h-100 max-w-full sm:max-w-92 size-auto rounded-2xl border border-line', 'w-full sm:max-w-92')}
                                            {replyIsRevealed ? renderRevealedBar(replyPost, commentsToggle) : renderPendingNote(pendingReply, editPendingReplyHandler) ?? <div inert={!!pendingReply} className={`mt-1 -ml-2 flex max-w-[425px] text-[13px] text-ink-muted ${pendingActionsClassName(pendingReply)}`}>
                                                <div className={`flex flex-1 items-center ${discussionPostComments.length || showDiscussion ? 'text-comment' : ''}`}>
                                                    <button type="button" aria-label="Comment" title="Comment" className={`${actionButtonClassName} hover:bg-comment/20 hover:text-comment`} onClick={() => toggleReplyDiscussionHandler(replyPost)}>
                                                        <ReplyIcon className="size-[18.75px]" />
                                                    </button>
                                                    {discussionPostComments.length || showDiscussion ? <button type="button" className={actionCountClassName} onClick={() => toggleShowDiscussionHandler(replyPost)}>{countPosts(discussionPostComments)}<span className="sr-only"> comments</span></button> : null}
                                                </div>
                                                <div className={`flex flex-1 items-center ${likesClassName(replyPost.postId, likesForReplyPost)}`}>
                                                    <button type="button" aria-label={likeLabel(replyPost.postId)} title={likeLabel(replyPost.postId)} className={`${actionButtonClassName} hover:bg-like/20 hover:text-like ${submittingLike === `${uniqueKey}-${replyPost.postId}` ? 'bg-like/10 text-like' : ''}`} onClick={(e) => localSubmitLikeHandler(e, `${uniqueKey}-${replyPost.postId}`, replyPost.postId)}>
                                                        <HeartIcon className="size-[18.75px]" filled={isPostLikedByYou(replyPost.postId)} />
                                                    </button>
                                                    {likesForReplyPost.length ? <button type="button" className={actionCountClassName} onClick={(e) => handleOpenLikesModal(e, likesForReplyPost)}>{likesForReplyPost.length}<span className="sr-only"> likes</span></button> : null}
                                                </div>
                                                <div className={`flex flex-1 items-center ${postTips.totalAmount ? 'text-tip' : ''} ${fadedIfPending(postTips.pendingStatus)}`}>
                                                    <button type="button" aria-label={tipLabel(postTips.pendingStatus)} title={tipLabel(postTips.pendingStatus)} aria-expanded={tipToPostId === replyPost.postId} className={`${actionButtonClassName} hover:bg-tip/20 hover:text-tip ${submittingTip === `${uniqueKey}-${replyPost.postId}` ? 'bg-tip/10 text-tip' : ''}`} onClick={(e) => toggleSendTipHandler(e, replyPost)}>
                                                        <TipIcon className="size-[18.75px]" />
                                                    </button>
                                                    {postTips.totalAmount ? <button type="button" className={actionCountClassName} onClick={(e) => handleOpenTipsModal(e, postTips.tips)}>{getDisplayTipAmount(postTips.totalAmount)} iDNA</button> : null}
                                                </div>
                                            </div>}
                                            {!replyIsRevealed && renderSendTip(replyPost, 'pt-1 pb-2')}
                                        </>}
                                        {/* Clicks in the comments don't open the reply's page: a comment opens its own. Its own background keeps a
                                            spotlighted reply's highlight off its comments. */}
                                        {showDiscussion && <div className="mt-1 mb-2 cursor-auto overflow-hidden border border-line bg-canvas" onClick={(e) => e.stopPropagation()}>
                                            <ul {...addAttrs} id={`spotlight-discussion-${uniqueKey}-${spotlightReplyPostId}-${spotlightDiscussionPostId}`} className="relative flex flex-col flex-col-reverse max-h-100 overflow-y-auto scrollbar-thin">
                                                {discussionPostComments.length === 0 && <li className="py-3"><p className="text-center text-[13px] text-ink-muted">No comments yet</p></li>}
                                                {discussionPostComments.map((discussionPost) => {
                                                    const pendingComment = getPendingPost(discussionPost.postId) ?? getPendingDelete(discussionPost.postId);
                                                    const postTips = getPostTips(discussionPost.postId);
                                                    const posterDisplayAddress = getDisplayAddressShort(discussionPost.poster, postersRef.current[discussionPost.poster]);
                                                    const posterStake = discussionPost.posterDetails_atTimeOfPost.stake;
                                                    const posterState = discussionPost.posterDetails_atTimeOfPost.state;
                                                    const posterAge = discussionPost.posterDetails_atTimeOfPost.age;
                                                    const posterPic = getProfilePic(postersRef.current[discussionPost.poster], posterState);
                                                    const { displayDate, displayTime } = getDisplayDateTime(discussionPost.timestamp);
                                                    const { messageLines } = getMessageLines(shownMessage(discussionPost));
                                                    const replyToPost = postsRef.current[discussionPost.replyToPostId];
                                                    const replyToPostPosterState = replyToPost?.posterDetails_atTimeOfPost.state;
                                                    const replyToPostPosterPic = getProfilePic(postersRef.current[replyToPost?.poster], replyToPostPosterState);
                                                    const replyToPostHidden = !!replyToPost && resolveDisplay(replyToPost.postId) !== 'visible';
                                                    const commentIsPlaceholder = resolveDisplay(discussionPost.postId) === 'placeholder';
                                                    const commentIsRevealed = commentIsPlaceholder && revealedPostIdsRef.current.has(discussionPost.postId);
                                                    const commentShowAsPlaceholder = commentIsPlaceholder && !commentIsRevealed;
                                                    const likesForDiscussionPost = getLikes(discussionPost.postId, discussionPostLikes.filter(like => like.replyToPostId === discussionPost.postId));

                                                    const isSpotlightDiscussionPost = discussionPost.postId === spotlightDiscussionPostId;

                                                    const addAttrs = {
                                                        ...( isSpotlightDiscussionPost && { id: `spotlight-comment-${uniqueKey}-${spotlightReplyPostId}-${spotlightDiscussionPostId}`}),
                                                    };

                                                    return (
                                                        <li {...addAttrs} key={getPostListKey(discussionPost.postId)} className={`px-3 py-2 ${isOwnPage(discussionPost.postId) || getPendingPost(discussionPost.postId) ? '' : 'cursor-pointer'} ${isSpotlightDiscussionPost ? 'bg-ink/10' : ''} ${commentIsRevealed ? 'bg-ink/[0.04]' : ''}`} onMouseDown={handleItemMouseDown} onClick={(e) => handleItemClick(e, discussionPost.postId)}>
                                                            {replyToPost && <div className="flex items-center gap-1 text-[13px]/5 text-ink-muted">
                                                                <div className="ml-4 h-2.5 w-4 flex-none self-end rounded-tl border-t border-l border-line-strong"></div>
                                                                {replyToPostHidden ? <div className="size-4 flex-none rounded-full bg-surface" /> : <ObjectUrlImageComponent className="size-4 flex-none rounded-full bg-surface object-cover" file={replyToPostPosterPic} />}
                                                                <p className="min-w-0 truncate">{replyToPostHidden ? placeholderText(replyToPost) : getTextWithDisplayTags(getMessageLines(shownMessage(replyToPost)).messageLines[0], postersRef.current)}</p>
                                                            </div>}
                                                            {commentShowAsPlaceholder ? <div className="flex items-center gap-2">
                                                                <div className="size-8 flex-none rounded-full bg-surface" />
                                                                <p className="min-w-0 flex-1 text-[14px]/5 text-ink-muted">{placeholderText(discussionPost)}{renderShowLink(discussionPost)}</p>
                                                            </div> : <div className="flex gap-2">
                                                                <ObjectUrlImageComponent className={`size-8 ${avatarClassName}`} file={posterPic} onClick={(e) => handleClickAddress(e, `/profile/${discussionPost.poster}`)} />
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="flex items-center gap-1 text-[14px]/5">
                                                                        <span className="cursor-pointer whitespace-nowrap font-bold text-ink hover:underline" onClick={(e) => handleClickAddress(e, `/profile/${discussionPost.poster}`)}>{posterDisplayAddress}</span>
                                                                        <span className="min-w-0 truncate text-[13px] text-ink-muted" title={`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}>{`Age ${posterAge} · ${getIdentityStatus(posterState)} · Stake ${posterStake}`}</span>
                                                                        <span className="text-[13px] text-ink-muted" aria-hidden="true">·</span>
                                                                        {pendingComment ? <PendingStatusComponent pending={pendingComment} className="h-[25px] text-[13px]" /> : <>
                                                                            <a className="whitespace-nowrap text-[13px] text-ink-muted hover:underline" href={`https://scan.idena.io/transaction/${discussionPost.txHash}`} target="_blank" rel="noopener noreferrer" title={`${displayDate}, ${displayTime}`}>{getDisplayTimeAgo(discussionPost.timestamp)}</a>
                                                                            <PostMenuComponent post={discussionPost} small />
                                                                        </>}
                                                                    </div>
                                                                    <div className={`max-h-[9999px] text-[14px]/5 text-ink ${fadedPostClassName(pendingComment)}`}>
                                                                        {isPostTextPending(discussionPost) ? <PendingPostContentComponent post={discussionPost} kind="text" /> : <p className="[word-break:break-word]"><TaggedTextComponent lines={messageLines} /></p>}
                                                                    </div>
                                                                    {renderMedia(discussionPost, `mt-2 ${fadedPostClassName(pendingComment)}`, 'max-h-80 max-w-full sm:max-w-74 size-auto rounded-2xl border border-line', 'w-full sm:max-w-74')}
                                                                    {commentIsRevealed ? renderRevealedBar(discussionPost) : renderPendingNote(pendingComment, (pending) => editPendingCommentHandler(pending, replyPost)) ?? <div inert={!!pendingComment} className={`-ml-1.5 flex gap-4 text-[13px] text-ink-muted ${pendingActionsClassName(pendingComment)}`}>
                                                                        <button type="button" aria-label="Reply" title="Reply" className={`${commentActionButtonClassName} hover:bg-comment/20 hover:text-comment`} onClick={() => setDiscussReplyToPostIdHandler(replyPost, discussionPost.postId)}>
                                                                            <ReplyIcon className="size-4" />
                                                                        </button>
                                                                        <div className={`flex items-center ${likesClassName(discussionPost.postId, likesForDiscussionPost)}`}>
                                                                            <button type="button" aria-label={likeLabel(discussionPost.postId)} title={likeLabel(discussionPost.postId)} className={`${commentActionButtonClassName} hover:bg-like/20 hover:text-like ${submittingLike === `${uniqueKey}-${discussionPost.postId}` ? 'bg-like/10 text-like' : ''}`} onClick={(e) => localSubmitLikeHandler(e, `${uniqueKey}-${discussionPost.postId}`, discussionPost.postId)}>
                                                                                <HeartIcon className="size-4" filled={isPostLikedByYou(discussionPost.postId)} />
                                                                            </button>
                                                                            {likesForDiscussionPost.length ? <button type="button" className="-ml-0.5 cursor-pointer hover:underline" onClick={(e) => handleOpenLikesModal(e, likesForDiscussionPost)}>{likesForDiscussionPost.length}<span className="sr-only"> likes</span></button> : null}
                                                                        </div>
                                                                        <div className={`flex items-center ${postTips.totalAmount ? 'text-tip' : ''} ${fadedIfPending(postTips.pendingStatus)}`}>
                                                                            <button type="button" aria-label={tipLabel(postTips.pendingStatus)} title={tipLabel(postTips.pendingStatus)} aria-expanded={tipToPostId === discussionPost.postId} className={`${commentActionButtonClassName} hover:bg-tip/20 hover:text-tip ${submittingTip === `${uniqueKey}-${discussionPost.postId}` ? 'bg-tip/10 text-tip' : ''}`} onClick={(e) => toggleSendTipHandler(e, discussionPost)}>
                                                                                <TipIcon className="size-4" />
                                                                            </button>
                                                                            {postTips.totalAmount ? <button type="button" className="-ml-0.5 cursor-pointer hover:underline" onClick={(e) => handleOpenTipsModal(e, postTips.tips)}>{getShortDisplayTipAmount(postTips.totalAmount)}<span className="sr-only"> iDNA</span></button> : null}
                                                                        </div>
                                                                    </div>}
                                                                    {!commentIsRevealed && renderSendTip(discussionPost, 'pt-1 pb-1')}
                                                                </div>
                                                            </div>}
                                                        </li>
                                                    );
                                                })}
                                            </ul>
                                            {!isBreakingChangeDisabled && <>
                                                {discussReplyToPost && <div className="flex items-center gap-2 border-t border-line px-3 py-1.5 text-[13px] text-ink-muted">
                                                    {resolveDisplay(discussReplyToPost!.postId) === 'visible'
                                                        ? <p className="min-w-0 flex-1 truncate">Replying to <span className="text-link">{getDisplayAddressShort(discussReplyToPost!.poster, postersRef.current[discussReplyToPost!.poster])}</span>: {getTextWithDisplayTags(getMessageLines(shownMessage(discussReplyToPost!)).messageLines[0], postersRef.current)}</p>
                                                        : <p className="min-w-0 flex-1 truncate">Replying to: {placeholderText(discussReplyToPost!)}</p>}
                                                    <button type="button" aria-label="Cancel reply" title="Cancel reply" className="inline-flex size-6 flex-none cursor-pointer items-center justify-center rounded-full text-ink hover:bg-ink/10" onClick={() => setDiscussReplyToPostIdHandler(replyPost)}>
                                                        <CloseIcon className="size-3.5" />
                                                    </button>
                                                </div>}
                                                <div className="border-t border-line px-3 py-2">
                                                    {!sessionVerified ? <LoginPromptComponent action="comment" className="py-0" /> : <>
                                                        <OwnBanNoticeComponent postersAddress={postersAddress} className="mb-2" />
                                                        <TagTextareaComponent
                                                            id={`post-input-${uniqueKey}-${replyPost.postId}`}
                                                            rows={2}
                                                            className="block w-full field-sizing-content min-h-[26px] max-h-[312px] resize-none bg-transparent py-1 text-[14px]/5 text-ink outline-none placeholder:text-ink-muted scrollbar-thin"
                                                            placeholder="Post your comment"
                                                            disabled={inputPostDisabled || submitting || !!pendingReply}
                                                        />
                                                        {postMediaAttachments.length > 0 && <div className="my-2">
                                                            <MediaGalleryComponent
                                                                files={postMediaAttachments.map((attachment) => attachment.file)}
                                                                singleClassName="max-h-80 max-w-full sm:max-w-74 size-auto rounded-2xl border border-line"
                                                                gridClassName="w-full sm:max-w-74"
                                                                onRemove={(e, index) => removeMediaHandler(e, `${uniqueKey}-${replyPost.postId}`, index)}
                                                                onReorder={(from, to) => reorderMediaHandler(`${uniqueKey}-${replyPost.postId}`, from, to)}
                                                            />
                                                        </div>}
                                                        <div className="pt-1">
                                                            <ComposerToolbarComponent
                                                                compact
                                                                attachmentCount={postMediaAttachments.length}
                                                                maxAttachments={getMaxPostMedia(postMediaAttachments)}
                                                                onAddImage={(e) => handleOpenAddMediaModal(e, `${uniqueKey}-${replyPost.postId}`, 'post')}
                                                                onRemoveImage={(e) => removeMediaHandler(e, `${uniqueKey}-${replyPost.postId}`)}
                                                                submitText={storingFiles?.attachmentId === `post-${uniqueKey}-${replyPost.postId}` ? getStoringText(storingFiles) : submittingPost === `${uniqueKey}-${replyPost.postId}` ? '...' : 'Reply'}
                                                                onSubmit={(e) => localSubmitPostHandler(e, replyPost.postId, discussReplyToPostId, discussParentId)}
                                                                submitDisabled={inputPostDisabled || submitting || !!pendingReply}
                                                                warning={getComposerWarning(`${uniqueKey}-${replyPost.postId}`)}
                                                            />
                                                        </div>
                                                    </>}
                                                </div>
                                            </>}
                                        </div>}
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ul>
                {isPostOutlet && hasMoreReplies && <div ref={repliesSentinelRef} className="h-px" aria-hidden="true" />}
                {showMaxReplies !== undefined && replyComments.length > showMaxReplies && <button type="button" className="block w-full cursor-pointer py-3 pr-4 pl-[68px] text-left text-[15px] text-link hover:bg-ink/[0.03]" onClick={() => increaseShowMaxReplies(10)}>Show more replies</button>}
            </div>}
        </div>
    </>);
}

export default PostComponent;
