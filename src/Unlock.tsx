import { useEffect, useState } from 'react';
import IdenaLogo from './assets/idena_logo.png';
import { logOutAndForget } from './logic/accountData';
import { onKeyShared, opensWrappedKey, requestKeyFromOtherTabs, setUnlockedKey, shareUnlockedKey, takeReloadHandoff, unlockWrappedKey, unwrapPrivateKey, wrapPrivateKey, WRAP_ITERATIONS, type WrappedKey } from './logic/keyVault';
import { endSession, onLogoutElsewhere, readSession, saveWrappedKey } from './logic/session';

// Logged in with a private key, the app starts only once your key is unlocked (logic/keyVault.ts): handed over by this
// tab's reload, given by another tab of the same account, or with your password.

type Gate = { state: 'open' } | { state: 'locked', address: string, wrapped: WrappedKey };

const openSavedKey = async (): Promise<Gate> => {
    const session = readSession();
    // Read whatever the session, so a handoff never outlives this start.
    const handoff = takeReloadHandoff(session.loginMethod === 'key' ? session.address : '');

    if (session.loginMethod !== 'key') {
        return { state: 'open' };
    }

    const { address, wrapped } = session;

    if (handoff && await opensWrappedKey(wrapped, handoff)) {
        setUnlockedKey(address, wrapped, handoff);
        return { state: 'open' };
    }

    const shared = await requestKeyFromOtherTabs(address, (wrappingKey) => opensWrappedKey(wrapped, wrappingKey));

    if (shared) {
        setUnlockedKey(address, wrapped, shared);
        return { state: 'open' };
    }

    return { state: 'locked', address, wrapped };
};

// Once per page load: React's StrictMode runs effects twice, and the handoff can only be read once.
let startup: Promise<Gate> | undefined;
const getStartup = () => startup ??= openSavedKey();

function UnlockScreen({ address, wrapped, onUnlocked }: { address: string, wrapped: WrappedKey, onUnlocked: () => void }) {
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    // Unlocked meanwhile in another tab of the same account.
    useEffect(() => onKeyShared(address, (wrappingKey) => {
        opensWrappedKey(wrapped, wrappingKey).then((opens) => {
            if (opens) {
                setUnlockedKey(address, wrapped, wrappingKey);
                onUnlocked();
            }
        });
    }), [address, wrapped, onUnlocked]);

    useEffect(() => onLogoutElsewhere((loggedOut) => {
        if (loggedOut === address.toLowerCase()) {
            endSession({ manual: true });
            window.location.replace('/');
        }
    }), [address]);

    const submit = async () => {
        if (!password) {
            setError('Enter your password.');
            return;
        }

        setBusy(true);
        setError('');

        const wrappingKey = await unlockWrappedKey(wrapped, password);

        if (!wrappingKey) {
            setError('Wrong password.');
            setBusy(false);
            return;
        }

        let unlocked = { wrapped, wrappingKey };

        // Saved with fewer iterations than keys are now: saved again with today's.
        if (wrapped.iterations < WRAP_ITERATIONS) {
            unlocked = await wrapPrivateKey(await unwrapPrivateKey(wrapped, wrappingKey), password);
            saveWrappedKey(unlocked.wrapped);
        }

        setUnlockedKey(address, unlocked.wrapped, unlocked.wrappingKey);
        shareUnlockedKey();
        onUnlocked();
    };

    const logOut = () => {
        if (confirm('Log out? Your login, messages and notifications will be removed from this browser.')) {
            logOutAndForget(address);
        }
    };

    return (
        <main className="flex min-h-dvh w-full items-center justify-center px-4 py-8">
            <section className="flex w-full max-w-[400px] flex-col gap-4" aria-labelledby="unlock-title">
                <div className="flex flex-row items-center gap-3">
                    <span className="size-11 flex-none overflow-hidden rounded-full"><img className="size-full" src={IdenaLogo} alt="" /></span>
                    <span className="flex items-baseline gap-1.5">
                        <span className="text-[26px]/8 font-extrabold">Idena Social</span>
                        <span className="text-[13px] text-ink-muted">v{__APP_VERSION__}</span>
                    </span>
                </div>
                <h1 id="unlock-title" className="text-[20px]/6 font-bold">Unlock your key</h1>
                <p className="text-[15px]/5">Enter the password your private key was exported with, to use the app as:</p>
                <p className="break-all text-[15px]/5 font-medium">{address}</p>
                <form className="flex flex-col gap-3" onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                }}>
                    <label className="flex flex-col gap-1">
                        <span className="text-[13px] text-ink-muted">Password</span>
                        <input type="password" className="form-field text-[15px]" autoComplete="current-password" autoFocus disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} />
                    </label>
                    {error && <p className="text-[13px] text-danger" role="alert">{error}</p>}
                    <div className="mt-3 flex flex-row flex-wrap items-center gap-3">
                        <button type="submit" className="btn-primary h-9 px-4 text-[15px]" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock'}</button>
                        <button type="button" className="btn-outline h-9 px-4 text-[15px]" disabled={busy} onClick={logOut}>Log out</button>
                    </div>
                </form>
                <p className="text-[13px] text-ink-muted">Forgot your password? Log out, export your key again from the Idena app with a new password, and log in with it.</p>
            </section>
        </main>
    );
}

function UnlockGate({ children }: { children: React.ReactNode }) {
    const [gate, setGate] = useState<Gate>();

    useEffect(() => {
        let live = true;
        getStartup().then((opened) => live && setGate(opened));
        return () => {
            live = false;
        };
    }, []);

    if (!gate) {
        return null;
    }

    if (gate.state === 'locked') {
        return <UnlockScreen address={gate.address} wrapped={gate.wrapped} onUnlocked={() => setGate({ state: 'open' })} />;
    }

    return children;
}

export default UnlockGate;
