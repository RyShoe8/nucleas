'use client';

import { useEffect, useState } from 'react';
import PushToggle from '@/components/os/native/PushToggle';

export default function BrowserNotifications() {
  const [account, setAccount] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store', signal: controller.signal });
        const me = res.ok ? await res.json() : null;
        if (!controller.signal.aborted) setAccount(me?.email || null);
      } catch { if (!controller.signal.aborted) setAccount(null); }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); };
  }, []);
  return <main className="mx-auto max-w-lg space-y-4 px-5 py-16 text-text-primary">
    <p className="text-sm text-text-secondary">Nucleas · Needs You</p>
    <h1 className="text-2xl font-semibold">Browser notifications</h1>
    {account === undefined ? <p role="status">Checking your account…</p> : account ? <>
      <p className="break-words">Signed in as {account}</p>
      <PushToggle key={account} />
    </> : <>
      <p>Sign in with your Nucleas account, then return to this tab.</p>
      <a className="ui-button-primary" target="_blank" rel="noopener noreferrer" href="/login">Sign in</a>
    </>}
  </main>;
}
