import type { MouseEventLocal } from '../App.exports';
import { CloseIcon, ImageIcon } from './icons';

type ComposerToolbarComponentProps = {
    attachmentCount: number,
    maxAttachments: number,
    onAddImage: (e: MouseEventLocal) => void,
    onRemoveImage: (e: MouseEventLocal) => void,
    submitText: string,
    onSubmit: (e: MouseEventLocal) => void,
    submitDisabled?: boolean,
    hint?: string,
    // In the place of the hint, and on phones too.
    warning?: string,
    compact?: boolean,
};

function ComposerToolbarComponent(props: ComposerToolbarComponentProps) {

    const {
        attachmentCount,
        maxAttachments,
        onAddImage,
        onRemoveImage,
        submitText,
        onSubmit,
        submitDisabled,
        hint,
        warning,
        compact,
    } = props;

    return (<>
        <div className="flex flex-row flex-wrap items-center gap-2">
            <div className="flex-1 flex flex-row items-center gap-0.5 -ml-2 text-ink">
                {attachmentCount >= maxAttachments ?
                    <button type="button" className="h-8 px-2 inline-flex items-center gap-1 whitespace-nowrap rounded-full text-[13px] font-bold cursor-pointer hover:bg-ink/10" onClick={onRemoveImage}>
                        <CloseIcon className="size-4" />
                        <span>{attachmentCount > 1 ? 'Remove all media' : 'Remove media'}</span>
                    </button>
                    :
                    <button type="button" aria-label="Add media" title="Add media" className={`${compact ? 'size-8' : 'size-[34px]'} inline-flex items-center justify-center rounded-full cursor-pointer hover:bg-ink/10`} onClick={onAddImage}>
                        <ImageIcon className={compact ? 'size-[18px]' : 'size-5'} />
                    </button>
                }
            </div>
            {hint && !warning && <p className="hidden sm:block max-w-56 text-right text-[13px]/4 text-ink-muted">{hint}</p>}
            <button type="button" className={`btn-primary ml-auto max-w-full whitespace-normal py-1 ${compact ? 'min-h-8 px-4 text-[14px]/5' : 'min-h-9 px-4 text-[15px]/5'}`} disabled={submitDisabled} onClick={onSubmit}>{submitText}</button>
        </div>
        {warning && <p className="mt-2 text-[13px]/5 text-ink" role="status">{warning}</p>}
    </>);
}

export default ComposerToolbarComponent;
