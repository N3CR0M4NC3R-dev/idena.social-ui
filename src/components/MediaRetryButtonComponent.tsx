import { useState } from 'react';
import type { MouseEventLocal } from '../App.exports';
import { RetryIcon, SpinnerIcon } from './icons';

type MediaRetryButtonComponentProps = {
    onRetry: () => Promise<boolean>,
    // A round button with the icon alone, laid over the image, and "Still unavailable" to its right: it stays where
    // it's placed.
    iconOnly?: boolean,
};

function MediaRetryButtonComponent(props: MediaRetryButtonComponentProps) {

    const { onRetry, iconOnly } = props;

    const [status, setStatus] = useState<'idle' | 'retrying' | 'failed'>('idle');

    const retryHandler = async (e: MouseEventLocal) => {
        e.stopPropagation();

        setStatus('retrying');
        const loaded = await onRetry();
        setStatus(loaded ? 'idle' : 'failed');
    };

    const retrying = status === 'retrying';
    const icon = retrying ? <SpinnerIcon className="size-4" /> : <RetryIcon className="size-4" />;

    if (iconOnly) {
        return (
            <div className="relative">
                <button type="button" aria-label={retrying ? 'Retrying' : 'Retry'} title={retrying ? 'Retrying' : 'Retry'} className="btn-outline size-9 bg-canvas p-0" disabled={retrying} onClick={retryHandler}>
                    {icon}
                </button>
                {status === 'failed' && <span role="status" className="absolute top-1/2 left-full ml-1.5 -translate-y-1/2 whitespace-nowrap rounded-full bg-canvas/80 px-1.5 text-[11px] text-ink-muted">Still unavailable</span>}
            </div>
        );
    }

    return (
        <div className="flex items-center gap-2 text-[13px] text-ink-muted">
            <button type="button" className="btn-outline h-8 px-3.5 text-[14px]" disabled={retrying} onClick={retryHandler}>
                {icon}
                {retrying ? 'Retrying...' : 'Retry'}
            </button>
            {status === 'failed' && <span role="status">Still unavailable</span>}
        </div>
    );
}

export default MediaRetryButtonComponent;
