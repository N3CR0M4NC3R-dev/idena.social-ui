import { useState } from 'react';
import Modal from 'react-modal';
import { privateKeyToAddress } from 'idena-sdk-js-lite';
import { modalClassNames } from '../App.exports';
import { exportPrivateKey, generatePrivateKey, type ExportedKey } from '../logic/keyVault';
import CheckboxRowComponent from './CheckboxRowComponent';
import { RetryIcon, SpinnerIcon } from './icons';

// Creating an Idena account, as the Idena Web App does it (its "Create an account"): a new address, a password to
// export its private key with, a backup of the exported key, done. Nothing is saved or sent anywhere: the exported key
// and its password are what you log in with, and are filled in on the "Private key" tab once you're done.
//
// It closes only with Cancel, on the first step, or Log in, on the last.

type Step = 'address' | 'password' | 'backup' | 'done';

const newAccount = () => {
    const privateKey = generatePrivateKey();
    return { privateKey, address: privateKeyToAddress(privateKey) };
};

// As the Idena Web App names it.
const EXPORTED_KEY_FILE_NAME = 'idena-encrypted-key.txt';

const downloadFile = (file: File) => {
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// On a phone or tablet, files go through the share sheet (to Files, Notes, a chat): a download is hard to find there, and
// may not work in the browser inside another app. Elsewhere, or if it can't share files, they're downloaded.
const canShareFile = (file: File) => window.matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });

// Whether the file was saved: not if you closed the share sheet.
const saveFile = async (file: File) => {
    if (canShareFile(file)) {
        try {
            await navigator.share({ files: [file] });
            return true;
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
                return false;
            }
        }
    }

    downloadFile(file);
    return true;
};

// The robohash the app shows for an account that isn't Human, with a spinner until robohash.org has sent it (or failed
// to).
function Avatar({ address, className }: { address: string, className: string }) {
    const src = `https://robohash.org/${address}?set=set1`;

    // The last picture that finished loading: another address shows the spinner again.
    const [settledSrc, setSettledSrc] = useState('');
    const loading = settledSrc !== src;

    // A picture already in the browser's cache (the same address, on the next step) shows at once, without a spinner.
    const settleIfCached = (img: HTMLImageElement | null) => {
        if (img?.complete && img.naturalWidth && loading) {
            setSettledSrc(src);
        }
    };

    return (
        <div className={`relative flex-none rounded-full bg-surface ${className}`}>
            <img ref={settleIfCached} className={`size-full rounded-full ${loading ? 'invisible' : ''}`} src={src} alt="" onLoad={() => setSettledSrc(src)} onError={() => setSettledSrc(src)} />
            {loading && <div className="absolute inset-0 flex items-center justify-center" role="status" aria-label="Loading">
                <SpinnerIcon className="size-1/3 text-accent" />
            </div>}
        </div>
    );
}

function AccountHeading({ address, title, subtitle }: { address: string, title: string, subtitle: string }) {
    return (
        <div className="flex flex-row items-center gap-4">
            <Avatar address={address} className="size-16" />
            <div className="flex min-w-0 flex-col gap-1">
                <h3 className="text-[17px]/6 font-extrabold">{title}</h3>
                <p className="text-ink-muted [overflow-wrap:anywhere]">{subtitle}</p>
            </div>
        </div>
    );
}

type ModalCreateAccountComponentProps = {
    onCancel: () => void,
    // Given what to log in with.
    onCreated: (key: ExportedKey) => void,
};

