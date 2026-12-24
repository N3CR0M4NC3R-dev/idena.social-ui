import { secp256k1 } from '@noble/curves/secp256k1';
import { sha3_256 } from '@noble/hashes/sha3';
import { hexToUint8Array, toHexString } from 'idena-sdk-js-lite';
import type { UnlockKey } from './signedTx';

// The private key you log in with, and how this browser keeps it.
//
// Saved, it's only ever encrypted with your password (WrappedKey): AES-GCM under a key PBKDF2 derives from the password
// and a random salt, slow enough to make guessing passwords costly. The password itself is never saved. Unlocked, a tab
// holds the derived key in memory, and decrypts the private key each time it's used, never keeping it.
//
// An unlocked tab stays unlocked across reloads (a handoff in sessionStorage, read once and only for a few seconds),
// and gives the derived key to new tabs of the same account (over a BroadcastChannel), so the password is asked only
// when no tab is unlocked.

// A key as the Idena apps export it: AES-GCM with the password's sha3-256, the 12-byte IV first, in hex.
export type ExportedKey = { encryptedPrivateKey: string, password: string };

// A key as this browser saves it. data is the 12-byte IV then the ciphertext, in hex, like an exported key.
export type WrappedKey = { v: 1, iterations: number, salt: string, data: string };

// OWASP's recommendation for PBKDF2-HMAC-SHA256. Kept in each saved key: a key saved with fewer is saved again with
// these once unlocked.
export const WRAP_ITERATIONS = 600_000;

const SALT_BYTES = 16;
const IV_BYTES = 12;

const toBytes = (hex: string) => new Uint8Array(hexToUint8Array(hex));
const toHex = (bytes: Uint8Array) => toHexString(bytes, false);

// The key the Idena apps encrypt an exported key with.
const hashPassword = (password: string) => new Uint8Array(sha3_256(new TextEncoder().encode(password)));

const encryptAesGcm = async (rawKey: Uint8Array<ArrayBuffer>, plain: Uint8Array<ArrayBuffer>) => {
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    return `${toHex(iv)}${toHex(ciphertext)}`;
};

// Throws when the key is wrong, or the data was changed.
const decryptAesGcm = async (rawKey: Uint8Array<ArrayBuffer>, data: string) => {
    const bytes = toBytes(data);
    const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, IV_BYTES) }, key, bytes.slice(IV_BYTES)));
};

const deriveWrappingKey = async (password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) => {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256));
};

// The plain private key (0x and hex) of a key the Idena apps exported. Throws when the password is wrong.
export const unlockExportedKey = async ({ encryptedPrivateKey, password }: ExportedKey) =>
    toHexString(await decryptAesGcm(hashPassword(password), encryptedPrivateKey));

// A plain private key (0x and hex) exported with a password as the Idena apps do it: 120 hex characters, without 0x,
// which they and unlockExportedKey open.
export const exportPrivateKey = (privateKey: string, password: string) =>
    encryptAesGcm(hashPassword(password), toBytes(privateKey));

// A new private key (0x and hex), for a new account.
export const generatePrivateKey = () => toHexString(secp256k1.utils.randomSecretKey(), true);

// Encrypts a plain private key with your password, under a new salt. Gives what's saved, and the key that unlocks it.
export const wrapPrivateKey = async (privateKey: string, password: string, iterations = WRAP_ITERATIONS) => {
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const wrappingKey = await deriveWrappingKey(password, salt, iterations);
    const wrapped: WrappedKey = { v: 1, iterations, salt: toHex(salt), data: await encryptAesGcm(wrappingKey, toBytes(privateKey)) };
    return { wrapped, wrappingKey };
};

// The plain private key (0x and hex) of a saved key. Throws when the key doesn't open it.
export const unwrapPrivateKey = async (wrapped: WrappedKey, wrappingKey: Uint8Array<ArrayBuffer>) =>
    toHexString(await decryptAesGcm(wrappingKey, wrapped.data));

// Whether a key (handed over by a reload or another tab) opens a saved key.
export const opensWrappedKey = async (wrapped: WrappedKey, wrappingKey: Uint8Array<ArrayBuffer>) => {
    try {
        await unwrapPrivateKey(wrapped, wrappingKey);
        return true;
    } catch {
        return false;
    }
};

// The key that opens a saved key with your password, or undefined when the password is wrong.
export const unlockWrappedKey = async (wrapped: WrappedKey, password: string) => {
    const wrappingKey = await deriveWrappingKey(password, toBytes(wrapped.salt), wrapped.iterations);
    return await opensWrappedKey(wrapped, wrappingKey) ? wrappingKey : undefined;
};

const isHex = (value: unknown, bytes?: number): value is string =>
    typeof value === 'string' && /^([0-9a-f]{2})+$/i.test(value) && (bytes === undefined || value.length === bytes * 2);

const isWrappingKeyHex = (value: unknown): value is string => isHex(value, 32);

export const serializeWrappedKey = (wrapped: WrappedKey) => JSON.stringify(wrapped);

export const parseWrappedKey = (stored: string | null): WrappedKey | undefined => {
    try {
        const parsed = JSON.parse(stored ?? '') as Partial<WrappedKey> | null;

        if (parsed?.v === 1 && Number.isSafeInteger(parsed.iterations) && parsed.iterations! > 0 && isHex(parsed.salt, SALT_BYTES) && isHex(parsed.data) && parsed.data.length > IV_BYTES * 2) {
            return { v: 1, iterations: parsed.iterations!, salt: parsed.salt, data: parsed.data };
        }
    } catch {
        // Not JSON.
    }

    return undefined;
};

// This tab's unlocked key.

type Unlocked = { address: string, wrapped: WrappedKey, wrappingKey: Uint8Array<ArrayBuffer> };

