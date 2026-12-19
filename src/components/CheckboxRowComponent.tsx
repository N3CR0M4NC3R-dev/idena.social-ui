const checkboxClassName = 'col-start-1 row-start-1 cursor-pointer appearance-none rounded border-2 border-line-strong bg-transparent checked:bg-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:border-line disabled:bg-surface disabled:checked:bg-surface forced-colors:appearance-auto';

function CheckboxRowComponent({ id, label, checked, disabled, onChange, describedBy }: { id: string, label: string, checked: boolean, disabled?: boolean, onChange: (checked: boolean) => void, describedBy?: string }) {
    return (
        <div className="flex flex-row items-center gap-3 py-1">
            <div className="group grid size-5 flex-none grid-cols-1">
                <input id={id} type="checkbox" checked={checked} disabled={disabled} aria-describedby={describedBy} className={checkboxClassName} onChange={() => onChange(!checked)} />
                <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className="pointer-events-none col-start-1 row-start-1 size-3.5 self-center justify-self-center stroke-btn-ink group-has-disabled:stroke-ink/25">
                    <path d="M3 8L6 11L11 3.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-0 group-has-checked:opacity-100" />
                </svg>
            </div>
            <label htmlFor={id} className="flex-1 cursor-pointer text-[15px]/5">{label}</label>
        </div>
    );
}

export default CheckboxRowComponent;
