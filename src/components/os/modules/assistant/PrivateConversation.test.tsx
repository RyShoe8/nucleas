import { afterEach, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0, cleanup: undefined as (() => void) | undefined }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
    useState: (value: unknown) => { const index = hooks.index++; hooks.values[index] = value; return [value, (next: unknown) => { hooks.values[index] = next; }]; },
    useEffect: (effect: () => (() => void)) => { hooks.cleanup = effect(); },
}));
import PrivateConversation from './PrivateConversation';
afterEach(() => { hooks.cleanup?.(); hooks.index = 0; hooks.values = []; vi.unstubAllGlobals(); });
it('keeps controls mounted on visible-window focus, but hides on visibility loss and changes identity safely', async () => {
    const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false });
    let reply: (value: unknown) => void = () => {};
    const fetcher = vi.fn(() => new Promise(resolve => { reply = resolve; }));
    vi.stubGlobal('window', win); vi.stubGlobal('document', doc); vi.stubGlobal('fetch', fetcher);
    PrivateConversation({ children: id => id });
    reply({ ok: true, json: async () => ({ id: 'ryan' }) });
    await vi.waitFor(() => expect(hooks.values[1]).toBe(true));
    win.dispatchEvent(new Event('focus'));
    expect(hooks.values[1]).toBe(true); // No hide/unmount between pointer-down and click.
    reply({ ok: true, json: async () => ({ id: 'kelly' }) });
    await vi.waitFor(() => expect(hooks.values[0]).toBe('kelly'));
    doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
    expect(hooks.values[1]).toBe(false);
    doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'));
    expect(hooks.values[1]).toBe(false);
    reply({ ok: false });
    await vi.waitFor(() => expect(hooks.values[0]).toBe(null));
});
