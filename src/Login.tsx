import { useState } from 'react';
import { useLocation } from 'react-router';
import { useAppContext } from './AppContext';
import PageHeaderComponent from './components/PageHeaderComponent';
import AccountComponent from './components/AccountComponent';
import { getRpcClient } from './logic/asyncUtils';
import { clearBlocksCapturedRange } from './logic/blocksCapturedStore';
import { setUnlockedKey, wrapPrivateKey } from './logic/keyVault';
import { checkFullAccessNode, checkKeyCredentials, checkRestrictedNode, defaultNodeApiKey, defaultNodeUrl, defaultWebAppUrl, isLoginAddress, normalizeUrl, persistAddressSession, persistKeySession, persistNodeSession, readLoginPrefill } from './logic/session';

const checkboxClassName = 'col-start-1 row-start-1 cursor-pointer appearance-none rounded border-2 border-line-strong bg-transparent checked:bg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:border-line disabled:bg-surface disabled:checked:bg-surface forced-colors:appearance-auto';

function CheckboxRow({ id, label, checked, disabled, onChange, describedBy }: { id: string, label: string, checked: boolean, disabled?: boolean, onChange: (checked: boolean) => void, describedBy?: string }) {
    return (
        <div className="flex flex-row items-center gap-3 py-1">
            <div className="group grid size-5 flex-none grid-cols-1">
                <input id={id} type="checkbox" checked={checked} disabled={disabled} aria-describedby={describedBy} className={checkboxClassName} onChange={() => onChange(!checked)} />
                <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 size-3.5 self-center justify-self-center stroke-btn-ink group-has-disabled:stroke-ink/25">
                    <path d="M3 8L6 11L11 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-0 group-has-checked:opacity-100" />
                </svg>
            </div>
            <label htmlFor={id} className="flex-1 cursor-pointer text-[15px]/5">{label}</label>
        </div>
    );
}

// A section a tab's form keeps closed until you open it: the node, and for an address login the Web App too.
function AdvancedSettings({ id, open, onToggle, children }: { id: string, open: boolean, onToggle: () => void, children: React.ReactNode }) {
    return (<>
        <button type="button" aria-expanded={open} aria-controls={id} className="flex cursor-pointer flex-row items-center gap-1 self-start text-[15px]/5 font-bold" onClick={onToggle}>
            Advanced Settings
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className={`size-5 text-ink-muted ${open ? 'rotate-180' : ''}`}>
                <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
            </svg>
        </button>
        {open && <div id={id} className="flex flex-col gap-3">{children}</div>}
    </>);
}

// Where to go once logged in: the page that sent you here, if it's one of this app's.
const getReturnPath = (state: unknown) => {
    const from = (state as { from?: unknown } | null)?.from;
    return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login') ? from : '/';
};

type LoginTab = 'key' | 'node' | 'address';

const LOGIN_TABS: { id: LoginTab, label: string }[] = [
    { id: 'address', label: 'Address' },
    { id: 'node', label: 'Own node' },
    { id: 'key', label: 'Private key' },
];

const NODE_URL_ERROR = 'Enter the node\'s URL, starting with https:// or http://.';
const WEB_APP_URL_ERROR = 'Enter the Web App\'s URL, starting with https:// or http://.';

// A client for checking a node before the app switches to it.
const getCheckingRpcClient = ({ nodeUrl, nodeKey }: { nodeUrl: string, nodeKey: string }) => getRpcClient({ idenaNodeUrl: nodeUrl, idenaNodeApiKey: nodeKey }, () => undefined);

