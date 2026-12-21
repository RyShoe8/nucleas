import { useSyncExternalStore } from 'react';

/** When work was last changed in this window, keyed job:<id> or responsibility:<id>. */
let changes: Record<string, number> = {};
const listeners = new Set<() => void>();
export function markChanged(key: string) {
    changes = { ...changes, [key]: Date.now() };
    listeners.forEach(notify => notify());
}
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
const none: Record<string, number> = {};
export function useRecentChanges() {
    return useSyncExternalStore(subscribe, () => changes, () => none);
}
