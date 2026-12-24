import { hexToUint8Array, privateKeyToPublicKey } from 'idena-sdk-js-lite';
import { decrypt, encrypt } from './ecies';

const privateKey = hexToUint8Array(`0x${'11'.repeat(31)}22`);
const publicKey = hexToUint8Array(privateKeyToPublicKey(privateKey));
const otherPrivateKey = hexToUint8Array(`0x${'33'.repeat(32)}`);

const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));
const toBytes = (text: string) => new TextEncoder().encode(text);
const toText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// Encrypted for the key above by eciesjs 0.5.0, the package used before: messages on chain and in people's caches.
const madeByEciesjs = [
    {
        text: 'Hello from eciesjs, γειά σου ❤️',
        encrypted: 'BMisu560hyrLESBWNswOHPqkwIlV/M+umDAyCSfF5qD7ed5OIFCNwm93w5KYZLM0y5w9XT3m9BGpH8RW0Trc1cfV/mAf2oKhP7s7WSAA9SGUzl6LVCyRtO+8V1LfYf7J7qmHG+70SSuDF0nqC7FOckXK6L74UfGfqm2GbjZNEL6VzQy4xSJuD2bvsQ==',
    },
    {
        text: '',
        encrypted: 'BCJe5QozjHSxamUrI6hz+LQRHU/9EdTyGaf7i1IfWhaSlo57xw3a7Dwer1fvX2LBVxUaSrBlIIu6JNWi3UWssv8cxpzFpGZVkJJGQEpXzWL7ZMBpqV+B5VEzn0wqo6IA/w==',
    },
];

describe('messages encrypted by eciesjs', () => {
    it.each(madeByEciesjs)('still decrypt: "$text"', async ({ text, encrypted }) => {
        expect(toText(await decrypt(privateKey, fromBase64(encrypted)))).toBe(text);
    });

    it('do not decrypt with another key', async () => {
        await expect(decrypt(otherPrivateKey, fromBase64(madeByEciesjs[0].encrypted))).rejects.toThrow();
    });
});

describe('encrypting', () => {
    it.each(['', 'a', 'Hello, γειά σου ❤️', 'long '.repeat(20_000)])('gives back what was encrypted, in the same format', async (text) => {
        const encrypted = await encrypt(publicKey, toBytes(text));

        // An uncompressed public key, the nonce and the tag, then the ciphertext.
        expect(encrypted[0]).toBe(4);
        expect(encrypted.length).toBe(65 + 16 + 16 + toBytes(text).length);
        expect(toText(await decrypt(privateKey, encrypted))).toBe(text);
    });

    it('uses a new throwaway key and nonce each time', async () => {
        const first = await encrypt(publicKey, toBytes('same'));
        const second = await encrypt(publicKey, toBytes('same'));

        expect(first.slice(0, 65)).not.toEqual(second.slice(0, 65));
        expect(first.slice(65, 81)).not.toEqual(second.slice(65, 81));
    });
});

// The scan of old messages tries each copy of a message, and goes on when one rejects.
describe('data that is not a message for this key', () => {
    it.each([['public key', 10], ['nonce', 70], ['tag', 90], ['ciphertext', 100]])('rejects when its %s was changed', async (_part, index) => {
        const changed = fromBase64(madeByEciesjs[0].encrypted);
        changed[index] ^= 1;

        await expect(decrypt(privateKey, changed)).rejects.toThrow();
    });

    it.each([0, 1, 33, 65, 81, 96])('rejects when cut to %i bytes', async (length) => {
        await expect(decrypt(privateKey, fromBase64(madeByEciesjs[0].encrypted).slice(0, length))).rejects.toThrow();
    });
});
