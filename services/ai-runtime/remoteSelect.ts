/** Native browser popups may be outside the captured page. Render single-select
 * pickers in the page before forwarding the person's original pointer press. */
export async function prepareRemoteSelect(page: {evaluate:<T>(script:string)=>Promise<T>}, x:number, y:number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    await page.evaluate(`(() => {
        const hit = document.elementFromPoint(${Math.floor(x)}, ${Math.floor(y)});
        const select = hit?.closest('select') ?? hit?.closest('label')?.control;
        if (!(select instanceof HTMLSelectElement) || select.disabled || select.multiple || select.size > 1) return;
        if (!select.hasAttribute('data-nucleas-watch-choice')) {
            select.setAttribute('data-nucleas-watch-choice','');
            select.addEventListener('change', event => {
                if (event.isTrusted) select.dataset.nucleasHumanChoice = select.value;
            });
        }
        if (!document.getElementById('nucleas-native-picker-style')) {
            const style = document.createElement('style');
            style.id = 'nucleas-native-picker-style';
            style.textContent = 'select[data-nucleas-picker], select[data-nucleas-picker]::picker(select) { appearance: base-select !important; } select[data-nucleas-picker]::picker(select) { max-height: min(45vh, 22rem); overflow-y: auto; }';
            document.head.append(style);
        }
        if (CSS.supports('appearance','base-select')) {
            select.setAttribute('data-nucleas-picker','');
            // Flush style so Chromium uses the in-page picker for this press.
            getComputedStyle(select).appearance;
        } else {
            const size = select.getAttribute('size');
            select.size = Math.max(2, Math.min(8, select.options.length));
            const restore = () => {
                if (size === null) select.removeAttribute('size'); else select.setAttribute('size',size);
                select.removeEventListener('blur',restore);
                select.removeEventListener('change',restore);
            };
            select.addEventListener('blur',restore);
            select.addEventListener('change',restore);
        }
    })()`);
}
