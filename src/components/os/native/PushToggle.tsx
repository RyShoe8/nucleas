'use client';
import { useEffect, useState } from 'react';

type State = 'checking' | 'desktop' | 'native' | 'disabling' | 'unsupported' | 'install' | 'off' | 'on' | 'blocked' | 'busy';

const toKey = (base64: string) => {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
};
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

async function device(method: 'POST' | 'DELETE', body: object) {
  const response = await fetch('/api/os/push', {method, headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data) throw Error('Could not save this notification preference. Check your connection and try again.');
  return data;
}

export function pushFailure(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/push service|registration failed|push subscription|aborted/i.test(message))
    return 'This browser could not reach its push service. Check that push messaging is enabled, or try a regular Chrome or Edge window.';
  return 'Could not set up notifications. Check your connection and browser permissions, then try again.';
}

export default function PushToggle() {
  const [state, setState] = useState<State>('checking'), [error, setError] = useState('');
  useEffect(() => {
    let live=true;
    const check = async (): Promise<State> => {
      // Electron can expose PushManager without a working push transport.
      if (window.nucleasDesktop || /Electron\//i.test(navigator.userAgent)) return 'desktop';
      if ((window as Window & {Capacitor?:{isNativePlatform?:()=>boolean}}).Capacitor?.isNativePlatform?.()) return 'native';
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIos() && !standalone() ? 'install' : 'unsupported';
      if (Notification.permission === 'denied') return 'blocked';
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      return sub && (await device('POST',{checkEndpoint:sub.endpoint})).active ? 'on' : 'off';
    };
    void check().then(value=>{if(live)setState(value);}).catch(e=>{if(live){setState('off');setError(pushFailure(e));}});
    return ()=>{live=false;};
  }, []);

  const turnOn = async () => {
    setState('busy'); setError('');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setState(permission==='denied'?'blocked':'off');
      const response = await fetch('/api/os/push',{cache:'no-store'});
      if (!response.ok) throw Error();
      const {publicKey} = await response.json();
      await navigator.serviceWorker.register('/os-sw.js',{scope:'/'});
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:toKey(publicKey)});
      const saved = await device('POST',{subscription:sub.toJSON(),label:navigator.userAgent.slice(0,120)});
      if (!saved.ok) throw Error();
      setState('on');
    } catch (e) { setError(pushFailure(e)); setState('off'); }
  };
  const turnOff = async () => {
    setState('disabling'); setError('');
    try {
      const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
      if (sub) {
        await device('DELETE',{endpoint:sub.endpoint});
        await sub.unsubscribe().catch(()=>undefined);
      }
      setState('off');
    } catch {setState('on');setError('Could not turn off notifications. Please try again.');}
  };

  if (state === 'checking' || state === 'native') return null;
  if (state === 'desktop') return <div className="space-y-2 py-2 text-sm">
    <p>The Nucleas bar alerts you while the app is running, even with the Office closed.</p>
    <a className="text-primary underline underline-offset-4" href="https://nucleas.app/desktop/notifications" target="_blank" rel="noopener noreferrer">Set up browser alerts for when you quit Nucleas ↗</a>
  </div>;
  if (state === 'unsupported') return <p className="text-sm">Push notifications are unavailable here. Open Nucleas in a browser that supports notifications.</p>;
  return <div className="ui-card flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
    <span className="flex-1 min-w-48">{state === 'on' || state === 'disabling' ? 'Browser alerts are on. You can close this tab.'
      : state === 'install' ? 'To get notifications on iPhone, add Nucleas to your Home Screen (Share, then Add to Home Screen) and open it from there.'
      : state === 'blocked' ? 'Notifications are blocked for Nucleas in this browser. Allow them in its site settings to turn this on.'
      : 'Get Needs You alerts through this browser even when the Nucleas tab is closed.'}</span>
    {state === 'on' || state === 'disabling' ? <button type="button" className="ui-button min-h-11" disabled={state==='disabling'} onClick={() => void turnOff()}>Turn off</button>
      : state === 'off' || state === 'busy' ? <button type="button" className="ui-button-primary min-h-11" disabled={state === 'busy'} onClick={() => void turnOn()}>{state === 'busy' ? 'Turning on…' : 'Notify me'}</button> : null}
    {error && <p role="alert" className="w-full text-xs text-red-400">{error}</p>}
  </div>;
}
