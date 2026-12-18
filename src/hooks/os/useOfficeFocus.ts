'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { officeFocusFor, officeLeisure, sendOfficeFocus, setOfficeLeisure, subscribeOfficeLeisure } from '@/lib/os/officeFocus';

const HEARTBEAT = 60_000;

/** Walks your office character to whatever you are looking at. `onlyWhenFocused` is for desktop windows,
 *  where several windows are open and only the one you are using should move you. */
export function useOfficeFocus(atHome: boolean, active: { moduleId: string; payload?: Record<string, string> } | undefined, enabled: boolean, onlyWhenFocused = false) {
  const leisure = useSyncExternalStore(subscribeOfficeLeisure, officeLeisure, () => null);
  const target = officeFocusFor(atHome, active, leisure);
  useEffect(() => { if (!atHome) setOfficeLeisure(null); }, [atHome]);
  useEffect(() => {
    if (!enabled) return;
    let last = '';
    const live = () => !document.hidden && (!onlyWhenFocused || document.hasFocus());
    const send = (force = false) => {
      if (!live() || (!force && last === target)) return;
      last = target; void sendOfficeFocus(target);
    };
    // A short wait so flicking through windows sends only where you land.
    const timer = setTimeout(() => send(), 1200);
    const beat = setInterval(() => send(true), HEARTBEAT);
    const back = () => send(true);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { clearTimeout(timer); clearInterval(beat); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [target, enabled, onlyWhenFocused]);
}
