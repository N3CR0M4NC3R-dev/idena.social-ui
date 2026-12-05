import { useLocation, useNavigate, useParams } from "react-router";
import { useAppContext } from "./AppContext";
import PostComponent from "./components/PostComponent";
import PageHeaderComponent from "./components/PageHeaderComponent";
import LdsSpinnerComponent from "./components/LdsSpinnerComponent";
import { createPostDisplayResolverFromRefs, isSpotlightShown } from "./logic/postDisplay";
import { getSpotlightPostDetails } from "./logic/utils";

// A post's, reply's or comment's own page. A post shows in full with its replies; a reply or comment shows spotlighted
// under its post, as in Post Activity.
function PostOutlet() {
    const { postId } = useParams();
    const navigate = useNavigate();
    const location = useLocation();

    const {
        postsRef,
        replyPostsTreeRef,
        deOrphanedReplyPostsTreeRef,
        noMorePastBlocks,
    } = useAppContext();

    const handleGoBack = () => {
        navigate(-1);
    };

    const spotlightReplyPostId = location.state?.spotlightReplyPostId;
    const spotlightDiscussionPostId = location.state?.spotlightDiscussionPostId;

    // postsRef also holds 'discuss:' bookkeeping entries: only real posts count. A like's page shows what it likes.
    const urlPost = postsRef.current[postId!]?.postId ? postsRef.current[postId!] : undefined;
    const post = urlPost?.isLike ? postsRef.current[urlPost.replyToPostId] : urlPost;
    const resolveDisplay = createPostDisplayResolverFromRefs(postsRef, replyPostsTreeRef, deOrphanedReplyPostsTreeRef);

    const postUnavailable = noMorePastBlocks ? <p className="px-8 py-6 text-center text-[15px] text-ink-muted">This post couldn't be found.</p> : <>
            <LdsSpinnerComponent />
            <p className="px-8 pb-6 text-center text-[15px] text-ink-muted">This post hasn't loaded yet. It will appear here once its block has been scanned. Use “Scan more past blocks” below to search further back.</p>
        </>;

    const renderPost = () => {
        if (!post) return postUnavailable;

        if (post.postLevel === 'Post') {
            return resolveDisplay(post.postId) === 'removed' ? <p className="px-8 py-6 text-center text-[15px] text-ink-muted">This post isn't available.</p> : <PostComponent
                key={post.postId}
                uniqueKey={post.postId}
                postId={post.postId}
                isPostOutlet={true}
                spotlightReplyPostId={spotlightReplyPostId}
                spotlightDiscussionPostId={spotlightDiscussionPostId}
            />;
        }

        if (!isSpotlightShown(resolveDisplay, post, postsRef)) {
            return <p className="px-8 py-6 text-center text-[15px] text-ink-muted">{`This ${post.postLevel.toLowerCase()} isn't available.`}</p>;
        }

        const {
            replyPostId,
            discussionPostId,
            postItemKey,
            parentPost,
        } = getSpotlightPostDetails(post, postsRef);

        // A reply or comment can load before its post.
        if (!parentPost) return postUnavailable;

        // Keyed, so moving between pages mounts it afresh: the spotlighted comment is scrolled to on mount.
        return <PostComponent
            key={postItemKey}
            uniqueKey={postItemKey}
            postId={parentPost.postId}
            isSpotlightOutlet={true}
            spotlightReplyPostId={replyPostId}
            spotlightDiscussionPostId={discussionPostId}
        />;
    };

    return (<>
        <PageHeaderComponent title={post?.postLevel ?? 'Post'} onBack={handleGoBack} />
        {renderPost()}
    </>);
}

export default PostOutlet;
