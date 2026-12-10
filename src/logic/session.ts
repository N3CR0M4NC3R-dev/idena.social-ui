import { zeroAddress } from '../App.exports';
import type { RpcClient } from './asyncUtils';
import { forgetUnlockedKey, parseWrappedKey, serializeWrappedKey, unlockExportedKey, type ExportedKey, type WrappedKey } from './keyVault';
import { extractPubkeyAddressFromPrivateKey, isValidAddress } from './utils';

// Who you're logged in as, and how your transactions are signed:
// - 'key': with your private key, saved encrypted with your password (logic/keyVault.ts), which you enter to unlock it.
//   This browser signs, and sends through a restricted node.
// - 'rpc': with your own node, which signs with its key (its coinbase address). The node needs full access.
// - 'address': with your address only. Each transaction opens unsigned in the Idena Web App, where you sign and send it.
//   Nothing proves you own the address, and there's no key to encrypt or decrypt messages with.
// - 'none': logged out, browsing only.
export type LoginMethod = 'none' | 'key' | 'rpc' | 'address';

// What the node in use allows: 'full' signs transactions itself (dna_getCoinbaseAddr answers), 'restricted' doesn't.
export type NodeAccess = 'checking' | 'restricted' | 'full' | 'unavailable';

export type Session =
    | { loginMethod: 'none' }
    | { loginMethod: 'key', address: string, wrapped: WrappedKey }
    | { loginMethod: 'rpc', address: string, nodeUrl: string, nodeKey: string }
    | { loginMethod: 'address', address: string, webAppUrl: string };

export const defaultNodeUrl = 'https://restricted.idena.io';
export const defaultNodeApiKey = 'idena-restricted-node-key';
export const defaultWebAppUrl = 'https://app.idena.io';

// Where the session is kept: in localStorage when you chose to stay logged in, otherwise in sessionStorage (this tab
// only, so the app's own reloads keep you logged in). The same keys in either.
const LOGIN_METHOD = 'loginMethod';
const LOGIN_ADDRESS = 'loginAddress';
const WRAPPED_KEY = 'wrappedPrivateKey';
// What older versions saved instead: the exported key and its password, side by side. Removed at startup.
const ENCRYPTED_KEY = 'encryptedPrivateKey';
const PASSWORD = 'password';
const LOGIN_NODE_URL = 'loginNodeUrl';
const LOGIN_NODE_KEY = 'loginNodeKey';
// The node the app browses with, logged in with a private key (which sends through it) or with your address. Logged
// out, it's the default.
const NODE_URL = 'nodeUrl';
const NODE_KEY = 'nodeKey';
// The Idena Web App that signs, logged in with your address. Not 'webAppUrl': that's a legacy key, removed at startup.
const WEB_APP_URL = 'loginWebAppUrl';
const SESSION_KEYS = [LOGIN_METHOD, LOGIN_ADDRESS, WRAPPED_KEY, ENCRYPTED_KEY, PASSWORD, LOGIN_NODE_URL, LOGIN_NODE_KEY, NODE_URL, NODE_KEY, WEB_APP_URL];

// sessionStorage only.
const LOGIN_NOTICE = 'loginNotice';
const LOGIN_PREFILL = 'loginPrefill';

// What only the version before logging in existed saved ("Make posts with" and the Idena web app).
const LEGACY_KEYS = ['makePostsWith', 'webAppUrl', 'postersAddress', 'moderatorWitnesses', 'moderatorVerification', 'saveEncryptedKey', 'savePassword'];

const LOGOUT_CHANNEL = 'idena-social-logout';
// A BroadcastChannel also delivers to this tab's own listener. This id lets that listener ignore its own announcement,
// which would otherwise reload the tab before the logout's wipe of the account's data has finished.
const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// The store holding this tab's session: its own sessionStorage when it has one, otherwise localStorage.
const getSessionStore = (local: Storage, tab: Storage) => tab.getItem(LOGIN_METHOD) ? tab : local;

const clearSession = (storage: Storage) => SESSION_KEYS.forEach((key) => storage.removeItem(key));

