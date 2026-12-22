// Plays a long video (see longVideo.ts) in a <video>: a MediaSource gets piece 1's video, then the other pieces as
// playback nears them. Nothing beyond piece 1 is fetched until the video is played or seeked. A seek outside what's
// loaded starts again at the fragment it falls in. Pieces are fetched a little ahead, one or two at a time.

import type { RefObject } from 'react';
import { hexToUint8Array } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import { findFragmentOffset, getLongVideoMimeType, getPieceRanges, type LongVideo } from './longVideo';

// How much is kept loaded ahead of playback, and kept behind it when the browser runs out of room.
const AHEAD_SECONDS = 30;
const BEHIND_SECONDS = 10;
const FETCH_ATTEMPTS = 3;
const CACHED_PIECES = 4;

export type FetchPiece = (cid: string) => Promise<Uint8Array>;
export type LongVideoError = 'network' | 'playback';

// Pieces come from the node in use, as other media do.
export const getIpfsFetchPiece = (rpcClientRef: RefObject<RpcClient | undefined>): FetchPiece => async (cid) => {
    const { result } = await rpcClientRef.current!('ipfs_get', [cid], true);
    if (!result) throw new Error(`ipfs_get gave nothing for ${cid}`);
    return hexToUint8Array(result);
};

type MediaSourceClass = typeof MediaSource;

// Safari on iPhones (17.1 and later) has ManagedMediaSource only.
const getMediaSourceClass = (): MediaSourceClass | undefined =>
    (window as unknown as { ManagedMediaSource?: MediaSourceClass }).ManagedMediaSource ?? window.MediaSource;