let unlocked: Unlocked | undefined;

// The plain private key, for one use. Throws while locked.
export const getUnlockedKey: UnlockKey = async () => {
    if (!unlocked) {
        throw new Error('The key is locked.');
    }

    return unwrapPrivateKey(unlocked.wrapped, unlocked.wrappingKey);
};

// The reload handoff: written when the page goes away, read (and removed) when it starts again.

export const UNLOCK_HANDOFF = 'unlockHandoff';
const HANDOFF_MAX_AGE_MS = 10_000;

const writeHandoff = () => {
    if (unlocked) {
        sessionStorage.setItem(UNLOCK_HANDOFF, JSON.stringify({ address: unlocked.address, key: toHex(unlocked.wrappingKey), at: Date.now() }));
    }
};

// Back from the back/forward cache, the page kept its memory: the handoff isn't needed.
const dropHandoffOnRestore = (event: PageTransitionEvent) => {
    if (event.persisted) {
        sessionStorage.removeItem(UNLOCK_HANDOFF);
    }
};

// The key a reload of this tab handed over for `address`, if it's still fresh. Always removes the handoff: call it once
// at startup, whatever the session.
export const takeReloadHandoff = (address: string, tab: Storage = sessionStorage, now = Date.now()) => {
    const stored = tab.getItem(UNLOCK_HANDOFF);
    tab.removeItem(UNLOCK_HANDOFF);

    try {
        const handoff = JSON.parse(stored ?? '') as { address?: unknown, key?: unknown, at?: unknown } | null;
        const age = typeof handoff?.at === 'number' ? now - handoff.at : -1;

        if (address && handoff?.address === address.toLowerCase() && isWrappingKeyHex(handoff.key) && age >= 0 && age < HANDOFF_MAX_AGE_MS) {
            return toBytes(handoff.key);
        }
    } catch {
        // Nothing handed over.
    }

    return undefined;
};

// Sharing with this site's other tabs: a locked tab asks, and unlocked tabs of the same account answer with their key.
// A tab unlocked with your password also sends its key unasked, to the tabs waiting for it.

const UNLOCK_CHANNEL = 'idena-social-unlock';

type UnlockMessage = { type: 'request', address: string } | { type: 'key', address: string, key: string };

let answeringChannel: BroadcastChannel | undefined;

const postKey = (channel: BroadcastChannel) => {
    if (unlocked) {
        channel.postMessage({ type: 'key', address: unlocked.address, key: toHex(unlocked.wrappingKey) } satisfies UnlockMessage);
    }
};

const startAnswering = () => {
    if (answeringChannel || typeof BroadcastChannel === 'undefined') {
        return;
    }

    answeringChannel = new BroadcastChannel(UNLOCK_CHANNEL);
    answeringChannel.onmessage = (event: MessageEvent<Partial<UnlockMessage> | null>) => {
        if (event.data?.type === 'request' && unlocked && event.data.address === unlocked.address) {
            postKey(answeringChannel!);
        }
    };
};

// Unlocks this tab with a key that opens `wrapped`: it then survives reloads, and answers other tabs.
export const setUnlockedKey = (address: string, wrapped: WrappedKey, wrappingKey: Uint8Array<ArrayBuffer>) => {
    unlocked = { address: address.toLowerCase(), wrapped, wrappingKey };

    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', writeHandoff);
        window.addEventListener('pageshow', dropHandoffOnRestore);
    }

    startAnswering();
};

// Gives this tab's key to the tabs of the same account waiting for it.
export const shareUnlockedKey = () => {
    if (answeringChannel) {
        postKey(answeringChannel);
    }
};

// Forgets this tab's key, and any reload handoff: logging out.
export const forgetUnlockedKey = (tab: Storage = sessionStorage) => {
    unlocked = undefined;
    tab.removeItem(UNLOCK_HANDOFF);
};

// Calls back with each key another tab sends for `address`. Returns the function that stops listening.
export const onKeyShared = (address: string, callback: (wrappingKey: Uint8Array<ArrayBuffer>) => void) => {
    if (typeof BroadcastChannel === 'undefined') {
        return () => undefined;
    }

    const channel = new BroadcastChannel(UNLOCK_CHANNEL);
    channel.onmessage = (event: MessageEvent<Partial<UnlockMessage> | null>) => {
        const data = event.data;
        if (data?.type === 'key' && data.address === address.toLowerCase() && isWrappingKeyHex(data.key)) {
            callback(toBytes(data.key));
        }
    };

    return () => channel.close();
};

// Asks the other tabs for `address`'s key. Each key that comes back within `waitMs` is offered to `accept`, until one
// is accepted. Gives that key, or undefined.
export const requestKeyFromOtherTabs = (address: string, accept: (wrappingKey: Uint8Array<ArrayBuffer>) => Promise<boolean>, waitMs = 300) =>
    new Promise<Uint8Array<ArrayBuffer> | undefined>((resolve) => {
        if (typeof BroadcastChannel === 'undefined') {
            resolve(undefined);
            return;
        }

        let done = false;

        const finish = (wrappingKey?: Uint8Array<ArrayBuffer>) => {
            if (!done) {
                done = true;
                clearTimeout(timeout);
                stop();
                resolve(wrappingKey);
            }
        };

        const stop = onKeyShared(address, (wrappingKey) => {
            accept(wrappingKey).then((accepted) => accepted && finish(wrappingKey));
        });

        const timeout = setTimeout(() => finish(), waitMs);

        const channel = new BroadcastChannel(UNLOCK_CHANNEL);
        channel.postMessage({ type: 'request', address: address.toLowerCase() } satisfies UnlockMessage);
        channel.close();
    });