// Removes what the version before logging in existed saved, and a key, password or node in localStorage without a
// session to belong to. Saved logins from that version aren't carried over: everyone logs in again. So are private-key
// sessions from before the key was saved encrypted with your password, which saved the password beside it.
export const removeStaleSessionData = (local: Storage = localStorage, tab: Storage = sessionStorage) => {
    LEGACY_KEYS.forEach((key) => local.removeItem(key));

    [local, tab].forEach((storage) => {
        if (storage.getItem(PASSWORD) === null && storage.getItem(ENCRYPTED_KEY) === null) {
            return;
        }

        if (storage.getItem(LOGIN_METHOD) === 'key') {
            setLoginNotice('An update logged you out: your key is now saved encrypted with your password, never with the password itself. Please log in again.', tab);
        }

        clearSession(storage);
    });

    if (!local.getItem(LOGIN_METHOD)) {
        clearSession(local);
    }
};

export const readBrowsingNode = (local: Storage = localStorage, tab: Storage = sessionStorage) => {
    const store = getSessionStore(local, tab);
    const loginMethod = store.getItem(LOGIN_METHOD);
    const choseNode = loginMethod === 'key' || loginMethod === 'address';

    return {
        nodeUrl: (choseNode && store.getItem(NODE_URL)) || defaultNodeUrl,
        nodeKey: (choseNode && store.getItem(NODE_KEY)) || defaultNodeApiKey,
    };
};

// An address you can log in with: 0x and 40 hex digits, and not the zero address.
export const isLoginAddress = (address: string) => isValidAddress(address) && address.toLowerCase() !== zeroAddress;

export const readSession = (local: Storage = localStorage, tab: Storage = sessionStorage): Session => {
    const store = getSessionStore(local, tab);
    const loginMethod = store.getItem(LOGIN_METHOD);
    const address = store.getItem(LOGIN_ADDRESS) ?? '';

    if (loginMethod === 'rpc') {
        const nodeUrl = store.getItem(LOGIN_NODE_URL);

        if (nodeUrl) {
            return { loginMethod, address, nodeUrl, nodeKey: store.getItem(LOGIN_NODE_KEY) ?? '' };
        }
    }

    if (loginMethod === 'key' && address) {
        const wrapped = parseWrappedKey(store.getItem(WRAPPED_KEY));

        if (wrapped) {
            return { loginMethod, address, wrapped };
        }
    }

    if (loginMethod === 'address' && isLoginAddress(address)) {
        return { loginMethod, address, webAppUrl: store.getItem(WEB_APP_URL) || defaultWebAppUrl };
    }

    return { loginMethod: 'none' };
};

export type LoginPrefill = { nodeUrl: string, nodeKey: string, stayLoggedIn: boolean };

// What the login page fills in for you: after the app logged you out, how you were logged in with your node.
export const readLoginPrefill = (tab: Storage = sessionStorage): LoginPrefill => {
    const prefill = { nodeUrl: '', nodeKey: '', stayLoggedIn: false };

    try {
        const stored = JSON.parse(tab.getItem(LOGIN_PREFILL) ?? '{}') as Partial<LoginPrefill> | null;
        return {
            nodeUrl: typeof stored?.nodeUrl === 'string' ? stored.nodeUrl : prefill.nodeUrl,
            nodeKey: typeof stored?.nodeKey === 'string' ? stored.nodeKey : prefill.nodeKey,
            stayLoggedIn: stored?.stayLoggedIn === true,
        };
    } catch {
        return prefill;
    }
};

// Clears any session left in either store, and returns the one the new session goes in.
const startSession = (stayLoggedIn: boolean, local: Storage, tab: Storage) => {
    clearSession(local);
    clearSession(tab);
    tab.removeItem(LOGIN_PREFILL);
    return stayLoggedIn ? local : tab;
};

type BrowsingNode = { nodeUrl: string, nodeKey: string };

// The default node isn't stored, so a change of default reaches everyone who didn't choose another.
const storeBrowsingNode = (store: Storage, node: BrowsingNode) => {
    if (node.nodeUrl !== defaultNodeUrl || node.nodeKey !== defaultNodeApiKey) {
        store.setItem(NODE_URL, node.nodeUrl);
        store.setItem(NODE_KEY, node.nodeKey);
    }
};

