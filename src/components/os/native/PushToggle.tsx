'use client';
import { useEffect, useState } from 'react';

type State = 'checking' | 'unsupported' | 'install' | 'off' | 'on' | 'blocked' | 'busy';

const toKey = (base64: string) => {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

async function registration() {
  const existing = await navigator.serviceWorker.getRegistration('/');
  return existing ?? navigator.serviceWorker.register('/os-sw.js', { scope: '/' });
}

/** "Notify me on this device": signs this browser up for Needs You push, which arrives even when Nucleas is closed. */
export default function PushToggle() {
  const [state, setState] = useState<State>('checking'), [error, setError] = useState('');
  useEffect(() => {
    const check = async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return setState(isIos() && !standalone() ? 'install' : 'unsupported');
      if (Notification.permission === 'denied') return setState('blocked');
      const reg = await navigator.serviceWorker.getRegistration('/');
      setState((await reg?.pushManager.getSubscription()) ? 'on' : 'off');
    };
    queueMicrotask(() => void check().catch(() => setState('unsupported')));
  }, []);

  const turnOn = async () => {
    setState('busy'); setError('');
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setState('blocked');
      const { publicKey } = await (await fetch('/api/os/push', { cache: 'no-store' })).json();
      const reg = await registration(); await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) });
      const r = await fetch('/api/os/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), label: navigator.userAgent.slice(0, 120) }) });
      if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || 'Could not turn on notifications.');
      setState('on');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not turn on notifications.'); setState('off'); }
  };
  const turnOff = async () => {
    setState('busy');
    const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
    if (sub) { await fetch('/api/os/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => undefined); await sub.unsubscribe().catch(() => undefined); }
    setState('off');
  };

  if (state === 'checking' || state === 'unsupported') return null;
  return <div className="ui-card flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
    <span className="flex-1 min-w-48">{state === 'on' ? 'This device gets a notification when something needs you, even with Nucleas closed.'
      : state === 'install' ? 'To get notifications on iPhone, add Nucleas to your Home Screen (Share, then Add to Home Screen) and open it from there.'
      : state === 'blocked' ? 'Notifications are blocked for Nucleas in this browser. Allow them in its site settings to turn this on.'
      : 'Get a notification on this device when something needs you, even with Nucleas closed.'}</span>
    {state === 'on' ? <button type="button" className="ui-button min-h-11" onClick={() => void turnOff()}>Turn off</button>
      : state === 'off' || state === 'busy' ? <button type="button" className="ui-button-primary min-h-11" disabled={state === 'busy'} onClick={() => void turnOn()}>{state === 'busy' ? 'Turning on…' : 'Notify me'}</button> : null}
    {error && <p className="w-full text-xs text-red-400">{error}</p>}
  </div>;
}
