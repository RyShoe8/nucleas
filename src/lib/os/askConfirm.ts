/**
 * The one confirmation box, for actions that cannot be undone. It replaces the browser's own pop-up, which looks
 * different in every browser and stops the whole app. Resolves true only when the person presses the named button.
 * An action that can be taken back should offer Undo instead (see useUndo).
 */
export function askConfirm(message: string, options: { confirm: string; cancel?: string; danger?: boolean }): Promise<boolean> {
    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'ui-panel';
        dialog.setAttribute('role', 'alertdialog');
        dialog.setAttribute('aria-label', options.confirm);
        dialog.style.cssText = 'margin:auto;width:min(28rem,calc(100vw - 2rem));padding:1.125rem;color:var(--text-primary);background:var(--background-elevated);border:1px solid var(--border);border-radius:0.875rem';
        const text = document.createElement('p');
        text.style.cssText = 'font-size:0.9375rem;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere';
        text.textContent = message;
        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:0.5rem;margin-top:1rem';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'ui-button';
        cancel.textContent = options.cancel ?? 'Cancel';
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = options.danger ? 'ui-button-danger' : 'ui-button-primary';
        accept.textContent = options.confirm;
        actions.append(cancel, accept);
        dialog.append(text, actions);
        let confirmed = false;
        cancel.addEventListener('click', () => dialog.close());
        accept.addEventListener('click', () => { confirmed = true; dialog.close(); });
        dialog.addEventListener('close', () => { dialog.remove(); resolve(confirmed); }, { once: true });
        document.body.append(dialog);
        dialog.showModal();
        cancel.focus();
    });
}