// Your key is saved encrypted with your password, never with the password.
export const persistKeySession = (
    { address, wrappedKey, node, stayLoggedIn }: { address: string, wrappedKey: WrappedKey, node: BrowsingNode, stayLoggedIn: boolean },
    local: Storage = localStorage,
    tab: Storage = sessionStorage,
) => {
    const store = startSession(stayLoggedIn, local, tab);

    store.setItem(LOGIN_METHOD, 'key');
    store.setItem(LOGIN_ADDRESS, address);
    store.setItem(WRAPPED_KEY, serializeWrappedKey(wrappedKey));
    storeBrowsingNode(store, node);
};

// Replaces the session's saved key, encrypted again.
export const saveWrappedKey = (wrappedKey: WrappedKey, local: Storage = localStorage, tab: Storage = sessionStorage) => {
    getSessionStore(local, tab).setItem(WRAPPED_KEY, serializeWrappedKey(wrappedKey));
};

// The address is kept as typed. Like the default node, the default Web App isn't stored.
export const persistAddressSession = (
    { address, node, webAppUrl, stayLoggedIn }: { address: string, node: BrowsingNode, webAppUrl: string, stayLoggedIn: boolean },
    local: Storage = localStorage,
    tab: Storage = sessionStorage,
) => {
    const store = startSession(stayLoggedIn, local, tab);

    store.setItem(LOGIN_METHOD, 'address');
    store.setItem(LOGIN_ADDRESS, address);
    storeBrowsingNode(store, node);

    if (webAppUrl !== defaultWebAppUrl) {
        store.setItem(WEB_APP_URL, webAppUrl);
    }
};

export const persistNodeSession = (
    { address, nodeUrl, nodeKey, stayLoggedIn }: { address: string, nodeUrl: string, nodeKey: string, stayLoggedIn: boolean },
    local: Storage = localStorage,
    tab: Storage = sessionStorage,
) => {
    const store = startSession(stayLoggedIn, local, tab);

    store.setItem(LOGIN_METHOD, 'rpc');
    store.setItem(LOGIN_ADDRESS, address);
    store.setItem(LOGIN_NODE_URL, nodeUrl);
    store.setItem(LOGIN_NODE_KEY, nodeKey);
};

// The node's address can change (another key imported into it): the session follows it.
export const updateSessionAddress = (address: string, local: Storage = localStorage, tab: Storage = sessionStorage) => {
    getSessionStore(local, tab).setItem(LOGIN_ADDRESS, address);
};

// Logs out: the session is removed, with its key, nodes and Web App, and this tab forgets its unlocked key. When the app logged you out (manual false),
// your node's URL and API key, and whether you stayed logged in, are kept for this tab only, to fill in the login page.
// A session of another account kept in the other store stays: other tabs may be using it.
export const endSession = ({ manual }: { manual: boolean }, local: Storage = localStorage, tab: Storage = sessionStorage) => {
    const store = getSessionStore(local, tab);
    const loginMethod = store.getItem(LOGIN_METHOD);
    const address = store.getItem(LOGIN_ADDRESS)?.toLowerCase();

    const prefill: LoginPrefill | undefined = manual || !loginMethod ? undefined : {
        nodeUrl: loginMethod === 'rpc' ? store.getItem(LOGIN_NODE_URL) ?? '' : '',
        nodeKey: loginMethod === 'rpc' ? store.getItem(LOGIN_NODE_KEY) ?? '' : '',
        stayLoggedIn: store === local,
    };

    [local, tab].forEach((storage) => {
        if (storage === store || !storage.getItem(LOGIN_METHOD) || storage.getItem(LOGIN_ADDRESS)?.toLowerCase() === address) {
            clearSession(storage);
        }
    });

    tab.removeItem(LOGIN_PREFILL);
    forgetUnlockedKey(tab);

    if (prefill) {
        tab.setItem(LOGIN_PREFILL, JSON.stringify(prefill));
    }
};

// Tells this site's other tabs that an account logged out: those logged in with it hold its key, and log out too.
export const announceLogout = (address: string) => {
    if (typeof BroadcastChannel === 'undefined') {
        return;
    }

    const channel = new BroadcastChannel(LOGOUT_CHANNEL);
    channel.postMessage({ address: address.toLowerCase(), tabId: TAB_ID });
    channel.close();
};

