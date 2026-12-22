'use client';

import { visibleInterval } from '@/lib/os/visibleInterval';
import { useEffect, useState } from 'react';
import type { ActivityItem } from '@/lib/activity/types-client';

/**
 * Everything Nucleas does outside of jobs (inbox watches, articles and digests, Building runs, Company
 * Overview crawls), shown in Work beside the jobs. Each row opens the window where that work is managed.
 */

export interface Activity {
    error?: string;
    items: ActivityItem[];
    busy: boolean;
}

/** The activity list, refreshed every 5 seconds while something runs and every minute otherwise. */
export function useActivity(reloadKey: number, enabled = true): Activity | null {
    const [state, setState] = useState<Activity | null>(null);
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        void (async () => {
            const body = (await fetch('/api/os/activity', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { error: 'Some activity could not be loaded.' })).catch(() => ({ error: 'Some activity could not be loaded.' }))) as { items?: ActivityItem[]; error?: string };
            if (cancelled) return;
            if (body.error) { setState(old => ({ items: old?.items ?? [], busy: old?.busy ?? false, error: body.error })); return; }
            const items = body.items ?? [];
            setState({ items, busy: items.some((i) => i.group === 'working') });
        })();
        return () => {
            cancelled = true;
        };
    }, [reloadKey, tick, enabled]);
    useEffect(() => {
        if (!enabled) return;
        const refresh = () => setTick((t) => t + 1);
        const stopPolling = visibleInterval(refresh, state?.busy ? 5000 : 60_000);
        window.addEventListener('nucleas:jobs-changed', refresh);
        window.addEventListener('focus', refresh);
        return () => {
            stopPolling();
            window.removeEventListener('nucleas:jobs-changed', refresh);
            window.removeEventListener('focus', refresh);
        };
    }, [state?.busy, enabled]);
    return state;
}
