import { hexToUint8Array } from 'idena-sdk-js-lite';
import { getThumbnail, readLongVideo } from '../logic/longVideo';
import { sniffMediaFormat, type MediaFormat } from '../logic/media';
import type { FoundPost, PostMediaItem } from './lookup';
import { LookupFailedError, type Sources } from './sources';

// The pictures link previews show. Not SVG, which can hold scripts, nor formats previews don't take.
const IMAGE_TYPES: Partial<Record<MediaFormat, string>> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    'animated-webp': 'image/webp',
};

const DECLARED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];

const IPFS_PREFIX = 'ipfs://';

export type PreviewImage = { bytes: Uint8Array, type: string };

export const findPostImage = (post: FoundPost): PostMediaItem | undefined =>
    post.media.find(({ mediaType }) => DECLARED_IMAGE_TYPES.includes(mediaType.toLowerCase()));

export const readIpfs = async ({ rpcClient }: Sources, url: string) => {
    const cid = url.slice(IPFS_PREFIX.length);
    if (!url.startsWith(IPFS_PREFIX) || !/^[a-zA-Z0-9]+$/.test(cid)) return;

    const { result } = await rpcClient('ipfs_get', [cid]);
    if (typeof result !== 'string') throw new LookupFailedError(`node: ipfs ${cid}`);
    return hexToUint8Array(result);
};

const fromBase64 = (base64: string) => {
    try {
        return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    } catch {
        return;
    }
};

// Undefined when what's there isn't such a picture, whatever the post says it is.
export const readImage = async (sources: Sources, media: string): Promise<PreviewImage | undefined> => {
    const bytes = media.startsWith(IPFS_PREFIX) ? await readIpfs(sources, media) : fromBase64(media);
    const type = bytes && IMAGE_TYPES[sniffMediaFormat(bytes)];

    return type ? { bytes, type } : undefined;
};

// Long videos' thumbnails, by the CID of their piece 1, whose content never changes: the picture is asked for right
// after the page. null for a video without one.
const rememberedThumbnails = new Map<string, string | null>();
const MAX_REMEMBERED_THUMBNAILS = 200;

export const forgetRememberedThumbnails = () => rememberedThumbnails.clear();

// The thumbnail of the long video a post holds, in base64. It's in the video's first piece, up to 900 KB.
export const readVideoThumbnail = async (sources: Sources, post: FoundPost) => {
    const [ video ] = post.media;
    // A long video is the only media in its post.
    if (post.media.length !== 1 || video.mediaType.toLowerCase() !== 'video/mp4' || !video.media.startsWith(IPFS_PREFIX)) return;

    const remembered = rememberedThumbnails.get(video.media);
    if (remembered !== undefined) return remembered ?? undefined;

    const bytes = await readIpfs(sources, video.media);
    const longVideo = bytes && readLongVideo(bytes);
    const thumbnail = longVideo ? getThumbnail(longVideo.list) : undefined;

    if (rememberedThumbnails.size >= MAX_REMEMBERED_THUMBNAILS) rememberedThumbnails.clear();
    rememberedThumbnails.set(video.media, thumbnail ?? null);

    return thumbnail;
};

// The picture a post's preview shows: its first image, or its video's thumbnail.
export const readPostImage = async (sources: Sources, post: FoundPost) => {
    const image = findPostImage(post);
    const media = image ? image.media : await readVideoThumbnail(sources, post);

    return media === undefined ? undefined : readImage(sources, media);
};