// Calls back with the address another tab logged out, never this tab's own announcement. Returns the function that
// stops listening.
export const onLogoutElsewhere = (callback: (address: string) => void) => {
    if (typeof BroadcastChannel === 'undefined') {
        return () => undefined;
    }

    const channel = new BroadcastChannel(LOGOUT_CHANNEL);
    channel.onmessage = (event: MessageEvent<{ address?: unknown, tabId?: unknown }>) => {
        if (typeof event.data?.address === 'string' && event.data.tabId !== TAB_ID) {
            callback(event.data.address);
        }
    };

    return () => channel.close();
};

// Why you were logged out, shown once on the login page.
export const setLoginNotice = (notice: string, tab: Storage = sessionStorage) => tab.setItem(LOGIN_NOTICE, notice);

export const takeLoginNotice = (tab: Storage = sessionStorage) => {
    const notice = tab.getItem(LOGIN_NOTICE) ?? '';
    tab.removeItem(LOGIN_NOTICE);
    return notice;
};

// An http(s) URL without its query, hash or trailing slashes; null when it isn't one.
export const normalizeUrl = (value: string) => {
    try {
        const url = new URL(value.trim());
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return null;
        }
        return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    } catch {
        return null;
    }
};

// The plain private key an exported key holds, and the address it belongs to, if the password unlocks it.
export const checkKeyCredentials = async (key: ExportedKey): Promise<{ address: string, privateKey: string } | { error: string }> => {
    if (key.encryptedPrivateKey.length !== 120) {
        return { error: 'The encrypted private key must be 120 characters.' };
    }

    if (!key.password.length) {
        return { error: 'Enter your password.' };
    }

    try {
        const privateKey = await unlockExportedKey(key);
        return { address: extractPubkeyAddressFromPrivateKey(privateKey).address.toLowerCase(), privateKey };
    } catch {
        return { error: 'Wrong key or password.' };
    }
};

// Whether a node answers and has finished syncing.
export const checkNodeAnswers = async (rpcClient: RpcClient): Promise<{ error?: string }> => {
    const { result: syncing } = await rpcClient('bcn_syncing', []);

    if (!syncing) {
        return { error: 'The node didn\'t answer. Check its URL and API key. It must also allow requests from this site (CORS), and be on https unless it runs on this computer.' };
    }

    if (syncing.syncing) {
        return { error: 'The node is still syncing. Try again once it has finished.' };
    }

    return {};
};

// Checks a node can carry a login with a private key or an address: it answers, isn't syncing, and is restricted (it
// has no coinbase address of its own to sign with). A node with full access is for logging in with it.
export const checkRestrictedNode = async (rpcClient: RpcClient): Promise<{ error?: string }> => {
    const answers = await checkNodeAnswers(rpcClient);

    if (answers.error) {
        return answers;
    }

    const { result: coinbase } = await rpcClient('dna_getCoinbaseAddr', [], true);

    if (coinbase) {
        return { error: `This node has full access, and logging in with a private key or address needs a restricted node, such as ${defaultNodeUrl}. To use this node, log in with it on the "Own node" tab.` };
    }

    return {};
};

// Checks a node gives full access and owns the address it signs with: it answers, isn't syncing, has a coinbase
// address, and the key it exports (encrypted with a one-off password) unlocks to that address. The exported key is
// what messages are encrypted and decrypted with.
export const checkFullAccessNode = async (rpcClient: RpcClient): Promise<{ address: string, key: ExportedKey } | { error: string, unavailable?: boolean }> => {
    const answers = await checkNodeAnswers(rpcClient);

    if (answers.error) {
        return { error: answers.error, unavailable: true };
    }

    const { result: coinbase } = await rpcClient('dna_getCoinbaseAddr', [], true);

    if (typeof coinbase !== 'string' || !coinbase) {
        return { error: 'This node is restricted: it can\'t sign transactions. Use a node you run, with its API key, or log in with your private key.' };
    }

    const password = crypto.randomUUID();
    const { result: encryptedPrivateKey } = await rpcClient('dna_exportKey', [password]);
    const checked = typeof encryptedPrivateKey === 'string' ? await checkKeyCredentials({ encryptedPrivateKey, password }) : undefined;

    if (!checked || 'error' in checked || checked.address !== coinbase.toLowerCase()) {
        return { error: 'The node couldn\'t prove it owns its address (dna_exportKey).' };
    }

    return { address: coinbase, key: { encryptedPrivateKey, password } };
};
