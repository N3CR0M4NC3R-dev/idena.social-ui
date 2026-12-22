import { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../AppContext';
import { getThumbnail, toThumbnailUrl, type LongVideo } from '../logic/longVideo';
import { canStreamLongVideo, fetchWholeLongVideo, getIpfsFetchPiece, LongVideoStream } from '../logic/longVideoPlayer';
import { useObjectUrl } from '../logic/objectUrls';
import LongVideoHostingLinksComponent from './LongVideoHostingLinksComponent';

type LongVideoComponentProps = {
    // Piece 1, and its CID if known.
    file: File,
    cid?: string,
    // A viewer logged in with their own node, not the poster (see PostComponent): they can keep a copy of a video posted
    // without network storage.
    canKeepCopy?: boolean,
    longVideo: LongVideo,
    className: string,
};

const stopPropagation = (e: React.SyntheticEvent) => e.stopPropagation();

// A long video (see longVideo.ts), in the same <video> as other videos. It streams where the browser can (MediaSource);
// elsewhere (iPhones before iOS 17.1), pressing play loads every piece first and plays them as one file.
function LongVideoComponent(props: LongVideoComponentProps) {

    const {
        file,
        cid,
        canKeepCopy,
        longVideo,
        className,
    } = props;

    const { rpcClientRef } = useAppContext();
    const videoRef = useRef<HTMLVideoElement>(null);
    const streamRef = useRef<LongVideoStream>(undefined);

    const [streaming, setStreaming] = useState(() => canStreamLongVideo(longVideo));
    const [networkError, setNetworkError] = useState(false);
    const [unplayable, setUnplayable] = useState(false);
    // Without streaming: the whole video, once loaded, and how far loading it is.
    const [wholeFile, setWholeFile] = useState<File>();
    const [loading, setLoading] = useState<{ done: number, total: number }>();
    const playWhenLoadedRef = useRef(false);

    const singleUrl = useObjectUrl(streaming ? undefined : wholeFile ?? file);

    useEffect(() => {
        if (!streaming || !videoRef.current) return;

        const stream = new LongVideoStream(videoRef.current, longVideo, getIpfsFetchPiece(rpcClientRef), (error) => {
            if (error === 'network') {
                setNetworkError(true);
            } else {
                // Streaming failed (the browser can't play this stream): the whole file may still play.
                setStreaming(false);
            }
        });

        streamRef.current = stream;

        return () => {
            stream.destroy();
            streamRef.current = undefined;
        };
    }, [streaming, longVideo, rpcClientRef]);

    const retryHandler = (e: React.MouseEvent) => {
        e.stopPropagation();
        setNetworkError(false);
        streamRef.current?.retry();
    };

    const loadWholeVideo = async () => {
        try {
            const whole = await fetchWholeLongVideo(longVideo, getIpfsFetchPiece(rpcClientRef), (done, total) => setLoading({ done, total }));
            playWhenLoadedRef.current = true;
            setWholeFile(whole);
        } catch {
            setNetworkError(true);
        } finally {
            setLoading(undefined);
        }
    };

    // Without streaming, piece 1 shows until play is pressed; then the whole video loads and plays.
    const singlePlayHandler = (e: React.SyntheticEvent<HTMLVideoElement>) => {
        if (wholeFile || loading) return;

        e.currentTarget.pause();
        setNetworkError(false);
        loadWholeVideo();
    };

    const thumbnail = getThumbnail(longVideo.list);
    const poster = thumbnail && toThumbnailUrl(thumbnail);

    if (unplayable) {
        return <p className="text-[13px] text-ink-muted">This browser cannot play this video.</p>;
    }

    const status = networkError
        ? <p className="text-[13px] text-ink-muted" onClick={stopPropagation}>
            {longVideo.list.hosted === 'poster' ? 'Part of this video could not be loaded. It was posted without network storage, so the poster\'s node may be the only one keeping it, and it may be offline. ' : 'Part of this video could not be loaded. '}<button type="button" className="cursor-pointer text-link hover:underline" onClick={streaming ? retryHandler : (e) => { e.stopPropagation(); loadWholeVideo(); }}>Try again</button>
        </p>
        : loading && <p className="text-[13px] text-ink-muted" onClick={stopPropagation}>{`Loading the video… ${Math.floor(loading.done / loading.total * 100)}%`}</p>;

    // Posted without network storage: anyone can store it on the network, and a viewer with their own node can keep a copy.
    const hostingLinks = longVideo.list.hosted === 'poster' && cid
        && <LongVideoHostingLinksComponent video={{ firstCid: cid, firstSize: file.size, list: longVideo.list }} canKeepCopy={canKeepCopy} />;

    if (streaming) {
        return (<>
            <video
                ref={videoRef}
                className={`${className} bg-black`}
                poster={poster}
                controls
                playsInline
                preload="metadata"
                onClick={stopPropagation}
            />
            {status}
            {hostingLinks}
        </>);
    }

    return (<>
        <video
            key="single"
            ref={videoRef}
            className={`${className} bg-black`}
            src={singleUrl}
            poster={poster}
            controls
            playsInline
            preload="metadata"
            onClick={stopPropagation}
            onPlay={singlePlayHandler}
            onLoadedMetadata={(e) => {
                if (wholeFile && playWhenLoadedRef.current) {
                    playWhenLoadedRef.current = false;
                    e.currentTarget.play().catch(() => {});
                }
            }}
            onError={() => setUnplayable(true)}
        />
        {status}
        {hostingLinks}
    </>);
}

export default LongVideoComponent;
