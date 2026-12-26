import { createHash } from 'node:crypto';
import { privateKeyToAddress, toHexString } from 'idena-sdk-js-lite';
import type { RpcClient } from './asyncUtils';
import type { WrappedKey } from './keyVault';
import { announceLogout, checkFullAccessNode, checkKeyCredentials, checkRestrictedNode, defaultNodeApiKey, defaultNodeUrl, defaultWebAppUrl, endSession, isLoginAddress, normalizeUrl, persistAddressSession, onLogoutElsewhere, persistKeySession, persistNodeSession, readBrowsingNode, readLoginPrefill, readSession, removeStaleSessionData, saveWrappedKey, setLoginNotice, takeLoginNotice, updateSessionAddress } from './session';
import { encryptAESGCM } from './utils';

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

const address = '0x8A7dc59baA49EbD348221e3e9a830536684cA9BC';
const key120 = 'ab'.repeat(60);

const wrappedKey: WrappedKey = { v: 1, iterations: 1000, salt: '11'.repeat(16), data: 'cd'.repeat(60) };

const keySession = { loginMethod: 'key', loginAddress: address, wrappedPrivateKey: JSON.stringify(wrappedKey) };
// A legacy session: the exported key, and its password beside it.
const exportedKeySession = { loginMethod: 'key', loginAddress: address, encryptedPrivateKey: key120, password: 'pw' };
const nodeSession = { loginMethod: 'rpc', loginAddress: address, loginNodeUrl: 'http://localhost:9009', loginNodeKey: 'secret' };
const customNode = { nodeUrl: 'https://node.example.com', nodeKey: 'key' };

