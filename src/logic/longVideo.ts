// Long videos: a video too large for one IPFS file, posted in pieces of up to LONG_VIDEO_PIECE_BYTES. The video is a
// fragmented MP4 (a moov box, then moof and mdat boxes, each pair a few seconds of video), cut into pieces:
//
// - Piece 1 holds the start of the video, cut where a fragment ends, then a "free" box holding the list of the other
//   pieces. On its own it's a valid MP4, so apps that don't read the list (idena-mobile, idena-desktop) play its first
//   seconds; every MP4 reader skips "free" boxes. The post's media is piece 1.
// - The other pieces are the rest of the video, cut every LONG_VIDEO_PIECE_BYTES (not where boxes end): joined after
//   piece 1's video, they're the whole video again.
//
// The list says where each fragment starts (its time and byte offset in the whole video), so a player can start
// anywhere without fetching what comes before.

export const LONG_VIDEO_PIECE_BYTES = 900_000;
// The most pieces after the first a long video posted here has. Longer lists (from later versions) are still read.
export const MAX_LONG_VIDEO_PIECES = 200;
const MAX_READ_PIECES = 2000;
const MAX_READ_INDEX_ENTRIES = 100_000;
// What ipfs_get gives at most (idena-go's MaxCustomDataSize): no piece can be larger.
const MAX_IPFS_FILE_BYTES = 1024 * 1024;

const LIST_MAGIC = 'idena.social/long-video\n';
// A CIDv1 in base32 with a SHA-256 hash, as ipfs_add gives (bafybei... or, for up to 256 KiB, bafkrei...): its length,
// for sizing the list before the pieces are stored.
const CID_LENGTH = 59;
// Room left in piece 1 beyond the list's computed size.
const LIST_SLACK_BYTES = 256;

export type LongVideoPiece = { cid: string, size: number };

export type LongVideoList = {
    v: 1,
    // The codecs parameter of the video's MIME type, e.g. 'avc1.64001e, mp4a.40.2'.
    codecs: string,
    // In seconds.
    duration: number,
    // The bytes of the whole video: piece 1's video, then the other pieces.
    size: number,
    // The bytes of video in piece 1, which is where piece 2 starts in the whole video.
    first: number,
    pieces: LongVideoPiece[],
    // Each fragment's start: [time in seconds, byte offset in the whole video].
    index: [number, number][],
    // 'poster': only the poster's node keeps the pieces (added to IPFS for free, without storeToIpfs), so the video
    // plays while that node is online. Absent: stored with storeToIpfs, so nodes across the network keep copies.
    hosted?: 'poster',
    // One of the video's frames, a JPEG in base64 (longVideoThumbnail.ts). Read with getThumbnail.
    thumbnail?: string,
};

// The part of the list known once the video is converted, before its pieces are stored.
export type LongVideoDetails = Pick<LongVideoList, 'codecs' | 'duration' | 'index' | 'thumbnail'>;

// A long video's list, and piece 1 without the list: the start of the whole video.
export type LongVideo = { list: LongVideoList, head: Uint8Array };

const readUint32 = (bytes: Uint8Array, offset: number) =>
    bytes[offset] * 0x1000000 + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3];

const readAscii = (bytes: Uint8Array, offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));

type TopBox = { type: string, offset: number, end: number, header: number };

// The top-level boxes of an MP4; null when a box doesn't fit.
const readTopBoxes = (bytes: Uint8Array): TopBox[] | null => {
    const boxes: TopBox[] = [];
    let offset = 0;

    while (offset + 8 <= bytes.length) {
        let size = readUint32(bytes, offset);
        let header = 8;

        if (size === 1) {
            if (offset + 16 > bytes.length) return null;
            size = readUint32(bytes, offset + 8) * 0x100000000 + readUint32(bytes, offset + 12);
            header = 16;
        } else if (size === 0) {
            size = bytes.length - offset;
        }

        if (size < header || offset + size > bytes.length) return null;

        boxes.push({ type: readAscii(bytes, offset + 4, 4), offset, end: offset + size, header });
        offset += size;
    }

    return offset === bytes.length ? boxes : null;
};

