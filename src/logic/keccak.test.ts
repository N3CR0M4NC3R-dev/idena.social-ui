import { keccak256 } from './keccak';

// Made by js-sha3 0.9.3, the package used before: conversation keys are saved with these hashes, so they must stay the same.
describe('keccak256', () => {
    it.each([
        ['', 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'],
        ['abc', '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45'],
        ['Hello, γειά σου ❤️ 🎉', 'fba3eb831c426546fd7124e19067fefaa6aaa2b1e6d8b07422fde3d106c1f24b'],
        ['long '.repeat(1000), '5076340a94a608252bf8f2517cb00739fa9b2c58cc9378a313f3d5649f028765'],
    ])('hashes text as before', (text, hash) => {
        expect(keccak256(text)).toBe(hash);
        expect(keccak256(new TextEncoder().encode(text))).toBe(hash);
    });
});
