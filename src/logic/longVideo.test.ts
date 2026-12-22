import { buildFirstPiece, buildLongVideoList, cutLongVideo, findFragmentOffset, getPieceRanges, getThumbnail, PLACEHOLDER_CID, readLongVideo, type LongVideoList } from './longVideo';

// A box: its size, its type, then [contentLength] bytes counting up (so that cuts in the wrong place show).
const box = (type: string, contentLength: number) => {
    const bytes = new Uint8Array(8 + contentLength);
    new DataView(bytes.buffer).setUint32(0, bytes.length);
    bytes.set(Array.from(type, (char) => char.charCodeAt(0)), 4);
    for (let index = 8; index < bytes.length; index++) bytes[index] = index % 251;
    return bytes;
};

const concat = (parts: Uint8Array[]) => {
    const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
};

// A fragmented MP4: ftyp, moov, then a moof and an mdat per fragment, each mdat [mdatBytes] long; and its index.
const fragmentedMp4 = (fragments: number, mdatBytes: number) => {
    const parts = [box('ftyp', 16), box('moov', 600)];
    const index: [number, number][] = [];
    let offset = parts[0].length + parts[1].length;

    for (let fragment = 0; fragment < fragments; fragment++) {
        index.push([fragment * 2, offset]);
        const pair = [box('moof', 100), box('mdat', mdatBytes)];
        parts.push(...pair);
        offset += pair[0].length + pair[1].length;
    }

    return { bytes: concat(parts), index };
};

const details = (index: [number, number][]) => ({ codecs: 'avc1.64001e, mp4a.40.2', duration: index.length * 2, index });

const fakeCid = (number: number) => `bafybei${String(number).padStart(52, 'a').replace(/[^a-z2-7]/g, 'a')}`;

// Cuts [bytes] and builds piece 1 as posting does, with fake CIDs.
const post = (bytes: Uint8Array, index: [number, number][], pieceBytes: number) => {
    const cut = cutLongVideo(bytes, details(index), pieceBytes)!;
    const list = buildLongVideoList(cut, details(index), cut.rest.map((_, number) => fakeCid(number)));
    return { cut, list, piece1: buildFirstPiece(cut.head, list) };
};

describe('cutLongVideo', () => {
    it('keeps a video that fits in one file whole', () => {
        const { bytes, index } = fragmentedMp4(3, 1000);
        expect(cutLongVideo(bytes, details(index), 900_000)).toEqual({ head: bytes, rest: [] });
    });

    it('puts whole fragments and the list in piece 1, and the rest in pieces that join back into the video', () => {
        const { bytes, index } = fragmentedMp4(40, 9000);
        const { cut, piece1 } = post(bytes, index, 50_000);

        expect(piece1.length).toBeLessThanOrEqual(50_000);
        expect(index.map(([, offset]) => offset)).toContain(cut.head.length);
        expect(cut.rest.length).toBeGreaterThan(1);
        expect(cut.rest.every((piece) => piece.length <= 50_000)).toBe(true);
        expect(concat([cut.head, ...cut.rest])).toEqual(bytes);
    });

    it('leaves only the moov box in piece 1 when even the first fragment does not fit', () => {
        const { bytes, index } = fragmentedMp4(5, 60_000);
        const { cut } = post(bytes, index, 50_000);

        expect(cut.head.length).toBe(index[0][1]);
        expect(concat([cut.head, ...cut.rest])).toEqual(bytes);
    });

    it('refuses a file that is not a fragmented MP4', () => {
        expect(cutLongVideo(concat([box('ftyp', 16), box('moov', 100), box('mdat', 100_000)]), details([[0, 0]]), 50_000)).toBeNull();
        expect(cutLongVideo(new Uint8Array(100_000), details([[0, 0]]), 50_000)).toBeNull();
    });
});

