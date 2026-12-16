'use client';
import { useEffect, useState } from 'react';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { ATTENTION_CHANGE_EVENTS, type AttentionItem } from '@/lib/attention/types';

// Only the web shell owns audio. Desktop uses its single background attention poll.
const announced = new Map<string,Set<string>>();
export function newAttention(user:string,items:AttentionItem[]) {
  const seen=announced.get(user);
  const fresh=!!seen && items.some(item=>!seen.has(item.id));
  const ids=seen??new Set<string>();
  for(const item of items)ids.add(item.id);
  while(ids.size>Math.max(2000,items.length))ids.delete(ids.values().next().value!);
  announced.set(user,ids);
  if(announced.size>8)announced.delete(announced.keys().next().value!);
  return fresh;
}

/** Personal overlays must never count the organization's shared office waiting state. */
export function usePersonalAttention(active = true, playSound = false) {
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
        if (request.signal.aborted) return;
        setItems(Array.isArray(data?.items) ? data.items : []);
        if (playSound && !window.nucleasDesktop && typeof data?.userId==='string' && Array.isArray(data.items)
          && newAttention(data.userId,data.items) && data.soundEnabled!==false && document.hasFocus()) {
          void import('../../../desktop/renderer/attention-chime.mjs').then(m=>m.playChime()).catch(()=>{});
        }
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
  }, [active,playSound]);
  return items;
}