const encodeList = (list: LongVideoList) => new TextEncoder().encode(LIST_MAGIC + JSON.stringify(list));

const freeBox = (content: Uint8Array) => {
    const box = new Uint8Array(8 + content.length);
    new DataView(box.buffer).setUint32(0, box.length);
    box.set([0x66, 0x72, 0x65, 0x65], 4); // "free"
    box.set(content, 8);
    return box;
};

const isInteger = (value: unknown, min: number, max: number): value is number =>
    Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;

const isValidList = (value: unknown, listOffset: number): value is LongVideoList => {
    if (!value || typeof value !== 'object') return false;

    const list = value as Partial<Record<keyof LongVideoList, unknown>>;

    if (list.v !== 1) return false;
    if (list.hosted !== undefined && list.hosted !== 'poster') return false;
    if (typeof list.codecs !== 'string' || !/^[A-Za-z0-9.,\- ]{1,200}$/.test(list.codecs)) return false;
    if (typeof list.duration !== 'number' || !(list.duration > 0) || list.duration > 24 * 60 * 60) return false;
    if (list.first !== listOffset || !isInteger(list.size, listOffset + 1, Number.MAX_SAFE_INTEGER)) return false;
    if (!Array.isArray(list.pieces) || !list.pieces.length || list.pieces.length > MAX_READ_PIECES) return false;

    let total = listOffset;

    for (const piece of list.pieces as Partial<Record<keyof LongVideoPiece, unknown>>[]) {
        if (!piece || typeof piece.cid !== 'string' || !/^b[a-z2-7]{50,100}$/.test(piece.cid)) return false;
        if (!isInteger(piece.size, 1, MAX_IPFS_FILE_BYTES)) return false;
        total += piece.size;
    }

    if (total !== list.size) return false;
    if (!Array.isArray(list.index) || !list.index.length || list.index.length > MAX_READ_INDEX_ENTRIES) return false;

    // A first fragment may start a little before 0 (audio priming, reordered frames).
    let previous: [number, number] = [-Infinity, 0];

    for (const entry of list.index) {
        if (!Array.isArray(entry) || entry.length !== 2) return false;

        const [time, offset] = entry;

        if (typeof time !== 'number' || !Number.isFinite(time) || time < previous[0]) return false;
        if (!isInteger(offset, previous[1], list.size - 1)) return false;

        previous = [time, offset];
    }

    return true;
};

// The long video piece 1 ([bytes]) starts; null for any other file, or a list that doesn't add up.
export const readLongVideo = (bytes: Uint8Array): LongVideo | null => {
    if (bytes.length > MAX_IPFS_FILE_BYTES || readAscii(bytes, 4, 4) !== 'ftyp') return null;

    const boxes = readTopBoxes(bytes);
    const last = boxes?.[boxes.length - 1];

    if (!last || last.type !== 'free') return null;

    const content = bytes.subarray(last.offset + last.header, last.end);

    if (readAscii(content, 0, LIST_MAGIC.length) !== LIST_MAGIC) return null;

    try {
        const list = JSON.parse(new TextDecoder().decode(content.subarray(LIST_MAGIC.length)));
        return isValidList(list, last.offset) ? { list, head: bytes.subarray(0, last.offset) } : null;
    } catch {
        return null;
    }
};

// A CID of a real one's length (see CID_LENGTH), for sizing a list or a transaction before the pieces are stored.
export const PLACEHOLDER_CID = `bafybei${'a'.repeat(CID_LENGTH - 7)}`;

