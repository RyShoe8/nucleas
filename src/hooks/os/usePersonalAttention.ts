'use client';
import { useEffect, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import type { AttentionItem } from '@/lib/attention/types';

/** Personal overlays must never count the organization's shared office waiting state. */
export function usePersonalAttention() {
  const [items, setItems] = useState<AttentionItem[]>([]);
  useEffect(() => {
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
    window.addEventListener('nucleas:jobs-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => { controller?.abort(); stop(); window.removeEventListener('nucleas:jobs-changed', refresh); window.removeEventListener('focus', refresh); };
  }, []);
  return items;
}