describe('readLongVideo', () => {
    const { bytes, index } = fragmentedMp4(40, 9000);
    const { cut, list, piece1 } = post(bytes, index, 50_000);

    it('sizes piece 1 exactly with placeholder CIDs', () => {
        expect(buildFirstPiece(cut.head, buildLongVideoList(cut, details(index), cut.rest.map(() => PLACEHOLDER_CID)))).toHaveLength(piece1.length);
    });

    it('reads back the list and the start of the video', () => {
        const longVideo = readLongVideo(piece1)!;

        expect(longVideo.list).toEqual(list);
        expect(longVideo.head).toEqual(cut.head);
    });

    it('reads back a video kept only on the poster\'s node, its list saying so, and it still fits in piece 1', () => {
        const hosted = buildLongVideoList(cut, details(index), list.pieces.map((piece) => piece.cid), true);
        const piece = buildFirstPiece(cut.head, hosted);

        expect(readLongVideo(piece)?.list.hosted).toBe('poster');
        expect(readLongVideo(piece1)?.list.hosted).toBeUndefined();
        expect(piece.length).toBeLessThanOrEqual(50_000);
    });

    it('reads a first fragment starting a little before 0', () => {
        const early = buildLongVideoList(cut, details([[-0.044, index[0][1]], ...index.slice(1)]), list.pieces.map((piece) => piece.cid));
        expect(readLongVideo(buildFirstPiece(cut.head, early))?.list.index[0][0]).toBe(-0.044);
    });

    it('is null for a plain MP4, for other free boxes and for other files', () => {
        expect(readLongVideo(bytes.subarray(0, cut.head.length))).toBeNull();
        expect(readLongVideo(concat([cut.head, box('free', 50)]))).toBeNull();
        expect(readLongVideo(new Uint8Array(1000))).toBeNull();
    });

    it('is null for a list that does not add up', () => {
        const tampered = (change: (list: LongVideoList) => void) => {
            const copy = structuredClone(list);
            change(copy);
            return readLongVideo(buildFirstPiece(cut.head, copy));
        };

        expect(tampered(() => {})).not.toBeNull();
        expect(tampered((copy) => copy.size++)).toBeNull();
        expect(tampered((copy) => copy.first--)).toBeNull();
        expect(tampered((copy) => copy.pieces[0].cid = 'not a cid')).toBeNull();
        expect(tampered((copy) => copy.pieces[0].size = 2_000_000)).toBeNull();
        expect(tampered((copy) => copy.index.reverse())).toBeNull();
        expect(tampered((copy) => copy.codecs = 'avc1"; x=1')).toBeNull();
        expect(tampered((copy) => (copy as { v: number }).v = 2)).toBeNull();
        expect(tampered((copy) => (copy as { hosted?: string }).hosted = 'elsewhere')).toBeNull();
    });
});

describe('thumbnails', () => {
    const jpeg = (length: number) => btoa(String.fromCharCode(0xff, 0xd8, 0xff, ...Array.from({ length: length - 3 }, (_, index) => index % 256)));

    it('go in piece 1 with the list, which still fits, and take nothing from the video', () => {
        const { bytes, index } = fragmentedMp4(20, 5_000);
        const thumbnail = jpeg(20_000);
        const withThumbnail = { ...details(index), thumbnail };
        const cut = cutLongVideo(bytes, withThumbnail, 60_000)!;
        const list = buildLongVideoList(cut, withThumbnail, cut.rest.map((_, number) => fakeCid(number)), true);
        const piece1 = buildFirstPiece(cut.head, list);

        expect(piece1.length).toBeLessThanOrEqual(60_000);
        expect(concat([cut.head, ...cut.rest])).toEqual(bytes);

        const read = readLongVideo(piece1)!;
        expect(read.head).toEqual(cut.head);
        expect(getThumbnail(read.list)).toBe(thumbnail);
    });

    it.each([
        ['a video without one', undefined],
        ['another kind of picture', btoa('\x89PNG\r\n\x1a\n....')],
        ['a url', 'https://example.com/a.jpg'],
        ['a quote that could end an attribute', '/9j/AAAA" onerror="alert(1)'],
        ['a list instead of text', ['/9j/AAAA']],
    ])('are left out for %s, and the video still plays', (_, thumbnail) => {
        const { bytes, index } = fragmentedMp4(10, 20_000);
        const cut = cutLongVideo(bytes, details(index), 50_000)!;
        const list = { ...buildLongVideoList(cut, details(index), cut.rest.map((__, number) => fakeCid(number))), thumbnail } as LongVideoList;

        const read = readLongVideo(buildFirstPiece(cut.head, list));

        expect(read).not.toBeNull();
        expect(getThumbnail(read!.list)).toBeUndefined();
    });
});

describe('getPieceRanges and findFragmentOffset', () => {
    const { bytes, index } = fragmentedMp4(40, 9000);
    const { list } = post(bytes, index, 50_000);

    it('places each piece after piece 1 video', () => {
        const ranges = getPieceRanges(list);

        expect(ranges[0].start).toBe(list.first);
        expect(ranges[ranges.length - 1].end).toBe(bytes.length);
    });

    it('finds the fragment a time falls in', () => {
        expect(findFragmentOffset(list, 0)).toBe(index[0][1]);
        expect(findFragmentOffset(list, 41.5)).toBe(index[20][1]);
        expect(findFragmentOffset(list, 42)).toBe(index[21][1]);
        expect(findFragmentOffset(list, 1000)).toBe(index[39][1]);
    });
});
