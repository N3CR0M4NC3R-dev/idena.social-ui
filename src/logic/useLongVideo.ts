import { useEffect, useState } from 'react';
import { readLongVideo, type LongVideo } from './longVideo';

// What each video file read so far is: piece 1 of a long video, or not (null).
const readFiles = new WeakMap<File, LongVideo | null>();

// The long video [file] starts, once its bytes are read (a moment after it first shows); null for any other file.
// Only an MP4 of up to 1 MiB can be piece 1.
export const useLongVideo = (file?: File) => {
    const [read, setRead] = useState<{ file: File, longVideo: LongVideo | null }>();
    const readable = !!file && file.type === 'video/mp4' && file.size <= 1024 * 1024;

    useEffect(() => {
        if (!readable || readFiles.has(file)) return;

        let current = true;

        file.arrayBuffer().then((buffer) => {
            const longVideo = readLongVideo(new Uint8Array(buffer));
            readFiles.set(file, longVideo);
            if (current) setRead({ file, longVideo });
        }, () => {});

        return () => {
            current = false;
        };
    }, [file, readable]);

    if (!readable) return null;

    return readFiles.get(file) ?? (read?.file === file ? read.longVideo : null);
};
