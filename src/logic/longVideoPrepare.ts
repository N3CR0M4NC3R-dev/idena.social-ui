// Turns a picked video into a long video (see longVideo.ts): encoded again at the chosen quality, or kept as it is,
// as a fragmented MP4 cut into pieces. mediabunny does the work in the browser (WebCodecs); it's only loaded here, when
// a long video is picked. Its details (place, camera, date) aren't copied: tags are left out, and the boxes they sit in
// aren't written.

import { cutLongVideo, LONG_VIDEO_PIECE_BYTES, MAX_LONG_VIDEO_PIECES, toThumbnailUrl, type LongVideoCut, type LongVideoDetails } from './longVideo';
import { makeLongVideoThumbnail, setThumbnailUrl } from './longVideoThumbnail';
import type { UnminedPiece } from './storePacing';

export type LongVideoQualityId = '360p' | '480p' | '720p' | 'original';

// shortSide: the height of a landscape video, the width of a portrait one.
export type LongVideoQuality = { id: LongVideoQualityId, label: string, shortSide?: number, videoBitrate?: number, audioBitrate?: number };

export const LONG_VIDEO_QUALITIES: LongVideoQuality[] = [
    { id: '360p', label: '360p', shortSide: 360, videoBitrate: 500_000, audioBitrate: 64_000 },
    { id: '480p', label: '480p', shortSide: 480, videoBitrate: 800_000, audioBitrate: 96_000 },
    { id: '720p', label: '720p', shortSide: 720, videoBitrate: 1_500_000, audioBitrate: 128_000 },
    { id: 'original', label: 'Original quality' },
];

export const DEFAULT_LONG_VIDEO_QUALITY: LongVideoQualityId = '480p';

// A fragment starts at a key frame; this often, so that seeking and piece 1 are fine-grained enough.
const KEY_FRAME_SECONDS = 2;
const MAX_FRAME_RATE = 30;
// Container and audio overhead beyond the bitrates, for estimates.
const ESTIMATE_OVERHEAD = 1.04;

export type VideoDetails = { duration: number, width: number, height: number, frameRate: number, hasAudio: boolean, fileSize: number };

// A long video ready to post: the whole video (shown in the composer) and its pieces. stored: the CIDs of the pieces
// after piece 1 stored so far, and firstCid: piece 1's, stored last, so that posting again after a failure doesn't pay
// for them twice. unmined: those whose transaction isn't in a block yet, as far as is known (longVideoPost.ts).
export type PreparedLongVideo = {
    file: File,
    cut: LongVideoCut,
    details: LongVideoDetails,
    stored: string[],
    firstCid?: string,
    unmined: UnminedPiece[],
    // Kept only on the poster's node (added to IPFS for free), rather than stored with storeToIpfs (paid).
    hostedByPoster: boolean,
};

const loadMediabunny = () => import('mediabunny');

export const readVideoDetails = async (file: File): Promise<VideoDetails | { error: string }> => {
    const mb = await loadMediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });

    try {
        const video = await input.getPrimaryVideoTrack();

        if (!video) return { error: 'This file has no picture. Only videos can be posted in pieces.' };
        if (!await video.canDecode()) return { error: 'This browser cannot read this video.' };

        const stats = await video.computePacketStats(120);

        return {
            duration: await input.computeDuration(),
            width: video.displayWidth,
            height: video.displayHeight,
            frameRate: stats.averagePacketRate,
            hasAudio: !!await input.getPrimaryAudioTrack(),
            fileSize: file.size,
        };
    } catch {
        return { error: 'This video cannot be read.' };
    } finally {
        input.dispose();
    }
};

// The qualities offered for a video: none above its own size (the smallest when it's smaller than all), and its own.
export const getQualitiesFor = (details: VideoDetails) => {
    const shortSide = Math.min(details.width, details.height);
    const sized = LONG_VIDEO_QUALITIES.filter((quality) => quality.shortSide && quality.shortSide <= shortSide);

    return [...(sized.length ? sized : LONG_VIDEO_QUALITIES.slice(0, 1)), LONG_VIDEO_QUALITIES[LONG_VIDEO_QUALITIES.length - 1]];
};

export const estimateLongVideoBytes = (details: VideoDetails, quality: LongVideoQuality) => {
    if (!quality.videoBitrate) return details.fileSize;

    const bitrate = quality.videoBitrate + (details.hasAudio ? quality.audioBitrate! : 0);

    return Math.ceil(details.duration * bitrate / 8 * ESTIMATE_OVERHEAD);
};

// Every piece, piece 1 included.
export const estimateLongVideoPieces = (bytes: number) => Math.ceil(bytes / LONG_VIDEO_PIECE_BYTES);

export const isTooLongAt = (bytes: number) => estimateLongVideoPieces(bytes) > MAX_LONG_VIDEO_PIECES + 1;

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

