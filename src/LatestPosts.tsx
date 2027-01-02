import { Navigate, useLocation, useNavigate, useParams } from 'react-router';
import { useAppContext } from './AppContext';
import PostComponent from './components/PostComponent';
import { type MouseEventLocal } from './App.exports';
import { useReducer } from 'react';
import SortPostsByComponent from './components/SortPostsByComponent';
import MediaGalleryComponent from './components/MediaGalleryComponent';
import ObjectUrlImageComponent from './components/ObjectUrlImageComponent';
import PageHeaderComponent from './components/PageHeaderComponent';
import ComposerToolbarComponent from './components/ComposerToolbarComponent';
import LoginPromptComponent from './components/LoginPromptComponent';
import { getMaxPostMedia, getProfilePic, withMovedMediaAttachment, withoutMediaAttachment } from './logic/utils';
import { useInfiniteScroll } from './logic/useInfiniteScroll';
import { getDisplayTopic, getTopicChannelId, getTopicFromChannelId, isValidTopicName } from './logic/topics';
import { createPostDisplayResolverFromRefs } from './logic/postDisplay';
import { getStoringText } from './logic/storePacing';
import OwnBanNoticeComponent from './components/OwnBanNoticeComponent';
import TagTextareaComponent from './components/TagTextareaComponent';

