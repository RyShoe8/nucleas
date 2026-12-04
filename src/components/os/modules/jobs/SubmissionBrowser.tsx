'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useCallback, useEffect, useRef, useState } from 'react';
type Frame = { image: string; width: number; height: number; title: string; expiresAt: string };
export default function SubmissionBrowser({ opportunityId, onChange }: { opportunityId: string; onChange: () => void }) {
    const [open, setOpen] = useState(false), [frame, setFrame] = useState<Frame>(), [error, setError] = useState(''), [busy, setBusy] = useState(false), [text, setText] = useState('');
    const pending = useRef(false), mounted = useRef(true);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const send = useCallback(async (action: string, input?: unknown) => {
        if (pending.current) return;
        pending.current = true; setBusy(true); setError('');
        try {
            const response = await fetch('/api/os/link-submission/handoff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opportunityId, action, ...(input ? { input } : {}) }) });
            const data = await response.json(); if (!response.ok) throw Error(data.error || 'Browser unavailable.');
            if (!mounted.current) return;
            if (action === 'resume' || action === 'close') { setOpen(false); setFrame(undefined); onChange(); window.dispatchEvent(new Event('nucleas:jobs-changed')); }
            else { setFrame(data); setOpen(true); }
        } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Could not reach the browser.'); }
        finally { pending.current = false; if (mounted.current) setBusy(false); }
    }, [opportunityId, onChange]);
    useEffect(() => { if (!open) return; const timer = setInterval(() => { if (document.visibilityState === 'visible') void send('frame'); }, 4000); return () => clearInterval(timer); }, [open, send]); // Requests serialize through pending.
    return <section className="submission-browser space-y-3" aria-label="Retained submission browser">
        <div className="flex flex-wrap gap-2"><button className={open ? "ui-button" : "ui-button-primary"} disabled={busy} onClick={() => void send('frame')}>{open ? 'Refresh browser' : 'Open retained browser'}</button><button className={open ? "ui-button-primary" : "ui-button"} disabled={busy} onClick={() => void send('resume')}>Continue automation</button><button className="ui-button" disabled={busy} onClick={() => void send('close')}>Close session</button>{open && <button className="ui-button" onClick={() => setOpen(false)}>Hide browser</button>}</div>
        <p className="text-sm text-text-secondary">This is the same browser and filled form. Complete the required human step, then Continue automation. Actions here affect the real site. The session expires after 15 minutes; hiding it does not extend that time.</p>
        {error && <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
        {open && frame && <><p className="text-sm font-medium">{frame.title}</p><div className="overflow-hidden rounded-lg border border-border bg-white">
            {/* A live frame, never stored as an asset or passed to a model. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Interactive retained directory page" src={`data:image/jpeg;base64,${frame.image}`} tabIndex={0} className="w-full cursor-crosshair" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); void send('input', { type: 'click', x: (e.clientX-r.left)*frame.width/r.width, y: (e.clientY-r.top)*frame.height/r.height }); }} onKeyDown={e => { if (['Tab','Enter','Backspace','Escape','ArrowUp','ArrowDown'].includes(e.key)) { e.preventDefault(); void send('input', { type: 'key', key: e.key }); } }} />
        </div><div className="flex flex-wrap gap-2"><input type="password" autoComplete="off" aria-label="Text to type into focused browser field" placeholder="Type into the selected field" className="ui-control min-w-0 flex-1" value={text} onChange={e => setText(e.target.value)} /><button className="ui-button" disabled={busy || !text} onClick={() => { void send('input', { type: 'text', text }); setText(''); }}>Type</button>{['Tab','Enter','Backspace'].map(key => <button key={key} className="ui-button" disabled={busy} onClick={() => void send('input', { type: 'key', key })}>{key}</button>)}<button className="ui-button" disabled={busy} onClick={() => void send('input', { type: 'scroll', deltaY: -450 })}>Scroll up</button><button className="ui-button" disabled={busy} onClick={() => void send('input', { type: 'scroll', deltaY: 450 })}>Scroll down</button></div></>}
    </section>;
}
