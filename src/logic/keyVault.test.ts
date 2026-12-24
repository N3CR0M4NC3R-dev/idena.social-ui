import { createHash } from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import { hexToUint8Array, toHexString } from 'idena-sdk-js-lite';
import { exportPrivateKey, forgetUnlockedKey, generatePrivateKey, getUnlockedKey, onKeyShared, opensWrappedKey, parseWrappedKey, requestKeyFromOtherTabs, serializeWrappedKey, setUnlockedKey, shareUnlockedKey, takeReloadHandoff, UNLOCK_HANDOFF, unlockExportedKey, unlockWrappedKey, unwrapPrivateKey, wrapPrivateKey, WRAP_ITERATIONS } from './keyVault';

const fakeStorage = (init: Record<string, string> = {}) => {
    const map = new Map(Object.entries(init));
    const storage = {
        getItem: (key: string) => map.has(key) ? map.get(key)! : null,
        setItem: (key: string, value: string) => void map.set(key, String(value)),
        removeItem: (key: string) => void map.delete(key),
        clear: () => map.clear(),
        key: (index: number) => [...map.keys()][index] ?? null,
        get length() { return map.size; },
    } as Storage;
    return { storage, entries: () => Object.fromEntries(map) };
};

const privateKey = `0x${'22'.repeat(32)}`;
const address = '0x8A7dc59baA49EbD348221e3e9a830536684cA9BC';
// Few iterations keep the tests fast: the app uses WRAP_ITERATIONS.
const iterations = 1000;

const delivered = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('saving a key encrypted with your password', () => {
    it('opens with the password only, and gives back the private key', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);

        expect(wrapped).toMatchObject({ v: 1, iterations });
        expect(JSON.stringify(wrapped)).not.toContain('22'.repeat(32));
        expect(await unwrapPrivateKey(wrapped, wrappingKey)).toBe(privateKey);

        const unlocked = await unlockWrappedKey(wrapped, 'pw');
        expect(unlocked && toHexString(unlocked)).toBe(toHexString(wrappingKey));
        expect(await unlockWrappedKey(wrapped, 'wrong')).toBeUndefined();
    });

    it('uses a new salt each time, and a key opens only the one it was made for', async () => {
        const first = await wrapPrivateKey(privateKey, 'pw', iterations);
        const second = await wrapPrivateKey(privateKey, 'pw', iterations);

        expect(first.wrapped.salt).not.toBe(second.wrapped.salt);
        expect(await opensWrappedKey(first.wrapped, first.wrappingKey)).toBe(true);
        expect(await opensWrappedKey(first.wrapped, second.wrappingKey)).toBe(false);
    });

    it('doesn\'t open once its data was changed', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);
        const last = wrapped.data.slice(-2) === '00' ? '01' : '00';

        expect(await opensWrappedKey({ ...wrapped, data: `${wrapped.data.slice(0, -2)}${last}` }, wrappingKey)).toBe(false);
    });

    it('reads back what it saves, and nothing else', async () => {
        const { wrapped } = await wrapPrivateKey(privateKey, 'pw', iterations);

        expect(parseWrappedKey(serializeWrappedKey(wrapped))).toEqual(wrapped);
        expect(parseWrappedKey(null)).toBeUndefined();
        expect(parseWrappedKey('not json')).toBeUndefined();
        expect(parseWrappedKey(JSON.stringify({ ...wrapped, v: 2 }))).toBeUndefined();
        expect(parseWrappedKey(JSON.stringify({ ...wrapped, iterations: 0 }))).toBeUndefined();
        expect(parseWrappedKey(JSON.stringify({ ...wrapped, salt: 'zz' }))).toBeUndefined();
        expect(parseWrappedKey(JSON.stringify({ ...wrapped, data: 'ab' }))).toBeUndefined();
    });

    it('defaults to OWASP\'s iterations for PBKDF2-SHA256', () => {
        expect(WRAP_ITERATIONS).toBe(600_000);
    });

    it('opens a key as the Idena apps export it', async () => {
        const key = new Uint8Array(32).fill(0x22);
        const iv = new Uint8Array(12).fill(7);
        const aesKey = await crypto.subtle.importKey('raw', new Uint8Array(createHash('sha3-256').update('pw').digest()), 'AES-GCM', false, ['encrypt']);
        const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, key));
        const encryptedPrivateKey = `${toHexString(iv, false)}${toHexString(ciphertext, false)}`;

        expect(await unlockExportedKey({ encryptedPrivateKey, password: 'pw' })).toBe(privateKey);
        await expect(unlockExportedKey({ encryptedPrivateKey, password: 'wrong' })).rejects.toThrow();
    });

    it('exports a key as the Idena apps do, under a new IV each time', async () => {
        const encryptedPrivateKey = await exportPrivateKey(privateKey, 'pw');

        expect(encryptedPrivateKey).toMatch(/^[0-9a-f]{120}$/);
        expect(await exportPrivateKey(privateKey, 'pw')).not.toBe(encryptedPrivateKey);

        // Opened the Idena apps' way: AES-GCM with the password's sha3-256, the 12-byte IV first.
        const bytes = hexToUint8Array(encryptedPrivateKey);
        const aesKey = await crypto.subtle.importKey('raw', new Uint8Array(createHash('sha3-256').update('pw').digest()), 'AES-GCM', false, ['decrypt']);
        const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, aesKey, bytes.slice(12)));
        expect(toHexString(plain, true)).toBe(privateKey);

        expect(await unlockExportedKey({ encryptedPrivateKey, password: 'pw' })).toBe(privateKey);
        await expect(unlockExportedKey({ encryptedPrivateKey, password: 'wrong' })).rejects.toThrow();
    });
});