export const canStreamLongVideo = (longVideo: LongVideo) => {
    const MediaSourceClass = getMediaSourceClass();

    try {
        return !!MediaSourceClass && MediaSourceClass.isTypeSupported(getLongVideoMimeType(longVideo.list));
    } catch {
        return false;
    }
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A piece's bytes, tried FETCH_ATTEMPTS times; it must be the size the list says.
export const fetchPieceWithRetries = async (fetchPiece: FetchPiece, cid: string, size: number) => {
    for (let attempt = 1; ; attempt++) {
        try {
            const bytes = await fetchPiece(cid);

            if (bytes.length !== size) throw new Error(`piece ${cid} is ${bytes.length} bytes, not ${size}`);

            return bytes;
        } catch (error) {
            if (attempt >= FETCH_ATTEMPTS) throw error;
            await wait(1000 * attempt);
        }
    }
};

export class LongVideoStream {
    private readonly video: HTMLVideoElement;
    private readonly longVideo: LongVideo;
    private readonly fetchPiece: FetchPiece;
    private readonly onError: (error: LongVideoError) => void;
    private readonly ranges: ReturnType<typeof getPieceRanges>;
    private readonly mediaSource: MediaSource;
    private readonly objectUrl: string;
    private sourceBuffer?: SourceBuffer;
    // The byte offset in the whole video of what's appended next.
    private nextOffset: number;
    // Changes with every seek that starts again elsewhere, so that work for the old place stops.
    private generation = 0;
    private started = false;
    private pumping = false;
    private failed = false;
    private destroyed = false;
    private readonly pieces = new Map<number, Promise<Uint8Array>>();
    private readonly listeners: [EventTarget, string, () => void][] = [];

    constructor(video: HTMLVideoElement, longVideo: LongVideo, fetchPiece: FetchPiece, onError: (error: LongVideoError) => void) {
        this.video = video;
        this.longVideo = longVideo;
        this.fetchPiece = fetchPiece;
        this.onError = onError;
        this.ranges = getPieceRanges(longVideo.list);
        this.nextOffset = longVideo.list.first;

        const MediaSourceClass = getMediaSourceClass()!;
        this.mediaSource = new MediaSourceClass();

        // ManagedMediaSource plays only with AirPlay off, or with another source to AirPlay.
        if (MediaSourceClass !== window.MediaSource) video.disableRemotePlayback = true;

        this.listen(this.mediaSource, 'sourceopen', () => this.open());
        this.listen(video, 'play', () => this.start());
        this.listen(video, 'seeking', () => this.seek());
        this.listen(video, 'timeupdate', () => this.pump());
        this.listen(video, 'error', () => this.fail('playback'));

        this.objectUrl = URL.createObjectURL(this.mediaSource);
        video.src = this.objectUrl;
    }

    // After a network error: tries again from where it stopped.
    retry() {
        this.failed = false;
        this.pump();
    }

    destroy() {
        this.destroyed = true;
        this.generation++;

        for (const [target, type, listener] of this.listeners) target.removeEventListener(type, listener);

        this.video.removeAttribute('src');
        this.video.load();
        URL.revokeObjectURL(this.objectUrl);
    }

    private listen(target: EventTarget, type: string, listener: () => void) {
        target.addEventListener(type, listener);
        this.listeners.push([target, type, listener]);
    }

    private fail(error: LongVideoError) {
        if (this.destroyed || this.failed) return;

        this.failed = true;
        this.onError(error);
    }

    private async open() {
        if (this.destroyed || this.sourceBuffer) return;

        try {
            this.sourceBuffer = this.mediaSource.addSourceBuffer(getLongVideoMimeType(this.longVideo.list));
            this.mediaSource.duration = this.longVideo.list.duration;
            this.listen(this.sourceBuffer, 'error', () => this.fail('playback'));
            await this.append(this.longVideo.head);
            this.pump();
        } catch {
            this.fail('playback');
        }
    }

    private start() {
        this.started = true;
        this.pump();
    }

    // Seconds loaded from the playback position on.
    private bufferedAhead() {
        const { buffered, currentTime } = this.video;

        for (let range = 0; range < buffered.length; range++) {
            if (buffered.start(range) <= currentTime + 0.2 && currentTime < buffered.end(range)) {
                return buffered.end(range) - currentTime;
            }
        }

        return 0;
    }

    private seek() {
        this.started = true;

        const time = this.video.currentTime;
        const { buffered } = this.video;

        for (let range = 0; range < buffered.length; range++) {
            if (buffered.start(range) <= time + 0.1 && time < buffered.end(range) - 0.5) return;
        }

        this.generation++;
        this.nextOffset = findFragmentOffset(this.longVideo.list, time);

        // Its piece starts loading now, even while a piece for the old place is still loading.
        const index = this.pieceIndexAt(this.nextOffset);
        if (index >= 0) this.getPiece(index).catch(() => {});

        // Appending starts again at a fragment, so whatever part of a box was appended last is dropped.
        if (this.sourceBuffer && this.mediaSource.readyState === 'open') {
            try {
                this.sourceBuffer.abort();
            } catch {
                // nothing was being appended
            }
        }

        this.pump();
    }

    // The piece holding [offset] of the whole video; -1 when it's in piece 1.
    private pieceIndexAt(offset: number) {
        return this.ranges.findIndex((range) => range.start <= offset && offset < range.end);
    }

    private getPiece(index: number) {
        let piece = this.pieces.get(index);

        if (!piece) {
            const { cid, size } = this.ranges[index];
            piece = fetchPieceWithRetries(this.fetchPiece, cid, size);
            piece.catch(() => this.pieces.delete(index));
            this.pieces.set(index, piece);

            // Only the last few are kept.
            for (const key of [...this.pieces.keys()]) {
                if (this.pieces.size > CACHED_PIECES && key !== index) this.pieces.delete(key);
            }
        }

        return piece;
    }

    // The next bytes to append from nextOffset: the rest of piece 1's video, or of the piece nextOffset falls in. The
    // piece after it starts loading too.
    private async nextBytes() {
        const { head, list } = this.longVideo;

        if (this.nextOffset < list.first) return { bytes: head.subarray(this.nextOffset), end: list.first };

        const index = this.pieceIndexAt(this.nextOffset);
        const range = this.ranges[index];

        if (index + 1 < this.ranges.length) this.getPiece(index + 1).catch(() => {});

        const bytes = await this.getPiece(index);

        return { bytes: bytes.subarray(this.nextOffset - range.start), end: range.end };
    }

    private async pump() {
        if (this.pumping || this.destroyed || this.failed || !this.sourceBuffer) return;

        this.pumping = true;

        try {
            while (!this.destroyed && !this.failed && this.started && this.nextOffset < this.longVideo.list.size && this.bufferedAhead() < AHEAD_SECONDS) {
                const generation = this.generation;
                const { bytes, end } = await this.nextBytes();

                if (generation !== this.generation || this.destroyed) continue;

                if (!await this.appendWithRoom(bytes)) break;

                if (generation === this.generation) this.nextOffset = end;
            }

            if (!this.destroyed && this.nextOffset >= this.longVideo.list.size && this.mediaSource.readyState === 'open' && !this.sourceBuffer.updating) {
                this.mediaSource.endOfStream();
            }
        } catch (error) {
            this.fail(error instanceof DOMException && error.name !== 'QuotaExceededError' ? 'playback' : 'network');
        } finally {
            this.pumping = false;
        }
    }

    // Runs [change] on the source buffer and waits for it to finish (or be aborted by a seek).
    private update(change: (sourceBuffer: SourceBuffer) => void) {
        const sourceBuffer = this.sourceBuffer!;

        return new Promise<void>((resolve, reject) => {
            const done = () => {
                sourceBuffer.removeEventListener('updateend', done);
                resolve();
            };
            sourceBuffer.addEventListener('updateend', done);

            try {
                change(sourceBuffer);
            } catch (error) {
                sourceBuffer.removeEventListener('updateend', done);
                reject(error);
            }
        });
    }

    private append(bytes: Uint8Array) {
        return this.update((sourceBuffer) => sourceBuffer.appendBuffer(bytes as Uint8Array<ArrayBuffer>));
    }

    // Appends [bytes]; when the browser is out of room, what's well behind playback goes first. False when there's
    // still no room: playback must move on before more is appended (timeupdate pumps again).
    private async appendWithRoom(bytes: Uint8Array) {
        try {
            await this.append(bytes);
            return true;
        } catch (error) {
            if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
        }

        const behind = this.video.currentTime - BEHIND_SECONDS;

        if (behind <= 0) return false;

        await this.update((sourceBuffer) => sourceBuffer.remove(0, behind));

        try {
            await this.append(bytes);
            return true;
        } catch (error) {
            if (error instanceof DOMException && error.name === 'QuotaExceededError') return false;
            throw error;
        }
    }
}

// The whole video in one file: piece 1's video and every other piece, fetched in order.
export const fetchWholeLongVideo = async (longVideo: LongVideo, fetchPiece: FetchPiece, onProgress: (done: number, total: number) => void) => {
    const parts: Uint8Array[] = [longVideo.head];
    const { pieces } = longVideo.list;

    for (let index = 0; index < pieces.length; index++) {
        onProgress(index, pieces.length);
        parts.push(await fetchPieceWithRetries(fetchPiece, pieces[index].cid, pieces[index].size));
    }

    onProgress(pieces.length, pieces.length);

    return new File(parts as Uint8Array<ArrayBuffer>[], '', { type: 'video/mp4' });
};
