'use client';
import { useEffect, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { ATTENTION_CHANGE_EVENTS, type AttentionItem } from '@/lib/attention/types';

/** Personal overlays must never count the organization's shared office waiting state. */
export function usePersonalAttention(active = true) {
  const [items, setItems] = useState<AttentionItem[]>([]);
  useEffect(() => {
    if (!active) return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      const request = new AbortController(); controller = request;
      try {
        const response = await fetch('/api/os/attention', { cache: 'no-store', signal: request.signal });
        const data = response.ok ? await response.json() : null;
        if (!request.signal.aborted) setItems(Array.isArray(data?.items) ? data.items : []);
      } catch { if (!request.signal.aborted) setItems([]); }
    };
    void refresh();
    const stop = visibleInterval(() => void refresh(), 60_000);
    const dismissed = (event: Event) => {
      const change = (event as CustomEvent<{ jobId: string; dismissed: boolean }>).detail;
      if (!change || typeof change.jobId !== 'string') return;
      if (change.dismissed) setItems(old => old.filter(item => item.payload.jobId !== change.jobId));
      void refresh();
    };
    window.addEventListener('nucleas:attention-dismissed', dismissed);
    const snoozed = (event: Event) => {
      const itemId = (event as CustomEvent<{ itemId?: string }>).detail?.itemId;
      if (typeof itemId === 'string') setItems(old => old.filter(item => item.id !== itemId));
    };
    window.addEventListener('nucleas:attention-snoozed', snoozed);
    ATTENTION_CHANGE_EVENTS.forEach(event => window.addEventListener(event, refresh));
    window.addEventListener('focus', refresh);
    return () => { controller?.abort(); stop(); ATTENTION_CHANGE_EVENTS.forEach(event => window.removeEventListener(event, refresh)); window.removeEventListener('focus', refresh); window.removeEventListener('nucleas:attention-dismissed', dismissed); window.removeEventListener('nucleas:attention-snoozed', snoozed); };
  }, [active]);
  return items;
}
