import { secp256k1 } from '@noble/curves/secp256k1';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { concatBytes } from '@noble/hashes/utils';

// ECIES in the format of the eciesjs package, which this replaced: messages sent to the contracts before v7 are
// encrypted with it, and so is the messages cache in IndexedDB. The format must not change, or neither can be read.
//
// [throwaway public key, uncompressed: 65][nonce: 16][tag: 16][ciphertext]
//
// The AES-256-GCM key is HKDF-SHA256 (no salt, no info) of the throwaway public key and the shared point, both
// uncompressed.
const PUBLIC_KEY_BYTES = 65;
const NONCE_BYTES = 16;
const TAG_BYTES = 16;

const importKey = (throwawayKey: Uint8Array, sharedPoint: Uint8Array, usage: 'encrypt' | 'decrypt') => {
    const key = hkdf(sha256, concatBytes(throwawayKey, sharedPoint), undefined, undefined, 32);
    return globalThis.crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-GCM', false, [usage]);
};

export const encrypt = async (publicKey: Uint8Array, plaintext: Uint8Array) => {
    const throwawaySecret = secp256k1.utils.randomSecretKey();
    const throwawayKey = secp256k1.getPublicKey(throwawaySecret, false);
    const key = await importKey(throwawayKey, secp256k1.getSharedSecret(throwawaySecret, publicKey, false), 'encrypt');
    const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

    // WebCrypto puts the tag last.
    const encrypted = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new Uint8Array(plaintext)));

    return concatBytes(throwawayKey, nonce, encrypted.subarray(-TAG_BYTES), encrypted.subarray(0, -TAG_BYTES));
};

// Rejects when it wasn't encrypted for this key, was changed, or isn't in this format.
export const decrypt = async (privateKey: Uint8Array, data: Uint8Array) => {
    const tagStart = PUBLIC_KEY_BYTES + NONCE_BYTES;
    const ciphertextStart = tagStart + TAG_BYTES;
    const throwawayKey = data.subarray(0, PUBLIC_KEY_BYTES);
    const nonce = new Uint8Array(data.subarray(PUBLIC_KEY_BYTES, tagStart));
    const encrypted = new Uint8Array(concatBytes(data.subarray(ciphertextStart), data.subarray(tagStart, ciphertextStart)));
    const key = await importKey(throwawayKey, secp256k1.getSharedSecret(privateKey, throwawayKey, false), 'decrypt');

    return new Uint8Array(await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, encrypted));
};
