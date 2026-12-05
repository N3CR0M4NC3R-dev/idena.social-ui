import { useEffect } from 'react';
import { useAppContext } from '../AppContext';
import { type Post } from '../logic/asyncUtils';
import { getMediaKind, splitPostMedia } from '../logic/media';
import { SpinnerIcon } from './icons';

type PendingPostContentComponentProps = {
    post: Post,
    kind: 'text' | 'media',
    className?: string,
};

// A post's text or media stored on IPFS is fetched when it's about to show, not when the post is scanned: this stands
// in for it until then and asks for it. Media shows as a grey box with a spinner, a short one for sound only.
function PendingPostContentComponent({ post, kind, className = '' }: PendingPostContentComponentProps) {
    const { requestPostContent } = useAppContext();

    // On every render: a request is ignored while one is pending, and one that failed can be made again later.
    useEffect(() => {
        requestPostContent(post.postId);
    });

    if (kind === 'text') {
        return <p className={`text-[13px] text-ink-muted ${className}`}>Loading…</p>;
    }

    const soundOnly = splitPostMedia(post.media, post.mediaType).every((item) => getMediaKind(item.mediaType) === 'audio');

    return (
        <div role="img" aria-label="Loading media" className={`flex items-center justify-center rounded-2xl border border-line bg-surface ${soundOnly ? 'h-[54px]' : 'aspect-video'} ${className}`}>
            <SpinnerIcon className="size-6 text-accent" />
        </div>
    );
}

export default PendingPostContentComponent;