// The list of a cut video whose other pieces were stored as [cids], in order. (The few bytes [hostedByPoster] adds fit
// in the room cutLongVideo leaves.)
export const buildLongVideoList = (cut: LongVideoCut, details: LongVideoDetails, cids: string[], hostedByPoster = false): LongVideoList => ({
    v: 1,
    ...(hostedByPoster ? { hosted: 'poster' as const } : {}),
    ...details,
    size: cut.head.length + cut.rest.reduce((total, piece) => total + piece.length, 0),
    first: cut.head.length,
    pieces: cut.rest.map((piece, index) => ({ cid: cids[index], size: piece.length })),
});

// Piece 1: the start of the video ([head]), then the list.
export const buildFirstPiece = (head: Uint8Array, list: LongVideoList) => {
    const box = freeBox(encodeList(list));
    const piece = new Uint8Array(head.length + box.length);
    piece.set(head);
    piece.set(box, head.length);
    return piece;
};

export type LongVideoCut = {
    // Piece 1's video; the list goes after it once the other pieces are stored.
    head: Uint8Array,
    // The other pieces, in order. None when the whole video fits in one file.
    rest: Uint8Array[],
};

const splitEvery = (bytes: Uint8Array, size: number) => {
    const parts: Uint8Array[] = [];

    for (let offset = 0; offset < bytes.length; offset += size) {
        parts.push(bytes.subarray(offset, Math.min(offset + size, bytes.length)));
    }

    return parts;
};

// Cuts a fragmented MP4 ([bytes]) into pieces: piece 1 holds as many whole fragments as fit along with the list, which
// is sized with placeholder CIDs of a real CID's length. Null when [bytes] isn't a fragmented MP4.
export const cutLongVideo = (bytes: Uint8Array, details: LongVideoDetails, pieceBytes = LONG_VIDEO_PIECE_BYTES): LongVideoCut | null => {
    if (readAscii(bytes, 4, 4) !== 'ftyp') return null;

    const boxes = readTopBoxes(bytes);
    const fragmentStarts = boxes?.filter((box) => box.type === 'moof').map((box) => box.offset) ?? [];

    if (!fragmentStarts.length) return null;

    if (bytes.length <= pieceBytes) return { head: bytes, rest: [] };

    // Where piece 1's video may end: before a fragment, from the last (the most video in piece 1) to the first (the
    // moov box only, when even the first fragment doesn't fit).
    for (const end of [...fragmentStarts].reverse()) {
        const cut = { head: bytes.subarray(0, end), rest: splitEvery(bytes.subarray(end), pieceBytes) };
        const list = buildLongVideoList(cut, details, cut.rest.map(() => PLACEHOLDER_CID));

        if (end + 8 + encodeList(list).length + LIST_SLACK_BYTES <= pieceBytes) return cut;
    }

    return null;
};

// The other pieces with where each starts and ends in the whole video.
export const getPieceRanges = (list: LongVideoList) => {
    let start = list.first;

    return list.pieces.map((piece) => {
        const range = { ...piece, start, end: start + piece.size };
        start = range.end;
        return range;
    });
};

// Where to start appending to play from [time]: the offset of the last fragment starting at or before it.
export const findFragmentOffset = (list: LongVideoList, time: number) => {
    let low = 0;
    let high = list.index.length - 1;

    while (low < high) {
        const middle = Math.ceil((low + high) / 2);

        if (list.index[middle][0] <= time + 0.001) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }

    return list.index[low][1];
};

// A list's thumbnail, in base64; undefined for none, or for anything but a JPEG (which starts with FF D8 FF). A bad one
// doesn't make the list invalid: the video still plays.
export const getThumbnail = ({ thumbnail }: LongVideoList) =>
    typeof thumbnail === 'string' && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(thumbnail) ? thumbnail : undefined;

export const toThumbnailUrl = (thumbnail: string) => `data:image/jpeg;base64,${thumbnail}`;

export const getLongVideoMimeType = (list: LongVideoList) => `video/mp4; codecs="${list.codecs}"`;
