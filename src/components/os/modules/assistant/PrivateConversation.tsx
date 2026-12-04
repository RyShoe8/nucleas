'use client';
import { Activity, useEffect, useState, type ReactNode } from 'react';

/** Recheck identity before revealing a retained conversation after an account switch. */
export default function PrivateConversation({ children }: { children: (userId: string) => ReactNode }) {
    const [identity, setIdentity] = useState<string | null>(null);
    const [verified, setVerified] = useState(false);
    const [error, setError] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        let request: AbortController | null = null, stopped = false;
        const check = async (conceal = true) => {
            if (document.hidden || stopped) return;
            request?.abort();
            const current = request = new AbortController();
            if (conceal) setVerified(false);
            setError(false);
            try {
                const response = await fetch('/api/auth/me', { cache: 'no-store', signal: AbortSignal.any([current.signal, AbortSignal.timeout(8000)]) });
                if (!response.ok) throw Error();
                const me = await response.json();
                if (!current.signal.aborted && !stopped) {
                    if (typeof me.id !== 'string' || !me.id) throw Error();
                    setIdentity(me.id); setVerified(true);
                }
            } catch { if (!current.signal.aborted && !stopped) { setIdentity(null); setError(true); } }
        };
        const visibility = () => { if (document.hidden) { request?.abort(); setVerified(false); } else void check(); };
        void check();
        // Focusing a visible native window must not remove the clicked control before click fires.
        // Hidden/account-switched conversations still remain concealed until identity is verified.
        const focus = () => { void check(false); };
        window.addEventListener('focus', focus);
        document.addEventListener('visibilitychange', visibility);
        return () => { stopped = true; request?.abort(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visibility); };
    }, [revision]);
    return <div className="h-full">
        {!verified && <p className="p-4 text-sm text-text-secondary">{error ? <>Sign in to open your private conversation. <button className="ui-button" onClick={() => setRevision(n => n + 1)}>Try again</button></> : 'Opening your private conversation…'}</p>}
        {identity && <Activity key={identity} mode={verified ? 'visible' : 'hidden'}>{children(identity)}</Activity>}
    </div>;
}
