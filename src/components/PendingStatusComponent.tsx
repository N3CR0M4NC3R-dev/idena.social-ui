import { pendingStatusTexts, type PendingDelete } from '../logic/pendingActions';
import type { PendingContent } from '../logic/pendingContent';
import { ClockIcon } from './icons';

type PendingStatusComponentProps = {
    pending: PendingContent | PendingDelete,
    // As high as the menu button it gets once it's in a block, so that nothing moves then.
    className?: string,
};

// In the place of the time of a post or message that isn't in a block yet, or whose delete isn't.
function PendingStatusComponent({ pending, className = '' }: PendingStatusComponentProps) {
    const { kind, status } = pending;
    const failure = pending.kind === 'delete' ? undefined : pending.failure;

    return (
        <span className={`inline-flex items-center gap-1 whitespace-nowrap ${failure ? 'text-danger' : 'text-ink-muted'} ${className}`}>
            {failure ? failure.status === 'notFound' ? 'Not confirmed' : kind === 'message' ? 'Not sent' : 'Not posted' : <>
                <ClockIcon className="size-3.5 flex-none" />
                {status === 'signing' ? 'Not signed yet' : kind === 'delete' ? 'Deleting…' : pendingStatusTexts[status]}
            </>}
        </span>
    );
}

export default PendingStatusComponent;