function ModalCreateAccountComponent({ onCancel, onCreated }: ModalCreateAccountComponentProps) {
    const [account, setAccount] = useState(newAccount);
    const [step, setStep] = useState<Step>('address');

    const [password, setPassword] = useState('');
    const [passwordConfirm, setPasswordConfirm] = useState('');
    const [encryptedPrivateKey, setEncryptedPrivateKey] = useState('');
    const [exporting, setExporting] = useState(false);

    const [understandNoRecovery, setUnderstandNoRecovery] = useState(false);
    const [understandBackupRisk, setUnderstandBackupRisk] = useState(false);
    const [copied, setCopied] = useState<'' | 'key' | 'address'>('');

    // The exported key has to leave this window before you go on: it can't be recovered.
    const [backup, setBackup] = useState<'' | 'copied' | 'saved'>('');

    const [error, setError] = useState('');

    const goTo = (next: Step) => {
        setError('');
        setStep(next);
    };

    const submitPassword = async () => {
        // The app's login needs a password, though the Idena apps export a key without one.
        if (!password) {
            setError('Enter a password.');
            return;
        }

        if (password !== passwordConfirm) {
            setError('Passwords don\'t match. Try again.');
            return;
        }

        setExporting(true);

        try {
            setEncryptedPrivateKey(await exportPrivateKey(account.privateKey, password));
            // One made before may be of another address, or need another password.
            setBackup('');
            goTo('backup');
        } catch {
            setError('This browser couldn\'t encrypt your private key.');
        }

        setExporting(false);
    };

    const copy = async (what: 'key' | 'address') => {
        try {
            await navigator.clipboard.writeText(what === 'key' ? encryptedPrivateKey : account.address);
        } catch {
            // Not allowed: it can still be selected where it's shown.
            return;
        }

        setCopied(what);
        setTimeout(() => setCopied(''), 2000);

        if (what === 'key') {
            markKeyCopied();
        }
    };

    const markKeyCopied = () => {
        setError('');
        setBackup((made) => made || 'copied');
    };

    const saveEncryptedPrivateKey = async () => {
        if (await saveFile(new File([encryptedPrivateKey], EXPORTED_KEY_FILE_NAME, { type: 'text/plain' }))) {
            setError('');
            setBackup('saved');
        }
    };

    const submitBackup = () => {
        if (!backup) {
            setError('Copy your encrypted private key or save it to a file first.');
            return;
        }

        if (!understandNoRecovery || !understandBackupRisk) {
            setError('Please confirm you understand the risks.');
            return;
        }

        goTo('done');
    };

    const errorMessage = error && <p className="text-[13px] text-danger">{error}</p>;

    return (
        <Modal isOpen contentLabel="Create an account" shouldCloseOnEsc={false} shouldCloseOnOverlayClick={false} overlayClassName={modalClassNames.overlay} className={modalClassNames.content}>
            <div className="w-screen max-w-full sm:w-[600px]">
                <div className="sticky top-0 z-[5] flex h-[53px] items-center bg-canvas/65 px-4 backdrop-blur-md">
                    <h2 className="text-xl/6 font-extrabold">Create an account</h2>
                </div>
                <div className="px-4 pt-4 pb-6 text-[15px]/5">
                    {step === 'address' && <div className="flex flex-col items-center text-center">
                        <div className="relative">
                            <Avatar address={account.address} className="size-24" />
                            <button type="button" aria-label="Another address" title="Another address" className="absolute -right-1 -bottom-1 flex size-9 cursor-pointer rounded-full bg-canvas ring-1 ring-line" onClick={() => setAccount(newAccount())}>
                                <span className="flex size-full items-center justify-center rounded-full hover:bg-ink/10">
                                    <RetryIcon className="size-5" />
                                </span>
                            </button>
                        </div>
                        <h3 className="mt-4 text-[17px]/6 font-extrabold">Your address</h3>
                        <p className="mt-1 text-ink-muted [word-break:break-all]">{account.address}</p>
                        <div className="mt-8 flex w-full flex-col gap-3">
                            <button type="button" className="btn-primary h-10 px-4 text-[15px]" onClick={() => goTo('password')}>Proceed</button>
                            <button type="button" className="btn-outline h-10 px-4 text-[15px]" onClick={onCancel}>Cancel</button>
                        </div>
                    </div>}
                    {step === 'password' && <form className="flex flex-col gap-3" onSubmit={(e) => {
                        e.preventDefault();
                        submitPassword();
                    }}>
                        <AccountHeading address={account.address} title="Create a password to encrypt your account" subtitle={account.address} />
                        <label className="mt-3 flex flex-col gap-1">
                            <span className="text-[13px] text-ink-muted">Password</span>
                            <input type="password" className="form-field text-[15px]" autoComplete="new-password" autoFocus disabled={exporting} value={password} onChange={(e) => setPassword(e.target.value)} />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[13px] text-ink-muted">Confirm password</span>
                            <input type="password" className="form-field text-[15px]" autoComplete="new-password" disabled={exporting} value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} />
                        </label>
                        {errorMessage}
                        <div className="mt-3 flex flex-row items-center justify-between gap-3">
                            <button type="button" className="btn-outline h-9 px-4 text-[15px]" disabled={exporting} onClick={() => goTo('address')}>Back</button>
                            <button type="submit" className="btn-primary h-9 px-4 text-[15px]" disabled={exporting}>Next</button>
                        </div>
                    </form>}
                    {step === 'backup' && <form className="flex flex-col gap-3" onSubmit={(e) => {
                        e.preventDefault();
                        submitBackup();
                    }}>
                        <AccountHeading address={account.address} title="Back up your private key" subtitle="Copy your encrypted private key or save it to a file, and keep it somewhere safe." />
                        <div className="mt-3 flex flex-col gap-1">
                            <div className="flex flex-row items-baseline justify-between gap-3">
                                <label htmlFor="createAccountEncryptedKey" className="text-[13px] text-ink-muted">Your encrypted private key</label>
                                <button type="button" className="cursor-pointer text-[13px] text-link hover:underline" onClick={() => copy('key')}>{copied === 'key' ? 'Copied!' : 'Copy'}</button>
                            </div>
                            <input id="createAccountEncryptedKey" className="form-field text-[15px]" readOnly autoComplete="off" spellCheck={false} value={encryptedPrivateKey} onFocus={(e) => e.target.select()} onCopy={markKeyCopied} />
                        </div>
                        <div className="flex flex-col">
                            <CheckboxRowComponent id="createAccountNoRecovery" label="I understand that Idena Social cannot recover the private key for me." checked={understandNoRecovery} onChange={setUnderstandNoRecovery} />
                            <CheckboxRowComponent id="createAccountBackupRisk" label="I understand the risk of compromising my private key backup." checked={understandBackupRisk} onChange={setUnderstandBackupRisk} />
                        </div>
                        {errorMessage}
                        <div className="mt-3 flex flex-row flex-wrap items-center justify-between gap-3">
                            <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={() => goTo('password')}>Back</button>
                            <div className="flex flex-row flex-wrap items-center gap-3">
                                <button type="button" className="btn-outline h-9 px-4 text-[15px]" onClick={saveEncryptedPrivateKey}>Save to file</button>
                                <button type="submit" className="btn-primary h-9 px-4 text-[15px]">Next</button>
                            </div>
                        </div>
                    </form>}
                    {step === 'done' && <div className="flex flex-col items-center text-center">
                        <Avatar address={account.address} className="size-24" />
                        <h3 className="mt-4 text-[17px]/6 font-extrabold">Successfully created!</h3>
                        <p className="mt-1 text-ink-muted [word-break:break-all]">{account.address}</p>
                        <a className="mt-1 text-[15px] text-link hover:underline" href={`https://scan.idena.io/address/${account.address}`} target="_blank" rel="noopener noreferrer">View the address on the explorer</a>
                        <p className="mt-4 text-[15px]/5">
                            This address is new and has no balance, so you cannot yet post, reply, comment, like, etc.
                            Contact <a className="text-link hover:underline" href="https://x.com/IdenaSocial" target="_blank" rel="noopener noreferrer">@IdenaSocial</a> on X with your address, and they will send you some iDNA to get you started.
                        </p>
                        <button type="button" className="btn-outline mt-3 h-9 px-4 text-[15px]" onClick={() => copy('address')}>{copied === 'address' ? 'Copied!' : 'Copy address'}</button>
                        {backup === 'copied' && <p className="mt-2 text-[13px] text-ink-muted">This replaces the private key you copied, so paste that somewhere safe first.</p>}
                        <div className="mt-8 flex w-full flex-col gap-3">
                            <button type="button" className="btn-primary h-10 px-4 text-[15px]" onClick={() => onCreated({ encryptedPrivateKey, password })}>Log in</button>
                            <button type="button" className="btn-outline h-10 px-4 text-[15px]" onClick={() => goTo('backup')}>Back</button>
                        </div>
                    </div>}
                </div>
            </div>
        </Modal>
    );
}

export default ModalCreateAccountComponent;
