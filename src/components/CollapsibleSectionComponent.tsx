import type { ReactNode } from 'react';

type CollapsibleSectionComponentProps = {
    id: string,
    title: string,
    open: boolean,
    onToggle: () => void,
    children: ReactNode,
};

function CollapsibleSectionComponent({ id, title, open, onToggle, children }: CollapsibleSectionComponentProps) {
    return (<>
        <button type="button" aria-expanded={open} aria-controls={id} className="flex cursor-pointer flex-row items-center gap-1 self-start text-[15px]/5 font-bold" onClick={onToggle}>
            {title}
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className={`size-5 text-ink-muted ${open ? 'rotate-180' : ''}`}>
                <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
            </svg>
        </button>
        {open && <div id={id} className="flex flex-col gap-3">{children}</div>}
    </>);
}

export default CollapsibleSectionComponent;