describe('removeStaleSessionData', () => {
    it('removes what older versions saved, without logging anyone in, and keeps the settings', () => {
        const { storage, entries } = fakeStorage({
            makePostsWith: 'idena-app', webAppUrl: 'https://app.idena.io', postersAddress: address, moderatorWitnesses: '[]', moderatorVerification: '{}',
            saveEncryptedKey: 'true', encryptedPrivateKey: key120, savePassword: 'true', password: 'pw', nodeUrl: 'http://localhost:9009', nodeKey: 'secret',
            findPostsWith: 'rpc', theme: 'dark',
        });

        removeStaleSessionData(storage, fakeStorage().storage);

        expect(entries()).toEqual({ findPostsWith: 'rpc', theme: 'dark' });
        expect(readSession(storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
    });

    it('keeps a session you stayed logged in with', () => {
        const { storage, entries } = fakeStorage({ ...keySession, ...customNode });

        removeStaleSessionData(storage, fakeStorage().storage);

        expect(entries()).toEqual({ ...keySession, ...customNode });
    });

    it('logs out an older version\'s private-key session, which saved the password, from either store, with a notice', () => {
        const local = fakeStorage({ ...exportedKeySession, ...customNode, theme: 'dark' });
        const tab = fakeStorage({ ...exportedKeySession, password: '' });

        removeStaleSessionData(local.storage, tab.storage);

        expect(local.entries()).toEqual({ theme: 'dark' });
        expect(tab.entries()).toEqual({ loginNotice: expect.stringContaining('log in again') });
        expect(readSession(local.storage, tab.storage)).toEqual({ loginMethod: 'none' });
    });
});

describe('readSession', () => {
    it('reads the session from this tab, or else from this browser', () => {
        expect(readSession(fakeStorage(keySession).storage, fakeStorage().storage)).toEqual({ loginMethod: 'key', address, wrapped: wrappedKey });
        expect(readSession(fakeStorage().storage, fakeStorage(nodeSession).storage)).toEqual({ loginMethod: 'rpc', address, nodeUrl: 'http://localhost:9009', nodeKey: 'secret' });
        expect(readSession(fakeStorage(keySession).storage, fakeStorage(nodeSession).storage).loginMethod).toBe('rpc');
    });

    it('is logged out without a saved key it can read, as an older version\'s session, or the node', () => {
        expect(readSession(fakeStorage({ ...keySession, wrappedPrivateKey: '{"v":1}' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage({ ...keySession, wrappedPrivateKey: 'not json' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage({ ...keySession, loginAddress: '' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage(exportedKeySession).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage({ loginMethod: 'rpc' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage({ loginMethod: 'rpc', loginNodeUrl: 'http://localhost:9009' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'rpc', address: '', nodeUrl: 'http://localhost:9009', nodeKey: '' });
    });
});

describe('persisting a session', () => {

    it('saves it in this browser when you stay logged in, and for this tab only otherwise', () => {
        const staying = { local: fakeStorage(), tab: fakeStorage() };
        const tabOnly = { local: fakeStorage(), tab: fakeStorage() };

        persistKeySession({ address, wrappedKey, node: customNode, stayLoggedIn: true }, staying.local.storage, staying.tab.storage);
        persistNodeSession({ address, nodeUrl: 'http://localhost:9009', nodeKey: 'secret', stayLoggedIn: false }, tabOnly.local.storage, tabOnly.tab.storage);

        expect(staying.local.entries()).toEqual({ ...keySession, ...customNode });
        expect(staying.tab.entries()).toEqual({});
        expect(tabOnly.local.entries()).toEqual({});
        expect(tabOnly.tab.entries()).toEqual(nodeSession);
    });

    it('doesn\'t store the default node, and replaces any session left in either store', () => {
        const local = fakeStorage({ ...nodeSession, theme: 'dark' });
        const tab = fakeStorage({ ...keySession, ...customNode, loginPrefill: '{}' });

        persistKeySession({ address, wrappedKey, node: { nodeUrl: defaultNodeUrl, nodeKey: defaultNodeApiKey }, stayLoggedIn: false }, local.storage, tab.storage);

        expect(local.entries()).toEqual({ theme: 'dark' });
        expect(tab.entries()).toEqual(keySession);
    });

    it('replaces the saved key in the store the session is in', () => {
        const local = fakeStorage({ theme: 'dark' });
        const tab = fakeStorage({ ...keySession, ...customNode });
        const replaced = { ...wrappedKey, salt: '22'.repeat(16) };

        saveWrappedKey(replaced, local.storage, tab.storage);

        expect(local.entries()).toEqual({ theme: 'dark' });
        expect(tab.entries()).toEqual({ ...keySession, wrappedPrivateKey: JSON.stringify(replaced), ...customNode });
    });

    it('follows the node\'s address in the store the session is in', () => {
        const local = fakeStorage();
        const tab = fakeStorage(nodeSession);

        updateSessionAddress('0xabc', local.storage, tab.storage);

        expect(tab.entries()).toMatchObject({ loginAddress: '0xabc' });
        expect(local.entries()).toEqual({});
    });
});

describe('endSession', () => {
    it('removes the session, its key, an older version\'s password, its nodes and a reload\'s handoff, from both stores when you log out', () => {
        const local = fakeStorage({ ...keySession, ...exportedKeySession, ...customNode, theme: 'dark' });
        const tab = fakeStorage({ loginPrefill: '{"stayLoggedIn":true}', loginNotice: 'note', unlockHandoff: '{}' });

        endSession({ manual: true }, local.storage, tab.storage);

        expect(local.entries()).toEqual({ theme: 'dark' });
        expect(tab.entries()).toEqual({ loginNotice: 'note' });
        expect(readBrowsingNode(local.storage, tab.storage)).toEqual({ nodeUrl: defaultNodeUrl, nodeKey: defaultNodeApiKey });
    });

    it('keeps your node, and whether you stayed logged in, to fill in for this tab only when the app logged you out', () => {
        const node = { local: fakeStorage(nodeSession), tab: fakeStorage() };
        const key = { local: fakeStorage(), tab: fakeStorage(keySession) };

        endSession({ manual: false }, node.local.storage, node.tab.storage);
        endSession({ manual: false }, key.local.storage, key.tab.storage);

        expect(node.local.entries()).toEqual({});
        expect(readSession(node.local.storage, node.tab.storage)).toEqual({ loginMethod: 'none' });
        expect(readLoginPrefill(node.tab.storage)).toEqual({ nodeUrl: 'http://localhost:9009', nodeKey: 'secret', stayLoggedIn: true });
        expect(readLoginPrefill(key.tab.storage)).toEqual({ nodeUrl: '', nodeKey: '', stayLoggedIn: false });
        expect(key.tab.entries()).not.toHaveProperty('wrappedPrivateKey');
    });

    it('ticks "Stay logged in" when nothing was kept to fill in, or it can\'t be read', () => {
        const blank = { nodeUrl: '', nodeKey: '', stayLoggedIn: true };

        expect(readLoginPrefill(fakeStorage().storage)).toEqual(blank);
        expect(readLoginPrefill(fakeStorage({ loginPrefill: '{}' }).storage)).toEqual(blank);
        expect(readLoginPrefill(fakeStorage({ loginPrefill: 'null' }).storage)).toEqual(blank);
        expect(readLoginPrefill(fakeStorage({ loginPrefill: 'not JSON' }).storage)).toEqual(blank);
    });

    it('leaves another account\'s session in the other store', () => {
        const other = { ...nodeSession, loginAddress: '0x0000000000000000000000000000000000000001' };
        const local = fakeStorage(other);
        const tab = fakeStorage(keySession);

        endSession({ manual: true }, local.storage, tab.storage);

        expect(tab.entries()).toEqual({});
        expect(local.entries()).toEqual(other);
    });

    it('shows the login notice once', () => {
        const tab = fakeStorage();

        setLoginNotice('Logged out: node gone', tab.storage);

        expect(takeLoginNotice(tab.storage)).toBe('Logged out: node gone');
        expect(takeLoginNotice(tab.storage)).toBe('');
    });
});

describe('the node you browse with', () => {
    it('is the one you logged in with your key through, and the default otherwise', () => {
        expect(readBrowsingNode(fakeStorage().storage, fakeStorage().storage)).toEqual({ nodeUrl: defaultNodeUrl, nodeKey: defaultNodeApiKey });
        expect(readBrowsingNode(fakeStorage({ ...keySession, ...customNode }).storage, fakeStorage().storage)).toEqual(customNode);
        expect(readBrowsingNode(fakeStorage().storage, fakeStorage({ ...keySession, ...customNode }).storage)).toEqual(customNode);
        expect(readBrowsingNode(fakeStorage(customNode).storage, fakeStorage().storage)).toEqual({ nodeUrl: defaultNodeUrl, nodeKey: defaultNodeApiKey });
    });
});

describe('logging in with your address', () => {
    const defaultNode = { nodeUrl: defaultNodeUrl, nodeKey: defaultNodeApiKey };
    const addressSession = { loginMethod: 'address', loginAddress: address };

    it('takes an address, but not the zero address or anything else', () => {
        expect(isLoginAddress(address)).toBe(true);
        expect(isLoginAddress(address.toLowerCase())).toBe(true);
        expect(isLoginAddress('0x0000000000000000000000000000000000000000')).toBe(false);
        expect(isLoginAddress(address.slice(0, -1))).toBe(false);
        expect(isLoginAddress(address.slice(2))).toBe(false);
    });

    it('keeps the address as typed, and stores neither the default node nor the default Web App', () => {
        const local = fakeStorage();
        const tab = fakeStorage();

        persistAddressSession({ address, node: defaultNode, webAppUrl: defaultWebAppUrl, stayLoggedIn: false }, local.storage, tab.storage);

        expect(local.entries()).toEqual({});
        expect(tab.entries()).toEqual(addressSession);
        expect(readSession(local.storage, tab.storage)).toEqual({ loginMethod: 'address', address, webAppUrl: defaultWebAppUrl });
        expect(readBrowsingNode(local.storage, tab.storage)).toEqual(defaultNode);
    });

    it('stores the node and Web App you chose, browses with that node, and removes both when you log out', () => {
        const local = fakeStorage({ theme: 'dark' });
        const tab = fakeStorage();

        persistAddressSession({ address, node: customNode, webAppUrl: 'https://web.example.com', stayLoggedIn: true }, local.storage, tab.storage);

        expect(local.entries()).toEqual({ ...addressSession, ...customNode, loginWebAppUrl: 'https://web.example.com', theme: 'dark' });
        expect(readSession(local.storage, tab.storage)).toEqual({ loginMethod: 'address', address, webAppUrl: 'https://web.example.com' });
        expect(readBrowsingNode(local.storage, tab.storage)).toEqual(customNode);

        // Kept at startup: the legacy webAppUrl key is another one.
        removeStaleSessionData(local.storage, tab.storage);
        expect(readSession(local.storage, tab.storage)).toMatchObject({ webAppUrl: 'https://web.example.com' });

        endSession({ manual: true }, local.storage, tab.storage);

        expect(local.entries()).toEqual({ theme: 'dark' });
        expect(readBrowsingNode(local.storage, tab.storage)).toEqual(defaultNode);
    });

    it('is logged out with an address that isn\'t one', () => {
        expect(readSession(fakeStorage({ loginMethod: 'address', loginAddress: '0x123' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
        expect(readSession(fakeStorage({ loginMethod: 'address' }).storage, fakeStorage().storage)).toEqual({ loginMethod: 'none' });
    });
});

describe('normalizeUrl', () => {
    it('keeps an http(s) URL\'s origin and path, without trailing slashes', () => {
        expect(normalizeUrl(' http://localhost:9009/ ')).toBe('http://localhost:9009');
        expect(normalizeUrl('https://node.example.com/rpc/?x=1#y')).toBe('https://node.example.com/rpc');
        expect(normalizeUrl('ftp://node.example.com')).toBeNull();
        expect(normalizeUrl('localhost:9009')).toBeNull();
    });
});

describe('logging in', () => {
    const privateKey = `0x${'22'.repeat(32)}`;
    const keyAddress = privateKeyToAddress(privateKey).toLowerCase();

    // As the Idena apps export a key.
    const exportKey = async (password: string) => toHexString(await encryptAESGCM(new Uint8Array(Buffer.from(privateKey.slice(2), 'hex')), new Uint8Array(createHash('sha3-256').update(password).digest())), false);

    beforeEach(() => {
        vi.stubGlobal('window', globalThis);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('unlocks an exported key with its password, to its address', async () => {
        const encryptedPrivateKey = await exportKey('pw');

        expect(encryptedPrivateKey).toHaveLength(120);
        expect(await checkKeyCredentials({ encryptedPrivateKey, password: 'pw' })).toEqual({ address: keyAddress, privateKey });
        expect(await checkKeyCredentials({ encryptedPrivateKey, password: 'wrong' })).toEqual({ error: 'Wrong key or password.' });
        expect(await checkKeyCredentials({ encryptedPrivateKey: 'abc', password: 'pw' })).toEqual({ error: 'The encrypted private key must be 120 characters.' });
    });

    const fakeNode = (answers: Record<string, (params: unknown[]) => Promise<unknown> | unknown>) => (async (method: string, params: unknown[]) => (answers[method] ?? (() => ({})))(params)) as unknown as RpcClient;

    it('logs in with a node that has full access and proves it owns its address', async () => {
        const node = fakeNode({
            bcn_syncing: () => ({ result: { syncing: false } }),
            dna_getCoinbaseAddr: () => ({ result: keyAddress }),
            dna_exportKey: async (params) => ({ result: await exportKey(params[0] as string) }),
        });

        const checked = await checkFullAccessNode(node);

        expect(checked).toMatchObject({ address: keyAddress });
        expect(await checkKeyCredentials((checked as { key: { encryptedPrivateKey: string, password: string } }).key)).toMatchObject({ address: keyAddress });
    });

    it('takes a restricted node for logging in with a private key, and refuses one that has full access or doesn\'t answer', async () => {
        const syncing = { bcn_syncing: () => ({ result: { syncing: false } }) };

        expect(await checkRestrictedNode(fakeNode({ ...syncing, dna_getCoinbaseAddr: () => ({ error: { message: 'method not available' } }) }))).toEqual({});
        expect(await checkRestrictedNode(fakeNode({ ...syncing, dna_getCoinbaseAddr: () => ({ result: keyAddress }) }))).toEqual({ error: expect.stringContaining('full access') });
        expect(await checkRestrictedNode(fakeNode({}))).toEqual({ error: expect.stringContaining('didn\'t answer') });
        expect(await checkRestrictedNode(fakeNode({ bcn_syncing: () => ({ result: { syncing: true } }) }))).toEqual({ error: expect.stringContaining('syncing') });
    });

    it('refuses a node that doesn\'t answer, is syncing, is restricted, or exports another address\'s key', async () => {
        const syncing = { bcn_syncing: () => ({ result: { syncing: false } }) };

        expect(await checkFullAccessNode(fakeNode({}))).toMatchObject({ unavailable: true });
        expect(await checkFullAccessNode(fakeNode({ bcn_syncing: () => ({ result: { syncing: true } }) }))).toMatchObject({ unavailable: true });
        expect(await checkFullAccessNode(fakeNode({ ...syncing, dna_getCoinbaseAddr: () => ({ error: { message: 'method not available' } }) }))).toMatchObject({ error: expect.stringContaining('restricted') });
        expect(await checkFullAccessNode(fakeNode({
            ...syncing,
            dna_getCoinbaseAddr: () => ({ result: address }),
            dna_exportKey: async (params) => ({ result: await exportKey(params[0] as string) }),
        }))).toMatchObject({ error: expect.stringContaining('prove') });
    });
});

describe('announceLogout / onLogoutElsewhere', () => {
    const delivered = () => new Promise((resolve) => setTimeout(resolve, 50));

    it('tells other tabs, but not the tab that logged out, which is still wiping the account\'s data', async () => {
        const received: string[] = [];
        const stop = onLogoutElsewhere((loggedOut) => received.push(loggedOut));

        announceLogout(address);
        await delivered();
        expect(received).toEqual([]);

        const otherTab = new BroadcastChannel('idena-social-logout');
        otherTab.postMessage({ address: address.toLowerCase(), tabId: 'another-tab' });
        otherTab.close();
        await delivered();
        expect(received).toEqual([address.toLowerCase()]);

        stop();
    });
});
