'use client';
import { useState } from 'react';
export default function SnoozeAttention({ itemId, onSnoozed }: { itemId: string; onSnoozed: () => void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const snooze = async (days: number) => {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/os/attention', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId, days }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Could not snooze this request.');
      onSnoozed();
      window.dispatchEvent(new CustomEvent('nucleas:attention-snoozed', { detail: { itemId } }));
      void window.nucleasDesktop?.attentionChanged?.({ itemId }).catch(() => {});
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not snooze this request.'); }
    finally { setBusy(false); }
  };
  return <div className="px-4 pb-3"><button type="button" className="ui-button" aria-expanded={open} onClick={() => setOpen(v => !v)}>Snooze</button>
    {open && <div className="mt-2 flex flex-wrap gap-2" aria-label="Snooze duration">{[1, 3, 7].map(days => <button key={days} type="button" disabled={busy} className="ui-button" onClick={() => void snooze(days)}>{days} {days === 1 ? 'day' : 'days'}</button>)}</div>}
    {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
  </div>;
}
