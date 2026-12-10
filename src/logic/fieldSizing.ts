// Fallback for `field-sizing: content` (Tailwind's `field-sizing-content`), which Safari doesn't support.
// There, index.css starts these textareas at their min-height (height: 0), and this grows them to fit
// their content as the user types; max-height still caps them.

const supportsFieldSizing = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

const isAutoSized = (el: EventTarget | null): el is HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement && el.classList.contains('field-sizing-content');

/** Re-fits an auto-sized textarea to its content. Call after changing its value from code. */
export function fitTextarea(el: HTMLTextAreaElement | null) {
    if (supportsFieldSizing || !isAutoSized(el)) {
        return;
    }
    if (!el.value) {
        el.style.height = '';
        return;
    }
    const style = getComputedStyle(el);
    const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    el.style.height = '0';
    el.style.height = `${el.scrollHeight + borders}px`;
}

export function initFieldSizingFallback() {
    if (supportsFieldSizing) {
        return;
    }
    const handler = (e: Event) => fitTextarea(e.target as HTMLTextAreaElement);
    document.addEventListener('input', handler);
    document.addEventListener('focusin', handler);
}
