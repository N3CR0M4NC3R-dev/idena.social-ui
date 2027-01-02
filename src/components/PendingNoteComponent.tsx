import { useAppContext } from '../AppContext';
import { holdsPaidPieces, KEEP_PAGE_OPEN } from '../logic/longVideoPost';
import { getFailedText, type PendingContent } from '../logic/pendingContent';

type PendingNoteComponentProps = {
    pending: PendingContent,
    onEdit: () => void,
    className?: string,
};

// In the place of the buttons of a post or message that failed, or that you have yet to sign: which one, why, and what you
// can do about it. And of a post with a long video that's paid for: to keep the page open until it's in a block.
function PendingNoteComponent({ pending, onEdit, className = '' }: PendingNoteComponentProps) {
    const { submitting, dismissPendingHandler } = useAppContext();

    const { id, failure, checking, status, attachments } = pending;
    const isUnresolved = !!failure || status === 'signing';
    const linkClassName = 'cursor-pointer text-link hover:underline disabled:cursor-default disabled:text-ink-muted disabled:no-underline';

    return (
        <div className={`text-[13px]/5 ${className}`}>
            {isUnresolved && <p className={`[word-break:break-word] ${failure ? 'text-danger' : 'text-ink-muted'}`}>{failure ? getFailedText(pending) : 'Waiting for you to sign it in the Idena Web App.'}</p>}
            {holdsPaidPieces(attachments) && <p className="text-ink">{KEEP_PAGE_OPEN}</p>}
            {isUnresolved && <div className="mt-1 flex gap-4">
                <button type="button" className={linkClassName} disabled={checking || submitting} onClick={onEdit}>{checking ? 'Checking…' : failure ? 'Edit and resend' : 'Take it back'}</button>
                {failure && <button type="button" className={linkClassName} disabled={checking} onClick={() => dismissPendingHandler(id)}>Dismiss</button>}
            </div>}
        </div>
    );
}

export default PendingNoteComponent;