function Login() {
    const location = useLocation();

    const {
        loginMethod,
        sessionVerified,
        loginNotice,
        logoutHandler,
        nodeAccess,
        nodeUrl,
        nodeKey,
        webAppUrl,
        postersAddress,
        postersRef,
    } = useAppContext();

    const [prefill] = useState(readLoginPrefill);
    const [tab, setTab] = useState<LoginTab>('address');

    // Ticked, the session is saved in this browser; otherwise it's kept for this tab only. One choice for both tabs.
    const [stayLoggedIn, setStayLoggedIn] = useState(prefill.stayLoggedIn);

    const [encryptedPrivateKey, setEncryptedPrivateKey] = useState('');
    const [password, setPassword] = useState('');
    const [keyError, setKeyError] = useState('');

    // The node you browse with, which also carries what you sign with your key: the default restricted node unless
    // changed. One choice for the key and address tabs.
    const [inputBrowseUrl, setInputBrowseUrl] = useState(defaultNodeUrl);
    const [inputBrowseKey, setInputBrowseKey] = useState(defaultNodeApiKey);
    const [advancedOpen, setAdvancedOpen] = useState(false);

    const [inputNodeUrl, setInputNodeUrl] = useState(prefill.nodeUrl);
    const [inputNodeKey, setInputNodeKey] = useState(prefill.nodeKey);
    const [nodeError, setNodeError] = useState('');

    const [inputAddress, setInputAddress] = useState('');
    // The Idena Web App you sign with, logged in with your address.
    const [inputWebAppUrl, setInputWebAppUrl] = useState(defaultWebAppUrl);
    const [addressAdvancedOpen, setAddressAdvancedOpen] = useState(false);
    const [addressError, setAddressError] = useState('');

    const [busy, setBusy] = useState<'' | 'key' | 'node' | 'address'>('');

    const browseUrl = normalizeUrl(inputBrowseUrl);
    const browseNode = browseUrl ? { nodeUrl: browseUrl, nodeKey: inputBrowseKey.trim() } : undefined;
    const browseNodeChanged = (browseUrl ?? inputBrowseUrl.trim()) !== (normalizeUrl(nodeUrl) ?? nodeUrl) || inputBrowseKey.trim() !== nodeKey;
    const browseNodeIsDefault = browseUrl === defaultNodeUrl && inputBrowseKey.trim() === defaultNodeApiKey;

    // The app starts again logged in, on the page that sent you here.
    const finishLogin = () => clearBlocksCapturedRange().then(() => window.location.replace(getReturnPath(location.state)));

    const submitKey = async () => {
        if (!browseNode) {
            setKeyError(NODE_URL_ERROR);
            setAdvancedOpen(true);
            return;
        }

        setBusy('key');
        setKeyError('');

        // As the Idena apps export it: 120 hex characters, without 0x.
        const key = { encryptedPrivateKey: encryptedPrivateKey.trim().replace(/^0x/i, ''), password };
        const checked = await checkKeyCredentials(key);

        if ('error' in checked) {
            setKeyError(checked.error);
            setBusy('');
            return;
        }

        // The node carries what this browser signs: it must answer, and be restricted.
        const nodeChecked = await checkRestrictedNode(getCheckingRpcClient(browseNode));

        if (nodeChecked.error) {
            setKeyError(nodeChecked.error);
            setAdvancedOpen(true);
            setBusy('');
            return;
        }

        // Saved encrypted with your password, and unlocked in this tab, which hands it to the app once it reloads.
        const { wrapped, wrappingKey } = await wrapPrivateKey(checked.privateKey, password);
        persistKeySession({ address: checked.address, wrappedKey: wrapped, node: browseNode, stayLoggedIn });
        setUnlockedKey(checked.address, wrapped, wrappingKey);
        finishLogin();
    };

    const fillDefaultBrowseNode = () => {
        setInputBrowseUrl(defaultNodeUrl);
        setInputBrowseKey(defaultNodeApiKey);
    };

    const submitAddress = async () => {
        const address = inputAddress.trim();

        if (!isLoginAddress(address)) {
            setAddressError('Enter your address: 0x and 40 hex characters.');
            return;
        }

        const signWith = normalizeUrl(inputWebAppUrl);

        if (!browseNode || !signWith) {
            setAddressError(browseNode ? WEB_APP_URL_ERROR : NODE_URL_ERROR);
            setAddressAdvancedOpen(true);
            return;
        }

        setBusy('address');
        setAddressError('');

        // The app reads through the node, and builds what you sign in the Web App with it: it must answer, and, as for
        // a private key, be restricted.
        const nodeChecked = await checkRestrictedNode(getCheckingRpcClient(browseNode));

        if (nodeChecked.error) {
            setAddressError(nodeChecked.error);
            setAddressAdvancedOpen(true);
            setBusy('');
            return;
        }

        persistAddressSession({ address, node: browseNode, webAppUrl: signWith, stayLoggedIn });
        finishLogin();
    };

    const submitNode = async () => {
        const url = normalizeUrl(inputNodeUrl);

        if (!url) {
            setNodeError(NODE_URL_ERROR);
            return;
        }

        setBusy('node');
        setNodeError('');

        const loginNodeKey = inputNodeKey.trim();
        const checked = await checkFullAccessNode(getCheckingRpcClient({ nodeUrl: url, nodeKey: loginNodeKey }));

        if ('error' in checked) {
            setNodeError(checked.error);
            setBusy('');
            return;
        }

        persistNodeSession({ address: checked.address, nodeUrl: url, nodeKey: loginNodeKey, stayLoggedIn });
        finishLogin();
    };

    // The node in use, while it's still the one typed in, if it can't carry a key login: said before you try.
    const browseNodeHint = browseNodeChanged ? ''
        : nodeAccess === 'full' ? `This node has full access, so it can't carry a private key or address login. Enter a restricted node, such as ${defaultNodeUrl}, or log in with this one on the "Own node" tab.`
            : nodeAccess === 'unavailable' ? `This node isn't answering. Enter another, such as ${defaultNodeUrl}.`
                : '';

    // The node you browse with, on the key and address tabs (one of them shows at a time).
    const browseNodeFields = (<>
        <div className="flex flex-row items-baseline justify-between gap-3">
            <span className="text-[15px]/5 font-bold">Node</span>
            {!browseNodeIsDefault && <button type="button" className="cursor-pointer text-[13px] text-link hover:underline disabled:cursor-default disabled:no-underline" disabled={!!busy} onClick={fillDefaultBrowseNode}>Use the default node</button>}
        </div>
        <p className="-mt-2 text-[13px] text-ink-muted">{`A restricted node, such as ${defaultNodeUrl}.`}</p>
        <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">RPC URL</span>
            <input className="form-field text-[15px]" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputBrowseUrl} onChange={(e) => setInputBrowseUrl(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
            <span className="text-[13px] text-ink-muted">API key</span>
            <input className="form-field text-[15px]" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputBrowseKey} onChange={(e) => setInputBrowseKey(e.target.value)} />
        </label>
    </>);

    const webAppIsDefault = normalizeUrl(inputWebAppUrl) === defaultWebAppUrl;

    if (loginMethod !== 'none') {
        return (<>
            <PageHeaderComponent title="Log in" />
            <section className="flex flex-col gap-3 border-b border-line px-4 py-4">
                {sessionVerified
                    ? <AccountComponent address={postersAddress} poster={postersRef.current[postersAddress.toLowerCase()]} loginMethod={loginMethod} onLogout={logoutHandler} variant="card" />
                    : <p className="text-[15px] text-ink-muted">Checking your login…</p>}
                {loginMethod === 'key' && <p className="text-[13px] text-ink-muted">{`Your transactions go through ${nodeUrl}, which the app also browses with. To use another node, log out and log in again with it.`}</p>}
                {loginMethod === 'address' && <p className="text-[13px] text-ink-muted">{`The app browses with ${nodeUrl}, and your transactions open in ${webAppUrl}, where you sign them. To use others, log out and log in again with them.`}</p>}
            </section>
        </>);
    }

    return (<>
        <PageHeaderComponent title="Log in" />
        {loginNotice && <p className="border-b border-line px-4 py-3 text-[15px]/5 text-danger">{loginNotice}</p>}
        <div className="no-scrollbar flex flex-row overflow-x-auto border-b border-line px-2 sm:px-0" role="tablist">
            {LOGIN_TABS.map(({ id, label }) => (
                <button key={id} id={`login-tab-${id}`} type="button" role="tab" aria-selected={id === tab} aria-controls="login-tabpanel" className="flex h-[53px] min-w-fit flex-1 cursor-pointer justify-center px-2 hover:bg-ink/10 sm:px-4" onClick={() => setTab(id)}>
                    <span className={`relative flex items-center text-[15px] ${id === tab ? 'font-bold text-ink' : 'font-medium text-ink-muted'}`}>
                        {label}
                        {id === tab && <span className="absolute bottom-0 left-1/2 h-1 w-full min-w-14 -translate-x-1/2 rounded-full bg-accent" />}
                    </span>
                </button>
            ))}
        </div>
        {tab === 'key' ? <section id="login-tabpanel" role="tabpanel" aria-labelledby="login-tab-key" className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <p className="text-[15px]/5">No account? Get one at <a className="text-link hover:underline" href="https://app.idena.io" target="_blank" rel="noopener noreferrer">app.idena.io</a></p>
            <p className="text-[13px] text-ink-muted">Your private key, exported with a password from the Idena app. This browser signs your transactions and sends them through the node set under Advanced Settings, which the app also browses with. Media in posts are limited to 5 KB.</p>
            <form className="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                submitKey();
            }}>
                <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-ink-muted">Encrypted private key</span>
                    <input className="form-field text-[15px]" autoComplete="off" spellCheck={false} disabled={!!busy} value={encryptedPrivateKey} onChange={(e) => setEncryptedPrivateKey(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-ink-muted">Password</span>
                    <input type="password" className="form-field text-[15px]" autoComplete="current-password" disabled={!!busy} value={password} onChange={(e) => setPassword(e.target.value)} />
                </label>
                <div className="flex flex-col gap-1">
                    <CheckboxRow id="stayLoggedInKey" label="Stay logged in" checked={stayLoggedIn} disabled={!!busy} onChange={setStayLoggedIn} describedBy="stayLoggedInKeyNote" />
                    <p id="stayLoggedInKeyNote" className="pl-8 text-[13px] text-ink-muted">Saves your key in this browser until you log out, encrypted with your password, which you enter when you come back. Only do this on your own device, with an account holding small amounts of iDNA. Otherwise, you're logged out when you close this tab.</p>
                </div>
                <div className="flex flex-col gap-3">
                    <AdvancedSettings id="login-advanced" open={advancedOpen} onToggle={() => setAdvancedOpen(!advancedOpen)}>
                        {browseNodeFields}
                    </AdvancedSettings>
                    {browseNodeHint && <p className="text-[13px] text-danger">{browseNodeHint}</p>}
                </div>
                {keyError && <p className="text-[13px] text-danger">{keyError}</p>}
                <div className="mt-3 flex flex-row flex-wrap items-center gap-3">
                    <button type="submit" className="btn-primary h-9 px-4 text-[15px]" disabled={!!busy}>{busy === 'key' ? 'Logging in…' : 'Log in'}</button>
                </div>
            </form>
        </section> : tab === 'node' ? <section id="login-tabpanel" role="tabpanel" aria-labelledby="login-tab-node" className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <p className="text-[15px]/5">No node? Download at <a className="text-link hover:underline" href="https://idena.io/download" target="_blank" rel="noopener noreferrer">idena.io/download</a></p>
            <p className="text-[13px] text-ink-muted">{`A node you run, with its API key. It signs your transactions with its own address, and stores media of up to 900 KB on IPFS. When you log out, the app goes back to browsing with ${defaultNodeUrl}.`}</p>
            <form className="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                submitNode();
            }}>
                <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-ink-muted">RPC URL</span>
                    <input className="form-field text-[15px]" placeholder="http://localhost:9009" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputNodeUrl} onChange={(e) => setInputNodeUrl(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-ink-muted">API key</span>
                    <input className="form-field text-[15px]" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputNodeKey} onChange={(e) => setInputNodeKey(e.target.value)} />
                </label>
                <div className="flex flex-col gap-1">
                    <CheckboxRow id="stayLoggedInNode" label="Stay logged in" checked={stayLoggedIn} disabled={!!busy} onChange={setStayLoggedIn} describedBy="stayLoggedInNodeNote" />
                    <p id="stayLoggedInNodeNote" className="pl-8 text-[13px] text-ink-muted">Saves your node's URL and API key in this browser until you log out. Otherwise, you're logged out when you close this tab.</p>
                </div>
                {nodeError && <p className="text-[13px] text-danger">{nodeError}</p>}
                <div>
                    <button type="submit" className="btn-primary h-9 px-4 text-[15px]" disabled={!!busy}>{busy === 'node' ? 'Logging in…' : 'Log in'}</button>
                </div>
            </form>
        </section> : <section id="login-tabpanel" role="tabpanel" aria-labelledby="login-tab-address" className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <p className="text-[15px]/5">No account? Get one at <a className="text-link hover:underline" href="https://app.idena.io" target="_blank" rel="noopener noreferrer">app.idena.io</a></p>
            <p className="text-[13px] text-ink-muted">Your address, without your key. The app browses with the node set under Advanced Settings, and each transaction opens in a new tab in the Idena Web App set there, for you to sign. Allow pop-ups for this site. Messages aren't available, as they need your private key, and media in posts are limited to 5 KB.</p>
            <form className="flex flex-col gap-3" onSubmit={(e) => {
                e.preventDefault();
                submitAddress();
            }}>
                <label className="flex flex-col gap-1">
                    <span className="text-[13px] text-ink-muted">Address</span>
                    <input className="form-field text-[15px]" placeholder="0x…" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputAddress} onChange={(e) => setInputAddress(e.target.value)} />
                </label>
                <div className="flex flex-col gap-1">
                    <CheckboxRow id="stayLoggedInAddress" label="Stay logged in" checked={stayLoggedIn} disabled={!!busy} onChange={setStayLoggedIn} describedBy="stayLoggedInAddressNote" />
                    <p id="stayLoggedInAddressNote" className="pl-8 text-[13px] text-ink-muted">Saves your address and settings in this browser until you log out. Otherwise, you're logged out when you close this tab.</p>
                </div>
                <div className="flex flex-col gap-3">
                    <AdvancedSettings id="login-advanced-address" open={addressAdvancedOpen} onToggle={() => setAddressAdvancedOpen(!addressAdvancedOpen)}>
                        {browseNodeFields}
                        <div className="flex flex-row items-baseline justify-between gap-3">
                            <span className="text-[15px]/5 font-bold">Web App</span>
                            {!webAppIsDefault && <button type="button" className="cursor-pointer text-[13px] text-link hover:underline disabled:cursor-default disabled:no-underline" disabled={!!busy} onClick={() => setInputWebAppUrl(defaultWebAppUrl)}>Use the default Web App</button>}
                        </div>
                        <p className="-mt-2 text-[13px] text-ink-muted">{`The Idena Web App you sign with, such as ${defaultWebAppUrl}.`}</p>
                        <label className="flex flex-col gap-1">
                            <span className="text-[13px] text-ink-muted">URL</span>
                            <input className="form-field text-[15px]" autoComplete="off" spellCheck={false} disabled={!!busy} value={inputWebAppUrl} onChange={(e) => setInputWebAppUrl(e.target.value)} />
                        </label>
                    </AdvancedSettings>
                    {browseNodeHint && <p className="text-[13px] text-danger">{browseNodeHint}</p>}
                </div>
                {addressError && <p className="text-[13px] text-danger">{addressError}</p>}
                <div className="mt-3 flex flex-row flex-wrap items-center gap-3">
                    <button type="submit" className="btn-primary h-9 px-4 text-[15px]" disabled={!!busy}>{busy === 'address' ? 'Logging in…' : 'Log in'}</button>
                </div>
            </form>
        </section>}
    </>);
}

export default Login;
