'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

type Meta = { width: number; height: number; title?: string; url?: string };
const ROUTE = '/api/os/link-submission/handoff';
const BUTTON = ['left', 'middle', 'right'] as const;

/** CDP modifier bits. A Mac's Command key acts as Control on the worker's Linux browser. */
export function cdpModifiers(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
    return (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);
}
/** The text a key press types, if any (Enter types a carriage return, like a real keyboard). */
export function keyText(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): string | undefined {
    if (e.ctrlKey || e.metaKey) return undefined;
    if (e.key === 'Enter') return '\r';
    return Array.from(e.key).length === 1 ? e.key : undefined;
}

/** Live, directly controlled view of the retained browser on the worker. Falls back to snapshots if it cannot connect. */
export default function LiveBrowser({ opportunityId, expanded, startAtActualSize = false, onFallback, onEnded }: { opportunityId: string; expanded: boolean; startAtActualSize?: boolean; onFallback: (reason: string) => void; onEnded: () => void }) {
    const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), socket = useRef<WebSocket | null>(null);
    const [meta, setMeta] = useState<Meta>(), [status, setStatus] = useState('Connecting to the live browser…'), [sharp, setSharp] = useState(true), [nativeSize, setNativeSize] = useState(startAtActualSize), [attempt, setAttempt] = useState(0), [notice, setNotice] = useState('');
    const fallback = useRef(onFallback), ended = useRef(onEnded), metaRef = useRef<Meta | undefined>(undefined);
    useEffect(() => { fallback.current = onFallback; ended.current = onEnded; }, [onFallback, onEnded]);
    const send = useCallback((message: Record<string, unknown>) => { const ws = socket.current; if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message)); }, []);
    const sendSize = useCallback(() => {
        const element = box.current; if (!element) return;
        const rect = element.getBoundingClientRect();
        // Narrow panels still get a desktop layout; the canvas scales down to fit.
        send({ t: 'size', w: Math.max(1024, Math.floor(rect.width)), h: Math.max(640, Math.floor(rect.height)), q: sharp ? 'sharp' : 'fast' });
    }, [send, sharp]);
    const sizeRef = useRef(sendSize);
    useEffect(() => { sizeRef.current = sendSize; sendSize(); }, [sendSize]);

    useEffect(() => {
        metaRef.current = undefined;
        let stopped = false, frames = 0, drawn = 0, seq = 0;
        const ask = () => fetch(ROUTE, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opportunityId, action: 'stream' }) }).then(async response => {
            const data = await response.json().catch(() => ({}));
            if (!response.ok || typeof data.url !== 'string') throw Error(data.error || 'The live view is unavailable.');
            return data as { url: string };
        });
        void ask().then(({ url }) => {
            if (stopped) return;
            const ws = new WebSocket(url); ws.binaryType = 'blob'; socket.current = ws;
            ws.onopen = () => sizeRef.current();
            ws.onmessage = async event => {
                if (stopped) return;
                if (typeof event.data === 'string') {
                    const message = JSON.parse(event.data) as { type: string; text?: string } & Meta;
                    if (message.type === 'meta' || message.type === 'ready') { metaRef.current = { ...metaRef.current, ...message }; setMeta(metaRef.current); }
                    if (message.type === 'notice' && message.text) setNotice(message.text);
                    if (message.type === 'clipboard' && message.text) void navigator.clipboard.writeText(message.text).catch(() => setStatus('Copied text could not reach your clipboard. Allow clipboard access for this site.'));
                    return;
                }
                const mine = ++seq;
                const bitmap = await createImageBitmap(event.data as Blob);
                const element = canvas.current;
                // Frames decode in parallel; never paint an older frame over a newer one.
                if (stopped || !element || mine < drawn) { bitmap.close(); return; }
                drawn = mine;
                if (element.width !== bitmap.width || element.height !== bitmap.height) { element.width = bitmap.width; element.height = bitmap.height; }
                element.getContext('2d')?.drawImage(bitmap, 0, 0); bitmap.close();
                if (!frames++) setStatus('');
            };
            ws.onclose = event => {
                if (stopped) return;
                socket.current = null;
                if (!frames) fallback.current('The live view could not connect, so this shows snapshots instead.');
                else if (event.code === 4000) ended.current();
                else setStatus(event.code === 4001 ? 'Opened in another window.' : 'The live view disconnected.');
            };
        }).catch(error => { if (!stopped) fallback.current(error instanceof Error ? error.message : 'The live view is unavailable.'); });
        // Asking again keeps the retained browser alive while the person is working (the ticket is simply unused).
        const keepalive = setInterval(() => { if (socket.current) void ask().catch(() => undefined); }, 180_000);
        return () => { stopped = true; clearInterval(keepalive); socket.current?.close(); socket.current = null; };
    }, [opportunityId, attempt]);

    useEffect(() => {
        const element = box.current; if (!element) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const observer = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => sizeRef.current(), 250); });
        observer.observe(element);
        return () => { observer.disconnect(); clearTimeout(timer); };
    }, []);

    const point = (e: { clientX: number; clientY: number }) => {
        const r = canvas.current?.getBoundingClientRect(), m = metaRef.current;
        if (!r || !m || !r.width || !r.height) return { x: 0, y: 0 };
        return { x: Math.max(0, Math.min(m.width - 1, (e.clientX - r.left) * m.width / r.width)), y: Math.max(0, Math.min(m.height - 1, (e.clientY - r.top) * m.height / r.height)) };
    };
    const moving = useRef<{ x: number; y: number; bs: number; m: number } | null>(null), raf = useRef(0);
    useEffect(() => {
        const element = canvas.current; if (!element) return;
        const wheel = (e: WheelEvent) => {
            e.preventDefault(); e.stopPropagation();
            const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? metaRef.current?.height ?? 800 : 1;
            send({ t: 'wheel', ...point(e), dx: e.deltaX * scale, dy: e.deltaY * scale, m: cdpModifiers(e) });
        };
        element.addEventListener('wheel', wheel, { passive: false });
        return () => element.removeEventListener('wheel', wheel);
    }, [send]);
    useEffect(() => () => cancelAnimationFrame(raf.current), []);

    const cancelPendingMove = () => {
        cancelAnimationFrame(raf.current);
        raf.current = 0;
        moving.current = null;
    };

    const key = (e: React.KeyboardEvent, type: 'keyDown' | 'keyUp') => {
        if (e.nativeEvent.isComposing || ['Meta', 'OS'].includes(e.key)) return;
        const shortcut = e.ctrlKey || e.metaKey ? e.key.toLowerCase() : '';
        // Let the browser raise a paste event so your local clipboard is typed into the remote page.
        if (shortcut === 'v') return;
        e.preventDefault(); e.stopPropagation();
        if (type === 'keyDown' && (shortcut === 'c' || shortcut === 'x')) send({ t: 'copy' });
        send({ t: 'key', e: type, key: e.key, code: e.code, kc: e.keyCode, loc: e.location, m: cdpModifiers(e), text: keyText(e) });
    };

    const title = meta?.title || 'Retained directory page';
    return <div className={`flex flex-col gap-2 ${expanded ? 'min-h-0 flex-1' : ''}`}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${status ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            <span className="min-w-0 flex-1 truncate" title={meta?.url}>{title}</span>
            <button type="button" className="ui-button" aria-pressed={sharp} title="Sharp streams higher-quality frames; Fast uses less bandwidth on slow connections." onClick={() => setSharp(value => !value)}>{sharp ? 'Sharp' : 'Fast'}</button>
            <button type="button" className="ui-button" aria-pressed={nativeSize} onClick={() => setNativeSize(value => !value)}>{nativeSize ? 'Fit to window' : 'Actual size'}</button>
            {status && !status.startsWith('Connecting') && <button type="button" className="ui-button" onClick={() => { setStatus('Reconnecting…'); setAttempt(n => n + 1); }}>Reconnect</button>}
        </p>
        {status && <p role="status" className="text-xs text-text-secondary">{status}</p>}
        {notice && <p role="alert" className="flex items-start gap-2 text-xs text-amber-300"><span className="flex-1">{notice}</span><button type="button" className="underline" onClick={() => setNotice('')}>Dismiss</button></p>}
        <div ref={box} className={`relative overflow-auto rounded-lg border border-border bg-white ${expanded ? 'min-h-0 flex-1' : 'h-[70vh]'}`}>
            {/* Frames and typed text are transient; never stored or sent to a model. */}
            <canvas ref={canvas} tabIndex={0} aria-label={`Live browser: ${title}. Click to control it with your mouse and keyboard.`}
                className="block h-auto w-full cursor-default focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                style={meta ? { aspectRatio: `${meta.width} / ${meta.height}`, ...(nativeSize ? {width: meta.width, maxWidth: 'none'} : {}) } : undefined}
                onContextMenu={e => e.preventDefault()}
                onPointerMove={e => {
                    moving.current = { ...point(e), bs: e.buttons, m: cdpModifiers(e) };
                    if (raf.current) return;
                    raf.current = requestAnimationFrame(() => { raf.current = 0; const at = moving.current; if (at) send({ t: 'mouse', e: 'mouseMoved', x: at.x, y: at.y, b: at.bs & 1 ? 'left' : 'none', bs: at.bs, m: at.m }); });
                }}
                onPointerDown={e => {
                    const viewport = metaRef.current;
                    if (!viewport || e.currentTarget.width !== viewport.width || e.currentTarget.height !== viewport.height) return;
                    cancelPendingMove();
                    e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); send({ t: 'mouse', e: 'mousePressed', ...point(e), b: BUTTON[e.button] ?? 'left', bs: e.buttons, c: Math.max(1, e.detail), m: cdpModifiers(e) }); }}
                onPointerUp={e => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; cancelPendingMove(); send({ t: 'mouse', e: 'mouseReleased', ...point(e), b: BUTTON[e.button] ?? 'left', bs: e.buttons, c: Math.max(1, e.detail), m: cdpModifiers(e) }); }}
                onKeyDown={e => key(e, 'keyDown')}
                onKeyUp={e => key(e, 'keyUp')}
                onPaste={e => { e.preventDefault(); const text = e.clipboardData.getData('text/plain'); if (text) send({ t: 'paste', text: text.slice(0, 20_000) }); }}
                onCompositionEnd={e => { if (e.data) send({ t: 'paste', text: e.data }); }}
            />
        </div>
    </div>;
}