// The home feed, or with a topic in the URL (/topics/:topic) the feed of that topic's posts.
function LatestPosts() {
    const location = useLocation();
    const navigate = useNavigate();
    const { topic: topicParam } = useParams();

    const { key: locationKey } = location;

    const topic = topicParam?.toLowerCase();
    const topicValid = !topic || isValidTopicName(topic);

    const {
        latestPosts,
        latestActivity,
        getPendingPosts,
        getPostListKey,
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        postersRef,
        inputPostDisabled,
        submitting,
        submitPostHandler,
        submittingPost,
        storingFiles,
        getComposerWarning,
        browserStateHistoryRef,
        setBrowserStateHistorySettings,
        handleOpenAddMediaModal,
        showsCost,
        handleOpenRpcMakePostModal,
        postMediaAttachmentsRef,
        sessionVerified,
        postersAddress,
    } = useAppContext();

    const [, forceUpdate] = useReducer(x => x + 1, 0);

    if (!browserStateHistoryRef.current[locationKey]?.sortPostsBy) {
        setBrowserStateHistorySettings({ sortPostsBy: 'latest-posts' });
    }

    const sortPostsBy = browserStateHistoryRef.current[locationKey].sortPostsBy;

    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);
    const isInTopic = (postId: string) => getTopicFromChannelId(postsRef.current[postId]?.channelId ?? '') === topic;
    const feedPostIds = (sortPostsBy === 'latest-posts' ? latestPosts : latestActivity).filter((postId) => resolveDisplay(postId) !== 'removed');
    const postIds = topic ? (topicValid ? feedPostIds.filter(isInTopic) : []) : feedPostIds;
    // Yours that aren't in a block yet, or that failed, come first, whatever the order.
    const pendingPostIds = getPendingPosts('').map((pending) => pending.post).filter(({ channelId }) => !topic || getTopicFromChannelId(channelId) === topic).map(({ postId }) => postId);
    const shownPostIds = [...pendingPostIds, ...postIds];

    const { visibleItems: visiblePostIds, hasMore, sentinelRef } = useInfiniteScroll(
        shownPostIds,
        `${locationKey}-${sortPostsBy}`,
    );

    // the composer's location keys its textarea, media attachment and submitting state
    const composerLocation = topic ? `topic-${topic}` : 'main';
    const composerChannelId = topic ? getTopicChannelId(topic) : undefined;

    const mainPostMediaAttachments = postMediaAttachmentsRef.current[`post-${composerLocation}`] ?? [];

    // without index, removes all the media
    const removeMediaHandler = (e: MouseEventLocal, location: string, index?: number) => {
        e?.stopPropagation();

        postMediaAttachmentsRef.current = withoutMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, index);
        forceUpdate();
    };

    const reorderMediaHandler = (location: string, from: number, to: number) => {
        postMediaAttachmentsRef.current = withMovedMediaAttachment(postMediaAttachmentsRef.current, `post-${location}`, from, to);
        forceUpdate();
    };

    const handleGoBack = () => {
        navigate(-1);
    };

    if (topicParam && topicParam !== topic) {
        return <Navigate to={`/topics/${topic}`} replace />;
    }

    const topicHeader = topic && <PageHeaderComponent
        title={getDisplayTopic(topic)}
        subtitle={topicValid ? `${postIds.length} ${postIds.length === 1 ? 'post' : 'posts'}` : undefined}
        onBack={handleGoBack}
    />;

    if (!topicValid) {
        return (<>
            {topicHeader}
            <p className="px-8 py-6 text-center text-[15px] text-ink-muted">This isn't a valid topic name. Topic names are 3 to 21 lowercase letters, digits or underscores.</p>
        </>);
    }

    return (<>
        {topicHeader}
        {!sessionVerified ? <div className="px-4 py-2 border-b border-line">
            <LoginPromptComponent action="post" />
        </div> : <div className="flex gap-3 px-4 pt-3 pb-2 border-b border-line">
            <ObjectUrlImageComponent className="size-10 rounded-full object-cover bg-surface flex-none" file={getProfilePic(postersRef.current[postersAddress.toLowerCase()])} />
            <div className="min-w-0 flex-1">
                <OwnBanNoticeComponent postersAddress={postersAddress} className="mt-1 mb-1" />
                <TagTextareaComponent
                    key={composerLocation}
                    id={`post-input-${composerLocation}`}
                    rows={4}
                    className="block w-full resize-none bg-transparent outline-none text-xl/6 py-3 placeholder:text-ink-muted field-sizing-content min-h-[56px] max-h-[520px] scrollbar-thin"
                    placeholder={topic ? `Post in ${getDisplayTopic(topic)}` : "What's up?"}
                    disabled={inputPostDisabled || submitting}
                />
                {mainPostMediaAttachments.length ? <div className="my-2">
                    <MediaGalleryComponent
                        files={mainPostMediaAttachments.map((attachment) => attachment.file)}
                        singleClassName="max-h-120 max-w-full size-auto rounded-2xl border border-line"
                        gridClassName="w-full"
                        onRemove={(e, index) => removeMediaHandler(e, composerLocation, index)}
                        onReorder={(from, to) => reorderMediaHandler(composerLocation, from, to)}
                    />
                </div> : null}
                <div className="border-t border-line pt-2 mt-1">
                    <ComposerToolbarComponent
                        attachmentCount={mainPostMediaAttachments.length}
                        maxAttachments={getMaxPostMedia(mainPostMediaAttachments)}
                        onAddImage={(e) => handleOpenAddMediaModal(e, composerLocation, 'post')}
                        onRemoveImage={(e) => removeMediaHandler(e, composerLocation)}
                        submitText={storingFiles?.attachmentId === `post-${composerLocation}` ? getStoringText(storingFiles) : submittingPost === composerLocation ? 'Posting...' : 'Post'}
                        onSubmit={(e) => showsCost ? handleOpenRpcMakePostModal(e, composerLocation, undefined, composerChannelId) : submitPostHandler(composerLocation, undefined, composerChannelId)}
                        submitDisabled={inputPostDisabled || submitting}
                        hint="Your post will show as unconfirmed until it's in a block."
                        warning={getComposerWarning(composerLocation)}
                    />
                </div>
            </div>
        </div>}
        <PageHeaderComponent sticky={false}>
            <SortPostsByComponent sortPostsBy={sortPostsBy} setBrowserStateHistorySettings={setBrowserStateHistorySettings} />
        </PageHeaderComponent>
        {topic && !shownPostIds.length && <p className="px-8 py-6 text-center text-[15px] text-ink-muted">No posts found in {getDisplayTopic(topic)} yet. Write the first one, or use “Scan more past blocks” below to search further back.</p>}
        <ul>
            {visiblePostIds.map((postId) => (
                <li key={getPostListKey(postId)}>
                    <PostComponent
                        uniqueKey={postId}
                        postId={postId}
                    />
                </li>
            ))}
        </ul>
        {hasMore && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
    </>);
}

export default LatestPosts;