export const prepareLongVideo = async (
    file: File,
    details: VideoDetails,
    quality: LongVideoQuality,
    onProgress: (progress: number) => void,
    signal: AbortSignal,
): Promise<Omit<PreparedLongVideo, 'hostedByPoster'> | { error: string }> => {
    const mb = await loadMediabunny();
    const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    const index: [number, number][] = [];
    const target = new mb.BufferTarget();
    const output = new mb.Output({
        format: new mb.Mp4OutputFormat({
            fastStart: 'fragmented',
            minimumFragmentDuration: 1,
            onMoof: (_data, position, timestamp) => index.push([Math.max(0, Math.round(timestamp * 1000) / 1000), position]),
        }),
        target,
    });

    try {
        let video = {};
        let audio = {};

        if (quality.shortSide) {
            const shortSide = Math.min(details.width, details.height);
            const scale = Math.min(1, quality.shortSide / shortSide);
            const width = even(details.width * scale);
            const height = even(details.height * scale);
            const videoQuality = new mb.Quality({ bitrate: quality.videoBitrate });
            const audioQuality = new mb.Quality({ bitrate: quality.audioBitrate });
            // H.264 and AAC play everywhere, idena-mobile included; the others only when the browser can't make them.
            const videoCodec = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, quality: videoQuality });
            const audioCodec = details.hasAudio ? await mb.getFirstEncodableAudioCodec(['aac', 'opus'], { quality: audioQuality }) : null;

            if (!videoCodec || (details.hasAudio && !audioCodec)) return { error: 'This browser cannot encode videos.' };

            video = {
                width,
                height,
                fit: 'fill',
                codec: videoCodec,
                quality: videoQuality,
                keyFrameInterval: KEY_FRAME_SECONDS,
                // Turned when encoded, rather than marked to be turned when played.
                allowTransformationMetadata: false,
                ...(details.frameRate > MAX_FRAME_RATE + 1 && { frameRate: MAX_FRAME_RATE }),
                forceTranscode: true,
            };
            audio = audioCodec ? { codec: audioCodec, quality: audioQuality, forceTranscode: true } : {};
        }

        const conversion = await mb.Conversion.init({ input, output, video, audio, tags: {}, showWarnings: false });

        if (!conversion.isValid) return { error: 'This video cannot be converted in this browser.' };

        conversion.onProgress = (progress) => onProgress(progress);

        const cancel = () => conversion.cancel();
        signal.addEventListener('abort', cancel);

        try {
            await conversion.execute();
        } finally {
            signal.removeEventListener('abort', cancel);
        }

        if (signal.aborted) return { error: 'Canceled.' };

        const bytes = new Uint8Array(target.buffer!);
        const codecs = await readCodecs(bytes);
        const duration = await readDuration(bytes);

        if (!codecs || !duration) return { error: 'The converted video cannot be read.' };

        // Only a video posted in pieces has a list to keep it in.
        const thumbnail = bytes.length > LONG_VIDEO_PIECE_BYTES ? await makeLongVideoThumbnail(bytes, duration) : undefined;

        if (signal.aborted) return { error: 'Canceled.' };

        const prepared: LongVideoDetails = { codecs, duration, index, ...(thumbnail && { thumbnail }) };
        const cut = cutLongVideo(bytes, prepared);

        if (!cut) return { error: 'The converted video cannot be cut into pieces.' };
        if (cut.rest.length > MAX_LONG_VIDEO_PIECES) {
            return { error: `At this quality the video is ${Math.ceil(bytes.length / 1_000_000)} MB, more than ${MAX_LONG_VIDEO_PIECES + 1} pieces. Choose a lower quality or a shorter video.` };
        }

        const converted = new File([bytes], file.name.replace(/\.[^.]*$/, '') + '.mp4', { type: 'video/mp4' });
        if (thumbnail) setThumbnailUrl(converted, toThumbnailUrl(thumbnail));

        return { file: converted, cut, details: prepared, stored: [], unmined: [] };
    } catch (error) {
        if (signal.aborted || error instanceof mb.ConversionCanceledError) return { error: 'Canceled.' };
        console.error(error);
        return { error: 'This video cannot be converted in this browser.' };
    } finally {
        input.dispose();
    }
};

// The codecs parameter of the converted video's MIME type: its tracks', joined.
const readCodecs = async (bytes: Uint8Array) => {
    const mb = await loadMediabunny();
    const input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });

    try {
        const tracks = await input.getTracks();
        const codecs = await Promise.all(tracks.map((track) => track.getCodecParameterString()));

        return codecs.every(Boolean) ? codecs.join(', ') : null;
    } finally {
        input.dispose();
    }
};

const readDuration = async (bytes: Uint8Array) => {
    const mb = await loadMediabunny();
    const input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });

    try {
        return await input.computeDuration();
    } finally {
        input.dispose();
    }
};
