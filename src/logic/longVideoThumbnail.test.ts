import { getContrast } from './longVideoThumbnail';

const pixels = (brightnesses: number[]) => new Uint8ClampedArray(brightnesses.flatMap((value) => [value, value, value, 255]));

describe('getContrast', () => {
    it('is none for a frame of one shade, black or white', () => {
        expect(getContrast(pixels(Array(100).fill(0)))).toBe(0);
        expect(getContrast(pixels(Array(100).fill(255)))).toBeCloseTo(0, 5);
    });

    it('is more for a picture than for a faint one', () => {
        const picture = getContrast(pixels(Array.from({ length: 100 }, (_, index) => index * 2)));
        const fadingIn = getContrast(pixels(Array.from({ length: 100 }, (_, index) => index / 10)));

        expect(picture).toBeGreaterThan(fadingIn * 5);
        expect(fadingIn).toBeGreaterThan(0);
    });
});
