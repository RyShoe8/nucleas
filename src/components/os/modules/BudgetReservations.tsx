'use client';
import { useCallback, useEffect, useState } from 'react';
import { dollarsToMicros } from '@/lib/ai/settingsSchema';

type Row = { runId: string; reservedMicros: number; createdAt: string; status: string; model: string; provider: string; costMicros: number | null; terminal: boolean; receipts: { host?: string; status?: number; state: string; requestId?: string }[] };
const usd = (value: number) => `$${(value / 1_000_000).toFixed(6)}`;
export default function BudgetReservations({ onReconciled }: { onReconciled: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [allowed, setAllowed] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState('');
  const [evidence, setEvidence] = useState('');
  const load = useCallback(async () => {
    const response = await fetch('/api/ai/budgets/reservations', { cache: 'no-store' });
    if (response.status === 403) { setAllowed(false); return; }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'Could not load reservations.');
    setRows(data.rows); setTotal(data.total); setLoaded(true);
  }, []);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);
  const reconcile = async (row: Row, manual = false) => {
    setBusy(row.runId); setError('');
    try {
      const response = await fetch('/api/ai/budgets/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: row.runId, ...(manual ? { verified: { actualMicros: dollarsToMicros(amount), evidence } } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not reconcile reservation.');
      setSelected(''); setAmount(''); setEvidence('');
      await Promise.all([load(), onReconciled()]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not reconcile reservation.'); }
    finally { setBusy(''); }
  };
  if (!allowed) return null;
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer font-semibold">Review reserved budget{loaded ? ` · ${total} outstanding` : ''}</summary>
    <p className="my-3 text-text-secondary">Reservations protect work in progress and unconfirmed usage. Reconcile finished runs using their recorded cost, or enter a cost you verified with the provider. Unknown costs are never assumed to be zero.</p>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    <button type="button" className="ui-button" disabled={!!busy} onClick={() => void load().catch(e => setError(e.message))}>Refresh reservations</button>
    {loaded && !total && <p className="mt-3">No outstanding reservations this month.</p>}
    {total > rows.length && <p>Showing the oldest {rows.length} of {total}; more appear as these are reconciled.</p>}
    <div className="mt-3 space-y-3">{rows.map(row => <article key={row.runId} className="rounded-lg border border-border p-3 space-y-2 break-words">
      <div className="flex flex-wrap justify-between gap-2"><strong>{row.model}</strong><span>{usd(row.reservedMicros)} reserved</span></div>
      <p className="text-text-secondary">{row.provider} · {row.status} · {new Date(row.createdAt).toLocaleString()}</p>
      <p>Recorded cost: {row.costMicros === null ? 'Unavailable' : usd(row.costMicros)}</p>
      <details><summary className="cursor-pointer">Run & receipt evidence</summary><p className="break-all">Run {row.runId}</p>{row.receipts.length ? row.receipts.map((receipt, i) => <p key={i}>{receipt.host ?? 'Unknown endpoint'} · HTTP {receipt.status ?? 'unknown'} · {receipt.state} · {receipt.requestId ?? 'No request ID'}</p>) : <p>No saved transport receipts. Check the provider’s usage records before entering a cost.</p>}</details>
      {!row.terminal ? <p className="text-text-secondary">This run can still execute. Its reservation is protected.</p> : row.costMicros !== null ?
        <button type="button" className="ui-button" disabled={!!busy} onClick={() => void reconcile(row)}>{busy === row.runId ? 'Reconciling…' : 'Reconcile recorded cost'}</button> :
        <button type="button" className="ui-button" disabled={!!busy} onClick={() => { setSelected(row.runId); setAmount(''); setEvidence(''); }}>Enter verified cost</button>}
      {selected === row.runId && <form className="space-y-2" onSubmit={e => { e.preventDefault(); void reconcile(row, true); }}>
        <label className="block">Verified cost (USD)<input className="ui-control w-full" required inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="block">Evidence from provider usage<input className="ui-control w-full" required minLength={10} maxLength={1000} value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="Request ID, billing record, and how the cost was verified" /></label>
        <p className="text-text-secondary">This records the verified cost as spent and releases the reservation. Your name and evidence are retained in the run history.</p>
        <button className="ui-button-primary" disabled={!!busy}>Confirm verified cost</button>{' '}<button type="button" className="ui-button" disabled={!!busy} onClick={() => setSelected('')}>Cancel</button>
      </form>}
    </article>)}</div>
  </details>;
}
