import { Link } from 'react-router';
import { getSendFailureText, type SendFailure } from '../logic/pendingActions';
import { CloseIcon } from './icons';

type SendFailuresComponentProps = {
    failures: SendFailure[],
    onDismiss: (id: number) => void,
};

// What didn't go through after the node took it, by when you may be on another page: each notice stays until you close
// it, or until you send a failed post or message again or dismiss it.
function SendFailuresComponent({ failures, onDismiss }: SendFailuresComponentProps) {
    return (
        <div role="alert" className="pointer-events-none fixed inset-x-4 bottom-[calc(69px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-h-[50dvh] max-w-[480px] flex-col gap-2 overflow-y-auto scrollbar-thin sm:bottom-6">
            {failures.map((failure) => {
                const [path, ...otherPaths] = new Set(failure.sends.map((send) => send.path));

                return (
                    <div key={failure.id} className="pointer-events-auto flex flex-none items-start gap-2 rounded-2xl border border-danger bg-canvas py-3 pr-2 pl-4 text-[14px]/5 text-ink">
                        <p className="min-w-0 flex-1 [word-break:break-word]">
                            {getSendFailureText(failure)}
                            {!otherPaths.length && <> <Link to={path} className="whitespace-nowrap text-link hover:underline">{path.startsWith('/conversation/') ? 'View conversation' : 'View post'}</Link></>}
                        </p>
                        <button type="button" aria-label="Dismiss" title="Dismiss" className="-my-1 inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-full hover:bg-ink/10" onClick={() => onDismiss(failure.id)}>
                            <CloseIcon className="size-4" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
}

export default SendFailuresComponent;
