import { useState } from "react";
import { Link } from "react-router";
import { useAppContext } from "./AppContext";
import { defaultSettings } from "./App";
import { clearMessagesCache, publicMessagesStore } from "./logic/messagesStore";
import { deletesStore, likesStore } from "./logic/contractScan";
import { clearPostersCache } from "./logic/postersStore";
import { clearPostsCache } from "./logic/postsStore";
import { clearTipsCache } from "./logic/tipsStore";
import { clearIgnoresCache } from "./logic/ignoreStore";
import { clearBlocksCapturedRange } from "./logic/blocksCapturedStore";
import { clearNotificationsCache } from "./logic/notificationsStore";
import { clearMessageReadStatusCache } from "./logic/messageReadStatusStore";
import { clearModeration } from "./logic/moderationSync";
import { type Theme, applyTheme, defaultTheme, getTheme, saveTheme } from "./logic/theme";
import PageHeaderComponent from "./components/PageHeaderComponent";
import AccountComponent from "./components/AccountComponent";

const radioClassName = 'col-start-1 row-start-1 cursor-pointer appearance-none rounded-full border-2 border-line-strong bg-transparent checked:bg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent forced-colors:appearance-auto';

const themeOptions: { value: Theme, label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'Match device' },
];

function RadioCheckMark() {
    return (
        <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 size-3.5 self-center justify-self-center stroke-btn-ink opacity-0 group-has-checked:opacity-100">
            <path d="M3 8L6 11L11 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

function Settings() {
    const {
        findPostsWith,
        handleInputFindPostsWithToggle,
        indexerApiUrl,
        indexerApiUrlInvalid,
        applyIndexerApiUrl,
        setIndexerApiUrl,
        postersAddress,
        postersRef,
        loginMethod,
        sessionVerified,
        logoutHandler,
    } = useAppContext();

    const [theme, setTheme] = useState(getTheme);

    const [inputIdenaIndexerApiUrl, setInputIdenaIndexerApiUrl] = useState(indexerApiUrl);
    const [inputIdenaIndexerApiUrlApplied, setInputIdenaIndexerApiUrlApplied] = useState(true);

    const handleThemeChange = (value: Theme) => {
        saveTheme(value);
        setTheme(value);
    };

    const setInputIdenaIndexerApiUrlAppliedLocal = (value: boolean) => {
        setInputIdenaIndexerApiUrlApplied(value);
        if (value) {
            applyIndexerApiUrl(inputIdenaIndexerApiUrl);
        }
    };

    const handleRestoreDefaultSettings = () => {
        const userConfirmed = confirm('Are you sure you want to restore default settings?');

        if (userConfirmed) {
            if (findPostsWith === 'indexer-api') {
                applyIndexerApiUrl(defaultSettings.indexerApiUrl);
            } else {
                setIndexerApiUrl(defaultSettings.indexerApiUrl);
            }
            setInputIdenaIndexerApiUrl(defaultSettings.indexerApiUrl);
            setInputIdenaIndexerApiUrlApplied(true);

            // The settings only: you stay logged in, and the node you browse with is set on the login page.
            ['findPostsWith', 'indexerApiUrl', 'theme'].forEach((key) => localStorage.removeItem(key));

            applyTheme(defaultTheme);
            setTheme(defaultTheme);
        }
    };

    const [clearingCachedContent, setClearingCachedContent] = useState(false);

    const handleClearCachedContent = async () => {
        const userConfirmed = confirm('Are you sure you want to clear the cached content?');

        if (userConfirmed) {
            setClearingCachedContent(true);

            await Promise.all([
                clearMessagesCache(),
                publicMessagesStore.clear(),
                likesStore.clear(),
                deletesStore.clear(),
                clearPostersCache(),
                clearPostsCache(),
                clearTipsCache(),
                clearIgnoresCache(),
                clearNotificationsCache(),
                clearMessageReadStatusCache(),
                clearBlocksCapturedRange(),
                clearModeration(),
            ]);

            // The app still holds the old content in memory: a reload starts it over from the emptied caches.
            window.location.reload();
        }
    };

    return (<>
        <PageHeaderComponent title="Settings" />
        <section className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <h3 className="text-[17px]/6 font-extrabold">Account</h3>
            {loginMethod === 'none' ? <div className="flex flex-row items-center gap-3">
                <p className="min-w-0 flex-1 text-[15px]/5 text-ink-muted">You're not logged in.</p>
                <Link to="/login" state={{ from: '/settings' }} className="btn-primary h-9 flex-none px-4 text-[15px]">Log in</Link>
            </div> : sessionVerified
                ? <AccountComponent address={postersAddress} poster={postersRef.current[postersAddress.toLowerCase()]} loginMethod={loginMethod} onLogout={logoutHandler} variant="card" />
                : <p className="text-[15px]/5 text-ink-muted">Checking your login…</p>}
        </section>
        <section className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <h3 className="text-[17px]/6 font-extrabold">Find posts with</h3>
            <div className="flex flex-col gap-1">
                <div className="flex flex-row items-center gap-3 py-1">
                    <div className="group grid size-5 flex-none grid-cols-1">
                        <input id="findPostsWith" type="radio" name="findPostsWith" value="rpc" checked={findPostsWith === 'rpc'} onChange={(e) => handleInputFindPostsWithToggle(e.target.value)} className={radioClassName} />
                        <RadioCheckMark />
                    </div>
                    <label htmlFor="findPostsWith" className="cursor-pointer text-[15px]/5">RPC</label>
                </div>
                <div className="flex flex-row items-center gap-3 py-1">
                    <div className="group grid size-5 flex-none grid-cols-1">
                        <input id="notUseFindPastBlocksWithTxsApi" type="radio" name="findPostsWith" value="indexer-api" checked={findPostsWith === 'indexer-api'} onChange={(e) => handleInputFindPostsWithToggle(e.target.value)} className={radioClassName} />
                        <RadioCheckMark />
                    </div>
                    <label htmlFor="notUseFindPastBlocksWithTxsApi" className="cursor-pointer text-[15px]/5">Indexer API</label>
                </div>
            </div>
            {findPostsWith === 'indexer-api' && (
                <div className="flex flex-col gap-3 sm:pl-8">
                    <label className="flex flex-col gap-1">
                        <span className="text-[13px] text-ink-muted">API URL</span>
                        <input className="form-field text-[15px]" disabled={inputIdenaIndexerApiUrlApplied} value={inputIdenaIndexerApiUrl} onChange={e => setInputIdenaIndexerApiUrl(e.target.value)} />
                    </label>
                    {indexerApiUrlInvalid && <p className="text-[13px] text-danger">Invalid Api Url.</p>}
                    <div className="flex flex-row items-center gap-3">
                        <button type="button" className={`${inputIdenaIndexerApiUrlApplied ? 'btn-outline' : 'btn-primary'} h-9 px-4 text-[15px]`} onClick={() => setInputIdenaIndexerApiUrlAppliedLocal(!inputIdenaIndexerApiUrlApplied)}>{inputIdenaIndexerApiUrlApplied ? 'Change' : 'Apply'}</button>
                        {!inputIdenaIndexerApiUrlApplied && <p className="text-[13px] text-ink-muted">Apply changes to take effect</p>}
                    </div>
                </div>
            )}
        </section>
        <section className="flex flex-col gap-3 border-b border-line px-4 py-4">
            <h3 className="text-[17px]/6 font-extrabold">Appearance</h3>
            <div className="flex flex-col gap-1">
                {themeOptions.map(({ value, label }) => (
                    <div key={value} className="flex flex-row items-center gap-3 py-1">
                        <div className="group grid size-5 flex-none grid-cols-1">
                            <input id={`theme-${value}`} type="radio" name="theme" value={value} checked={theme === value} onChange={() => handleThemeChange(value)} className={radioClassName} />
                            <RadioCheckMark />
                        </div>
                        <label htmlFor={`theme-${value}`} className="cursor-pointer text-[15px]/5">{label}</label>
                    </div>
                ))}
            </div>
        </section>
        <section className="flex flex-wrap gap-3 border-b border-line px-4 py-4">
            <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={() => handleRestoreDefaultSettings()}>Restore Default Settings</button>
            <button type="button" className="btn-outline h-9 px-4 text-[15px] border-danger text-danger" disabled={clearingCachedContent} onClick={() => handleClearCachedContent()}>{clearingCachedContent ? 'Clearing…' : 'Clear Cached Content'}</button>
        </section>
    </>);
}

export default Settings;
