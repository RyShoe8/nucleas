'use client';
import { useEffect, useRef } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { AttentionItem } from '@/lib/attention/types';
import { ACTION_TYPES, newItems, notificationFor, notificationId, responseForAction } from '@/lib/native/notifications';

type Listener = { remove: () => Promise<void> | void };
interface LocalNotifications {
  requestPermissions: () => Promise<{ display: string }>;
  registerActionTypes: (o: { types: typeof ACTION_TYPES }) => Promise<void>;
  schedule: (o: { notifications: object[] }) => Promise<unknown>;
  cancel: (o: { notifications: { id: number }[] }) => Promise<void>;
  addListener: (event: 'localNotificationActionPerformed', fn: (a: { actionId: string; inputValue?: string; notification: { extra?: { itemId?: string; moduleId?: string; payload?: Record<string, string> } } }) => void) => Promise<Listener> | Listener;
}
interface CapacitorGlobal { isNativePlatform?: () => boolean; Plugins?: { LocalNotifications?: LocalNotifications; App?: { addListener: (event: 'backButton', fn: () => void) => Promise<Listener> | Listener } } }

const SEEN_KEY = 'nucleas:phone-notified';
const native = () => {
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap?.isNativePlatform?.() ? cap : null;
};
const seen = (): string[] => { try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };

/**
 * Runs only inside the Nucleas phone app. Shows each new Needs You request as a phone notification that can be
 * answered from the notification (approve or deny, run again, or a typed reply), clears notifications for requests
 * that are no longer waiting, and makes the Android back button go back instead of closing the app.
 */
export default function NativeBridge({ items }: { items: AttentionItem[] }) {
  const wm = useWindowManager();
  const latest = useRef(items), open = useRef(wm.open);
  useEffect(() => { latest.current = items; open.current = wm.open; }, [items, wm.open]);

  useEffect(() => {
    const cap = native(); const ln = cap?.Plugins?.LocalNotifications;
    if (!cap || !ln) return;
    const listeners: Listener[] = [];
    void (async () => {
      await ln.requestPermissions().catch(() => undefined);
      await ln.registerActionTypes({ types: ACTION_TYPES }).catch(() => undefined);
      listeners.push(await ln.addListener('localNotificationActionPerformed', async ({ actionId, inputValue, notification }) => {
        const extra = notification.extra ?? {};
        const item = latest.current.find(i => i.id === extra.itemId);
        const response = responseForAction(item, actionId, inputValue);
        const show = () => { if (extra.moduleId) open.current(extra.moduleId, { payload: extra.payload ?? {} }); };
        if (!response || !item) return show();
        try {
          const r = await fetch('/api/os/attention/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: item.id, response }) });
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw Error(body.error || 'Could not answer this request.');
          window.dispatchEvent(new Event('nucleas:jobs-changed'));
        } catch (e) {
          await ln.schedule({ notifications: [{ id: notificationId(`${item.id}:failed`), title: 'Not answered', body: `${(e as Error).message} Tap to open it.`, extra }] }).catch(() => undefined);
        }
      }));
      const app = cap.Plugins?.App;
      if (app) listeners.push(await app.addListener('backButton', () => { if (history.length > 1) history.back(); }));
    })();
    return () => { listeners.forEach(l => void l.remove()); };
  }, []);

  useEffect(() => {
    const cap = native(); const ln = cap?.Plugins?.LocalNotifications;
    if (!cap || !ln) return;
    // The first time the app opens, what is already waiting is on screen in Needs You: only later requests notify.
    const firstRun = localStorage.getItem(SEEN_KEY) === null;
    const before = seen(), fresh = firstRun ? [] : newItems(items, before);
    const waiting = new Set(items.map(i => i.id));
    const gone = before.filter(id => !waiting.has(id));
    if (fresh.length) void ln.schedule({ notifications: fresh.slice(0, 10).map(notificationFor) }).catch(() => undefined);
    if (gone.length) void ln.cancel({ notifications: gone.map(id => ({ id: notificationId(id) })) }).catch(() => undefined);
    // Keep ids that stopped waiting too, so a request that comes back after a failed refresh does not notify twice.
    localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...items.map(i => i.id), ...before])].slice(0, 300)));
  }, [items]);

  return null;
}
