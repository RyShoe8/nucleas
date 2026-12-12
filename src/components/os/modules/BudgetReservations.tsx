'use client';
import { useCallback, useEffect, useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { dollarsToMicros } from '@/lib/ai/settingsSchema';

type Row = { workId?: string; workRunId?: string; failure?: string; runId: string; reservedMicros: number; createdAt: string; status: string; model: string; provider: string; costMicros: number | null; terminal: boolean; receipts: { host?: string; status?: number; state: string; requestId?: string }[] };
type StalePreview = { olderThanHours: number; count: number; totalMicros: number; runIds: string[]; more: boolean; skipped: Record<'missing' | 'active' | 'recent' | 'receipts' | 'recorded_cost', number> };
// Mirrors STALE_HOLD_DEFAULT_HOURS on the server; the server re-validates every age.
const STALE_DEFAULT_HOURS = 24;
const usd = (value: number) => `$${(value / 1_000_000).toFixed(6)}`;
export default function BudgetReservations({ onReconciled }: { onReconciled: () => Promise<void> }) {
  const wm = useWindowManager();
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [allowed, setAllowed] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [selected, setSelected] = useState('');
  const [amount, setAmount] = useState('');
  const [evidence, setEvidence] = useState('');
  const [staleHours, setStaleHours] = useState(String(STALE_DEFAULT_HOURS));
  const [stale, setStale] = useState<StalePreview | null>(null);
  const [staleResult, setStaleResult] = useState('');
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
  const previewStale = async () => {
    setBusy('stale'); setError(''); setStaleResult('');
    try {
      const response = await fetch(`/api/ai/budgets/reservations?staleHours=${encodeURIComponent(staleHours)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not check stale holds.');
      setStale(data);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not check stale holds.'); }
    finally { setBusy(''); }
  };
  const releaseStale = async () => {
    if (!stale) return;
    setBusy('stale'); setError('');
    try {
      const response = await fetch('/api/ai/budgets/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'release_stale', olderThanHours: stale.olderThanHours, runIds: stale.runIds }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not release stale holds.');
      setStale(null);
      setStaleResult(`Released ${data.released} hold${data.released === 1 ? '' : 's'} (${usd(data.releasedMicros)}) without a confirmed cost.${data.skipped ? ` ${data.skipped} changed since review and were left in place.` : ''}`);
      await Promise.all([load(), onReconciled()]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not release stale holds.'); }
    finally { setBusy(''); }
  };
  if (!allowed) return null;
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer font-semibold">Review reserved budget{loaded ? ` · ${total} outstanding` : ''}</summary>
    <p className="my-3 text-text-secondary">Reservations protect work in progress and unconfirmed usage. Reconcile finished runs using their recorded cost, or enter a cost you verified with the provider. Unknown costs are never assumed to be zero.</p>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    <button type="button" className="ui-button" disabled={!!busy} onClick={() => void load().catch(e => setError(e.message))}>Refresh reservations</button>
    {loaded && total > 0 && <section className="mt-3 rounded-lg border border-border p-3 space-y-2" aria-label="Release stale holds">
      <h4 className="font-semibold">Release stale holds</h4>
      <p className="text-text-secondary">Frees holds for runs that finished or were blocked, are older than the age below, and have no saved transport receipts or recorded cost. Runs that can still execute are never released. Released holds are not counted as spend: their cost stays unknown, and each release is logged in the run history.</p>
      <label className="block">Older than (hours)<input className="ui-control w-32 ml-2" type="number" min={1} max={2160} step={1} value={staleHours} disabled={!!busy} onChange={e => { setStaleHours(e.target.value); setStale(null); }} /></label>
      {!stale ? <button type="button" className="ui-button" disabled={!!busy} onClick={() => void previewStale()}>{busy === 'stale' ? 'Checking…' : 'Release stale holds'}</button> :
        stale.count === 0 ? <p>No holds older than {stale.olderThanHours} hours qualify.{' '}<button type="button" className="ui-button" onClick={() => setStale(null)}>Close</button></p> :
        <div role="alertdialog" aria-label="Confirm release" className="space-y-2">
          <p><strong>Release {stale.count} hold{stale.count === 1 ? '' : 's'} totaling {usd(stale.totalMicros)}?</strong> These runs are older than {stale.olderThanHours} hours with no saved transport receipts. Their cost will stay unknown and will not be recorded as spend.{stale.more ? ' More remain; run this again after these are released.' : ''}</p>
          {Object.values(stale.skipped).some(Boolean) && <p className="text-text-secondary">Left in place: {[
            stale.skipped.active && `${stale.skipped.active} can still execute`, stale.skipped.recent && `${stale.skipped.recent} too recent`,
            stale.skipped.receipts && `${stale.skipped.receipts} have receipts`, stale.skipped.recorded_cost && `${stale.skipped.recorded_cost} have a recorded cost to reconcile`,
            stale.skipped.missing && `${stale.skipped.missing} have no run record`].filter(Boolean).join(', ')}.</p>}
          <button type="button" className="ui-button-primary" disabled={!!busy} onClick={() => void releaseStale()}>{busy === 'stale' ? 'Releasing…' : `Release ${stale.count} holds`}</button>{' '}
          <button type="button" className="ui-button" disabled={!!busy} onClick={() => setStale(null)}>Cancel</button>
        </div>}
    </section>}
    {staleResult && <p role="status" className="mt-2">{staleResult}</p>}
    {loaded && !total && <p className="mt-3">No outstanding reservations this month.</p>}
    {total > rows.length && <p>Showing the oldest {rows.length} of {total}; more appear as these are reconciled.</p>}
    <div className="mt-3 space-y-3">{rows.map(row => <article key={row.runId} className="rounded-lg border border-border p-3 space-y-2 break-words">
      <div className="flex flex-wrap justify-between gap-2"><strong>{row.model}</strong><span>{usd(row.reservedMicros)} reserved</span></div>
      <p className="text-text-secondary">{row.provider} · {row.status}{row.failure ? ` · ${row.failure}` : ''} · {new Date(row.createdAt).toLocaleString()}</p>
      <p>Recorded cost: {row.costMicros === null ? 'Unavailable' : usd(row.costMicros)}</p>
      {row.workId && <button type="button" className="ui-button" onClick={() => wm.open('work', {payload:{jobId:row.workId!, ...(row.workRunId ? {runId:row.workRunId} : {})}})}>Open originating work</button>}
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
