import { Link } from 'react-router';
import { useAppContext } from '../AppContext';
import { showNeedsProofNotice } from '../App.exports';
import { getPostMediaItems } from '../logic/asyncUtils';
import { getDisplayAddressShort, getDisplayTimeAgo, getMessageLines } from '../logic/utils';
import MediaGalleryComponent from './MediaGalleryComponent';
import TaggedTextComponent from './TaggedTextComponent';

type HiddenPostPreviewComponentProps = {
    postId: string,
    showAuthor?: boolean,
};

// Show reveals a hidden post's text and media on this screen only (canRevealHidden: moderators whose login proves
// they own their address).
function HiddenPostPreviewComponent(props: HiddenPostPreviewComponentProps) {

    const {
        postId,
        showAuthor = true,
    } = props;

    const {
        postsRef,
        postersRef,
        revealedPostIdsRef,
        revealPostHandler,
        concealPostHandler,
        canRevealHidden,
    } = useAppContext();

    const post = postsRef.current[postId];
    if (!post?.postId) {
        return <p className="text-[13px] text-ink-muted">This post hasn't loaded yet.</p>;
    }

    const revealed = revealedPostIdsRef.current.has(postId);
    const loading = revealed && ((post.message?.startsWith('ipfs://') && !post.messageResolved) || !!post.payloadPending);
    const mediaFiles = revealed ? getPostMediaItems(post).map((item) => item.file) : [];
    const level = post.postLevel === 'Post' ? 'Post' : post.postLevel === 'Reply' ? 'Reply' : 'Comment';

    if (post.deleted) {
        return <p className="text-[13px] text-ink-muted">{`${level} deleted by its author · ${getDisplayTimeAgo(post.timestamp)}`}</p>;
    }

    return (
        <div className="min-w-0">
            <p className="text-[13px] text-ink-muted">
                {level}
                {showAuthor && <> by <Link to={`/profile/${post.poster}`} className="hover:underline">{getDisplayAddressShort(post.poster, postersRef.current[post.poster])}</Link></>}
                {` · ${getDisplayTimeAgo(post.timestamp)} · `}
                {canRevealHidden || revealed
                    ? <button type="button" className="cursor-pointer text-link hover:underline" onClick={() => revealed ? concealPostHandler(postId) : revealPostHandler(postId)}>{revealed ? 'Hide' : 'Show'}</button>
                    : showNeedsProofNotice}
            </p>
            {revealed && <div className="mt-1 rounded-xl bg-ink/[0.04] px-3 py-2">
                {loading ? <p className="text-[13px] text-ink-muted">Loading…</p> : <p className="text-[15px]/5 text-ink [word-break:break-word]"><TaggedTextComponent lines={getMessageLines(post.message).messageLines} /></p>}
                {mediaFiles.length > 0 && <div className="mt-2">
                    <MediaGalleryComponent files={mediaFiles} singleClassName="max-h-80 max-w-full size-auto rounded-2xl border border-line" gridClassName="w-full sm:max-w-100" />
                </div>}
            </div>}
        </div>
    );
}

export default HiddenPostPreviewComponent;
