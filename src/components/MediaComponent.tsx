import { useState } from 'react';
import type { MouseEventLocal } from '../App.exports';
import { getThumbnailUrl } from '../logic/longVideoThumbnail';
import { getMediaKind } from '../logic/media';
import { useObjectUrl } from '../logic/objectUrls';
import { useLongVideo } from '../logic/useLongVideo';
import LongVideoComponent from './LongVideoComponent';
import ObjectUrlImageComponent from './ObjectUrlImageComponent';

type MediaComponentProps = {
    file: File,
    // The file's IPFS CID, if known, and whether you can keep a copy of it (see MediaGalleryComponent).
    cid?: string,
    canKeepCopy?: boolean,
    className: string,
    onExpandImage?: (e: MouseEventLocal) => void,
};

const stopPropagation = (e: React.SyntheticEvent) => e.stopPropagation();

function MediaComponent(props: MediaComponentProps) {

    const {
        file,
        cid,
        canKeepCopy,
        className,
        onExpandImage,
    } = props;

    const kind = getMediaKind(file.type);
    // Piece 1 of a long video plays the whole video.
    const longVideo = useLongVideo(kind === 'video' ? file : undefined);
    const objectUrl = useObjectUrl(kind === 'image' || longVideo ? undefined : file);

    const [soundOnlyFile, setSoundOnlyFile] = useState<File>();
    const [unplayableFile, setUnplayableFile] = useState<File>();

    if (kind === 'image') {
        return <ObjectUrlImageComponent className={`${className} ${onExpandImage ? 'hover:cursor-pointer' : ''}`} file={file} onClick={onExpandImage} />;
    }

    if (longVideo) {
        return <LongVideoComponent file={file} cid={cid} canKeepCopy={canKeepCopy} longVideo={longVideo} className={className} />;
    }

    if (unplayableFile === file) {
        return <p className="text-[13px] text-ink-muted">This browser cannot play this {kind === 'video' ? 'video' : 'sound'}.</p>;
    }

    if (kind === 'video' && soundOnlyFile !== file) {
        return (
            <video
                className={`${className} bg-black`}
                src={objectUrl}
                poster={getThumbnailUrl(file)}
                controls
                playsInline
                preload="metadata"
                onClick={stopPropagation}
                onLoadedMetadata={(e) => e.currentTarget.videoWidth === 0 && setSoundOnlyFile(file)}
                onError={() => setUnplayableFile(file)}
            />
        );
    }

    return (
        <audio
            className="block w-90 max-w-full"
            src={objectUrl}
            controls
            preload="metadata"
            onClick={stopPropagation}
            onError={() => setUnplayableFile(file)}
        />
    );
}

export default MediaComponent;
