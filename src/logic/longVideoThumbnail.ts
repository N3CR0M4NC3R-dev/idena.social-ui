import { fileToDataUrl } from './utils';

// A long video's thumbnail: one of its frames as a small JPEG, made in the poster's browser. It's kept in piece 1's list
// (longVideo.ts), and shows before the video plays, in the app and in link previews.

// Large enough for a link preview across the card (Facebook asks for 600 x 315).
const LONG_SIDES = [640, 480, 320];
const JPEG_QUALITIES = [0.75, 0.6, 0.45];
// In the list it takes a third more, as base64: about 7 iDNA at most when the network stores it.
export const MAX_THUMBNAIL_BYTES = 20_000;

// Where in the video frames are tried: not the very start, often black or a title.
const FRAME_PLACES = [0.1, 0.3, 0.5, 0.7];
const SAMPLE_WIDTH = 32;
const SAMPLE_HEIGHT = 18;
// A video is posted without a thumbnail rather than held up by one.
const TIMEOUT_MS = 15_000;

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const resizeTo = (source: AnyCanvas, width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.drawImage(source, 0, 0, width, height);
    return { canvas, context };
};

// How much brightness varies over a picture (RGBA pixels): near 0 for a black, white or blank frame.
export const getContrast = (pixels: Uint8ClampedArray) => {
    let sum = 0;
    let sumOfSquares = 0;

    for (let offset = 0; offset < pixels.length; offset += 4) {
        const brightness = 0.299 * pixels[offset] + 0.587 * pixels[offset + 1] + 0.114 * pixels[offset + 2];
        sum += brightness;
        sumOfSquares += brightness * brightness;
    }

    const count = pixels.length / 4;
    return Math.sqrt(Math.max(0, sumOfSquares / count - (sum / count) ** 2));
};

const toJpeg = async (canvas: HTMLCanvasElement, quality: number) => {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    return blob?.type === 'image/jpeg' ? blob : undefined;
};

// The frame with the most contrast of a few, as a JPEG that fits.
const pickFrame = async (bytes: Uint8Array<ArrayBuffer>, duration: number) => {
    const mb = await import('mediabunny');
    const input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });

    try {
        const video = await input.getPrimaryVideoTrack();
        if (!video) return;

        const scale = Math.min(1, LONG_SIDES[0] / Math.max(video.displayWidth, video.displayHeight));
        const sink = new mb.CanvasSink(video, { width: Math.round(video.displayWidth * scale), height: Math.round(video.displayHeight * scale), fit: 'fill' });
        let best: { canvas: AnyCanvas, contrast: number } | undefined;

        for await (const frame of sink.canvasesAtTimestamps(FRAME_PLACES.map((place) => place * duration))) {
            if (!frame) continue;

            const contrast = getContrast(resizeTo(frame.canvas, SAMPLE_WIDTH, SAMPLE_HEIGHT).context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data);
            if (!best || contrast > best.contrast) best = { canvas: frame.canvas, contrast };
        }

        if (!best) return;

        const longSide = Math.max(best.canvas.width, best.canvas.height);

        for (const side of LONG_SIDES) {
            const shrink = Math.min(1, side / longSide);
            const { canvas } = resizeTo(best.canvas, Math.round(best.canvas.width * shrink), Math.round(best.canvas.height * shrink));

            for (const quality of JPEG_QUALITIES) {
                const jpeg = await toJpeg(canvas, quality);
                if (jpeg && jpeg.size <= MAX_THUMBNAIL_BYTES) return jpeg;
            }
        }
    } finally {
        input.dispose();
    }
};

// The thumbnail of a video (the converted MP4's bytes), in base64. Undefined when none can be made.
export const makeLongVideoThumbnail = async (bytes: Uint8Array<ArrayBuffer>, duration: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        const timeout = new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), TIMEOUT_MS);
        });
        const jpeg = await Promise.race([pickFrame(bytes, duration), timeout]);

        return jpeg && (await fileToDataUrl(jpeg)).split(',')[1];
    } catch (error) {
        console.error(error);
        return undefined;
    } finally {
        clearTimeout(timer);
    }
};

// The thumbnails of videos picked but not posted yet, for the composer: there, the video is still one whole file.
const thumbnailUrls = new WeakMap<File, string>();

export const setThumbnailUrl = (file: File, url: string) => {
    thumbnailUrls.set(file, url);
};

export const getThumbnailUrl = (file: File) => thumbnailUrls.get(file);