describe('a new private key', () => {
    it('is a random, valid secp256k1 key, in hex with 0x', () => {
        const first = generatePrivateKey();

        expect(first).toMatch(/^0x[0-9a-f]{64}$/);
        expect(secp256k1.utils.isValidSecretKey(hexToUint8Array(first))).toBe(true);
        expect(generatePrivateKey()).not.toBe(first);
    });
});

describe('the reload handoff', () => {
    const wrappingKey = new Uint8Array(32).fill(5);
    const handoff = (at: number, forAddress = address.toLowerCase(), key = toHexString(wrappingKey, false)) => ({ [UNLOCK_HANDOFF]: JSON.stringify({ address: forAddress, key, at }) });

    it('gives the key once, for the same address, while it\'s fresh', () => {
        const tab = fakeStorage(handoff(1000));

        expect(takeReloadHandoff(address, tab.storage, 1000 + 9_999)).toEqual(wrappingKey);
        expect(tab.entries()).toEqual({});
        expect(takeReloadHandoff(address, tab.storage, 1000)).toBeUndefined();
    });

    it('gives nothing when it\'s stale, from the future, for another address or not a key, and is removed anyway', () => {
        const cases = [
            { stored: handoff(1000), address, now: 1000 + 10_000 },
            { stored: handoff(1000), address, now: 999 },
            { stored: handoff(1000, '0x0000000000000000000000000000000000000001'), address, now: 1000 },
            { stored: handoff(1000), address: '', now: 1000 },
            { stored: handoff(1000, address.toLowerCase(), 'abcd'), address, now: 1000 },
            { stored: { [UNLOCK_HANDOFF]: 'not json' }, address, now: 1000 },
        ];

        cases.forEach(({ stored, address: forAddress, now }) => {
            const tab = fakeStorage(stored);
            expect(takeReloadHandoff(forAddress, tab.storage, now)).toBeUndefined();
            expect(tab.entries()).toEqual({});
        });
    });
});

describe('the unlocked key, and sharing it with other tabs', () => {
    afterEach(() => {
        forgetUnlockedKey(fakeStorage().storage);
    });

    it('gives the private key while unlocked, and refuses once forgotten', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);
        const tab = fakeStorage({ [UNLOCK_HANDOFF]: '{}', other: 'kept' });

        await expect(getUnlockedKey()).rejects.toThrow();

        setUnlockedKey(address, wrapped, wrappingKey);
        expect(await getUnlockedKey()).toBe(privateKey);

        forgetUnlockedKey(tab.storage);
        await expect(getUnlockedKey()).rejects.toThrow();
        expect(tab.entries()).toEqual({ other: 'kept' });
    });

    it('answers a tab asking for the same account\'s key, with a key that opens its saved key', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);
        setUnlockedKey(address, wrapped, wrappingKey);

        const shared = await requestKeyFromOtherTabs(address.toLowerCase(), (key) => opensWrappedKey(wrapped, key));

        expect(shared && toHexString(shared)).toBe(toHexString(wrappingKey));
    });

    it('gives nothing to a tab of another account, or when the key doesn\'t open its saved key', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);
        const other = await wrapPrivateKey(privateKey, 'pw', iterations);
        setUnlockedKey(address, wrapped, wrappingKey);

        expect(await requestKeyFromOtherTabs('0x0000000000000000000000000000000000000001', async () => true, 100)).toBeUndefined();
        expect(await requestKeyFromOtherTabs(address, (key) => opensWrappedKey(other.wrapped, key), 100)).toBeUndefined();
    });

    it('sends its key, once unlocked with the password, to the tabs waiting for it', async () => {
        const { wrapped, wrappingKey } = await wrapPrivateKey(privateKey, 'pw', iterations);
        const received: string[] = [];
        const stop = onKeyShared(address, (key) => received.push(toHexString(key)));

        setUnlockedKey(address, wrapped, wrappingKey);
        shareUnlockedKey();
        await delivered();

        expect(received).toEqual([toHexString(wrappingKey)]);
        stop();
    });
});
