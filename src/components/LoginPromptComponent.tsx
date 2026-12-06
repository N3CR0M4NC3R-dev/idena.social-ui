import { useAppContext } from '../AppContext';

type LoginPromptComponentProps = {
    // What logging in lets you do here: 'post', 'reply', 'comment', 'message'.
    action: string,
    className?: string,
};

// Stands in for a composer while you're logged out, or while your login is being checked.
function LoginPromptComponent({ action, className = '' }: LoginPromptComponentProps) {

    const { loginMethod, openLogin } = useAppContext();

    if (loginMethod !== 'none') {
        return <p className={`py-2 text-[15px]/5 text-ink-muted ${className}`}>Checking your login…</p>;
    }

    return (
        <div className={`flex flex-row items-center gap-3 py-2 ${className}`}>
            <p className="min-w-0 flex-1 text-[15px]/5 text-ink-muted">{`Log in to ${action}.`}</p>
            <button type="button" className="btn-primary h-8 flex-none px-4 text-[14px]" onClick={(e) => {
                e.stopPropagation();
                openLogin();
            }}>Log in</button>
        </div>
    );
}

export default LoginPromptComponent;
