'use client';
import { useEffect } from 'react';

/** One stream per mounted shell; hidden/minimized windows release it. Normal polling stays as fallback. */
export function useLiveChanges() {
  useEffect(() => {
    let events: EventSource | undefined;
    const sync = () => {
      events?.close(); events = undefined;
      if (document.hidden) return;
      events = new EventSource('/api/os/changes');
      events.addEventListener('changed', () => window.dispatchEvent(new Event('nucleas:jobs-changed')));
    };
    sync(); document.addEventListener('visibilitychange', sync);
    return () => { events?.close(); document.removeEventListener('visibilitychange', sync); };
  }, []);
}
