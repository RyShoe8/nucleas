/** Short, human-readable notes about what happened to a person's own actions in a retained browser
 * (a request Nucleas blocked, or the site answering with an error). The live view shows them so a
 * click that "does nothing" explains itself. Holds no page content, cookies or request bodies. */
type Listener = (text: string) => void;
const listeners = new WeakMap<object, Set<Listener>>();
export function onHumanNotice(page: object, listener: Listener): () => void {
    const set = listeners.get(page) ?? new Set<Listener>();
    set.add(listener); listeners.set(page, set);
    return () => { set.delete(listener); };
}
export function humanNotice(page: object | undefined, text: string): void {
    if (!page) return;
    console.warn('human handoff notice', text.slice(0, 300));
    for (const listener of listeners.get(page) ?? []) listener(text.slice(0, 300));
}
