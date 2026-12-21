'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

const UNDO_MS = 6000;

/**
 * Undo in place of "are you sure?". The action waits a few seconds before it is sent, so Undo means it never happened.
 * Leaving the screen sends it at once; the person already chose it.
 */
export function useUndo() {
    const waiting = useRef<{ commit: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
    const [label, setLabel] = useState('');
    const finish = useCallback((send: boolean) => {
        const current = waiting.current;
        if (!current) return;
        clearTimeout(current.timer);
        waiting.current = null;
        setLabel('');
        if (send) current.commit();
    }, []);
    const start = useCallback((message: string, commit: () => void) => {
        finish(true);
        waiting.current = { commit, timer: setTimeout(() => finish(true), UNDO_MS) };
        setLabel(message);
    }, [finish]);
    useEffect(() => {
        const leave = () => finish(true);
        window.addEventListener('pagehide', leave);
        return () => { window.removeEventListener('pagehide', leave); leave(); };
    }, [finish]);
    const bar = label ? <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background-elevated p-3 text-sm">
        <span className="min-w-0 flex-1">{label}</span><button type="button" className="ui-button" onClick={() => finish(false)}>Undo</button>
    </div> : null;
    return { start, bar, pending: Boolean(label) };
}
