import type { ScreenControl } from './voiceCommand';

/**
 * Reads the visible window the way a person sees it: its headings and the controls they could use.
 * Each control gets a short id so the AI step can name it, and the element is kept to act on it.
 */

const CONTROL_SELECTOR = [
    'button', 'a[href]', 'summary', 'select', 'textarea',
    'input:not([type=hidden]):not([type=file])',
    '[role=button]', '[role=tab]', '[role=link]', '[role=menuitem]', '[role=option]', '[role=switch]', '[role=checkbox]',
    '[contenteditable=true]',
].join(',');
const MAX_CONTROLS = 150;

function visible(el: Element): boolean {
    const check = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
    if (check) return check.call(el, { checkOpacity: true, checkVisibilityCSS: true });
    return el.getClientRects().length > 0;
}

const clean = (s: string | null | undefined, max = 120) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function labelFor(el: HTMLElement): string {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
        const text = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ');
        if (clean(text)) return clean(text);
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        const own = el.labels?.[0]?.textContent;
        if (clean(own)) return clean(own);
        if ('placeholder' in el && el.placeholder) return clean(el.placeholder);
        if (el.name) return clean(el.name);
    }
    return clean(textOf(el)) || clean(el.title) || clean(el.querySelector('img[alt]')?.getAttribute('alt'));
}

/** Text of an element with a space between its parts, so "<strong>Newsletter</strong><span>Needs review</span>" reads as two words. */
function textOf(el: HTMLElement): string {
    const parts: string[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (parent && parent !== el && parent.closest('[aria-hidden=true]')) continue;
        parts.push(node.nodeValue ?? '');
    }
    return parts.join(' ');
}

function kindFor(el: HTMLElement): ScreenControl['kind'] {
    const role = el.getAttribute('role');
    if (el instanceof HTMLSelectElement) return 'select';
    if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) return 'toggle';
    if (role === 'switch' || role === 'checkbox') return 'toggle';
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable) return 'field';
    if (role === 'tab') return 'tab';
    if (el instanceof HTMLAnchorElement || role === 'link') return 'link';
    return 'button';
}

/** The window a command is about: an open dialog first, then the visible app surface, then the page. */
export function screenRoot(): { root: HTMLElement; dialog: boolean } {
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role=dialog],[role=alertdialog],dialog[open]')].filter(visible);
    const top = dialogs.at(-1);
    if (top) return { root: top, dialog: true };
    const surfaces = [...document.querySelectorAll<HTMLElement>('.nucleas-module-viewport')].filter(visible);
    return { root: surfaces.find(s=>s.contains(document.activeElement)) ?? surfaces[0] ?? document.querySelector('main') ?? document.body, dialog: false };
}

// These keys stay in this renderer. A different draft, work item or date range
// invalidates a pending command even if React reuses the same button node.
export function surfaceIdentity(root:HTMLElement){
    return JSON.stringify([...root.querySelectorAll<HTMLElement>('[data-voice-scope],[data-delivery-id],[data-opportunity-id],textarea[data-voice-draft]')]
        .filter(visible).map(el=>[el.dataset.voiceScope,el.dataset.deliveryId,el.dataset.opportunityId,el.dataset.voiceDraft]));
}
export interface ScreenRead {
    identity?:string;
    context?:string;
    focused?:string;
    headings: string[];
    controls: ScreenControl[];
    elements: Map<string, HTMLElement>;
    dialog: boolean;
}

export function readScreen(): ScreenRead {
    const { root, dialog } = screenRoot();
    const headings = [...root.querySelectorAll<HTMLElement>('h1,h2,h3,[role=heading]')].filter(visible).map(h => clean(h.innerText || h.textContent, 150)).filter(Boolean).slice(0, 20);
    const controls: ScreenControl[] = [];
    const elements = new Map<string, HTMLElement>();
    const seen = new Set<Element>();
    for (const el of root.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)) {
        if (controls.length >= MAX_CONTROLS) break;
        // A button inside a link (or the reverse) is one control.
        if (el.parentElement?.closest(CONTROL_SELECTOR) && seen.has(el.parentElement.closest(CONTROL_SELECTOR)!)) continue;
        if (!visible(el) || el.closest('[aria-hidden=true],[inert]') || (el as HTMLButtonElement).disabled || el.matches('[data-tour=voice-button]')) continue;
        if(el.matches('input[type=password],[autocomplete=current-password],[autocomplete=new-password],[autocomplete=one-time-code],[autocomplete^=cc-]')||el.closest('[data-voice-private]'))continue;
        const label = labelFor(el);
        if((el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement)&&/password|passphrase|secret|api key|access token|verification code|private key|credit card/i.test(label))continue;
        const kind = kindFor(el);
        if (!label && kind !== 'field') continue;
        seen.add(el);
        const id = `c${controls.length + 1}`;
        const control: ScreenControl = { id, kind, label: label || 'text field' };
        if (el instanceof HTMLSelectElement) {
            control.options = [...el.options].map(o => clean(o.text, 60)).filter(Boolean).slice(0, 25);
            control.value = clean(el.selectedOptions[0]?.text, 80) || undefined;
        } else if ((el instanceof HTMLInputElement && !['checkbox', 'radio', 'password'].includes(el.type)) || el instanceof HTMLTextAreaElement) {
            if(!el.matches('[data-voice-draft],[data-voice-post]'))control.value = clean(el.value, 120) || undefined;
        } else if (el instanceof HTMLInputElement) {
            control.value = el.checked ? 'on' : 'off';
        } else if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true') {
            control.value = 'selected';
        }
        controls.push(control);
        elements.set(id, el);
    }
    const focused=[...elements].find(([,el])=>el===document.activeElement)?.[0];
    const context=[...root.querySelectorAll<HTMLElement>('[data-voice-context]')].filter(visible)
        .map(el=>clean(el.dataset.voiceContext,200)).filter(Boolean).slice(0,3).join(' · ').slice(0,400);
    return {headings,controls,elements,dialog,identity:surfaceIdentity(root),focused,context};
}

/** Sets a React-controlled field's value the way typing does, so the app's state sees the change. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
    const proto = Object.getPrototypeOf(el) as object;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
}

export function pressControl(el: HTMLElement) {
    el.scrollIntoView({ block: 'nearest' });
    el.focus({ preventScroll: true });
    el.click();
}

export function typeInto(el: HTMLElement, text: string, submit: boolean) {
    el.scrollIntoView({ block: 'nearest' });
    el.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        setNativeValue(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (el.isContentEditable) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
    } else {
        throw Error('That control does not take text.');
    }
    if (submit) {
        const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
        el.dispatchEvent(new KeyboardEvent('keyup', init));
        const form = (el as HTMLInputElement).form;
        if (proceed && form && el instanceof HTMLInputElement) form.requestSubmit();
    }
}

/** Picks the option whose text matches best (exact, then contains). Returns the option text chosen. */
export function chooseOption(el: HTMLElement, option: string): string {
    if (!(el instanceof HTMLSelectElement)) throw Error('That control is not a list of options.');
    const want = option.toLowerCase().trim();
    const options = [...el.options];
    const match = options.find(o => o.text.toLowerCase().trim() === want) ?? options.find(o => o.text.toLowerCase().includes(want) || want.includes(o.text.toLowerCase().trim()));
    if (!match) throw Error(`“${option}” is not one of the options.`);
    setNativeValue(el, match.value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return match.text.trim();
}
