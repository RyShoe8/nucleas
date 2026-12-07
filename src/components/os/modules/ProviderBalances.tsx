'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useCallback, useEffect, useState } from 'react';
type Account = { _id: string; name: string; provider: string; currency: 'USD' | 'CNY'; source: 'api' | 'manual' | 'unavailable'; profileIds: string[]; balanceMicros: number | null; thresholdMicros: number | null; checkedAt?: string; error?: string };
type Profile = { _id: string; label: string; provider: string };
const empty = { name: '', provider: 'openrouter', currency: 'USD' as 'USD' | 'CNY', source: 'api' as Account['source'], profileIds: [] as string[], threshold: '', manualBalance: '', managementKey: '' };

/** Providers whose credentials only reach free models: there is no wallet to watch. */
const FREE_PROVIDERS = ['orcarouter', 'custom'];
function unlinkedHint(provider: string) {
  if (provider === 'deepseek') return 'live balance available from your existing key';
  if (provider === 'openrouter') return 'live balance needs an OpenRouter management key';
  return 'no balance API · enter your balance manually to get alerts';
}

export default function ProviderBalances() {
  const [accounts, setAccounts] = useState<Account[]>([]), [profiles, setProfiles] = useState<Profile[]>([]);
  const [loaded, setLoaded] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null), [form, setForm] = useState(empty);
  const load = useCallback(async () => {
    const res = await fetch('/api/os/provider-balances', { cache: 'no-store' }); const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not load balances.');
    setAccounts(data.accounts); setProfiles(data.profiles); setLoaded(true);
  }, []);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);
  const send = async (body: unknown) => {
    setBusy(true); setError('');
    try { const res = await fetch('/api/os/provider-balances', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Could not save.'); await load(); setEditing(null); setForm(empty); window.dispatchEvent(new Event('nucleas:jobs-changed')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Request failed.'); } finally { setBusy(false); }
  };
  const linked = new Set(accounts.flatMap(a => a.profileIds));
  return <section className="space-y-3 border-t border-border pt-4" aria-label="Provider balances">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Provider balances</h3><div className="flex gap-2"><button className="ui-button" disabled={busy} onClick={() => void send({ action: 'refresh' })}>Refresh balances</button><button className="ui-button-primary" onClick={() => { setEditing('new'); setForm(empty); }}>Add provider</button></div></div>
    <p className="text-xs text-text-secondary">Your remaining provider credit, separate from your Nucleas budget. Unknown balances are unavailable, not zero. Configure each provider once using its existing connection.</p>
    <p className="text-xs text-text-secondary">Low-balance alerts notify organization admins in Nucleas and appear in their enabled email summaries. Thresholds are off until you set them. Manual balances expire after 24 hours; live checks run in the background.</p>
    {error && <ErrorMessage className="text-red-400">{error}</ErrorMessage>}
    {!loaded && !error && <p>Loading balances…</p>}
    {accounts.map(a => { const stale = !a.checkedAt || Date.now() - Date.parse(a.checkedAt) > 86400000; const available = !stale && !a.error && a.balanceMicros != null; const fmt = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: a.currency }).format(v / 1e6); return <div key={a._id} className="ui-card flex flex-wrap items-start justify-between gap-3 p-3">
      <div><h4 className="font-semibold">{a.name} <span className="text-xs text-text-secondary">{a.provider}</span></h4><p className="text-xl font-semibold tabular-nums">{available ? fmt(a.balanceMicros!) : 'Unavailable'}</p><p className="text-xs text-text-secondary">{a.source === 'api' ? 'Provider reported' : a.source === 'manual' ? 'Manually entered · not a live balance' : 'No balance source'}{a.checkedAt ? ` · checked ${new Date(a.checkedAt).toLocaleString()}` : ''}</p>{!available && a.balanceMicros != null && <p className="text-xs">Last known: {fmt(a.balanceMicros)}; not used for alerts.</p>}<p className="text-xs">{a.profileIds.length} linked keys · {a.thresholdMicros == null ? 'Low-balance alerts off' : `Notify admins at ${fmt(a.thresholdMicros)} or below`}</p>{a.error && <p className="text-xs text-amber-300">{a.error}</p>}</div>
      <button className="ui-button" onClick={() => { setEditing(a._id); setForm({ name: a.name, provider: a.provider, currency: a.currency, source: a.source, profileIds: a.profileIds, threshold: a.thresholdMicros == null ? '' : String(a.thresholdMicros / 1e6), manualBalance: '', managementKey: '' }); }}>Edit balance & alerts</button>
    </div>; })}
    {loaded && profiles.filter(p => !linked.has(p._id)).map(p => FREE_PROVIDERS.includes(p.provider)
      ? <div key={p._id} className="rounded-lg border border-border p-3 text-sm"><strong>{p.label}</strong><p className="text-text-secondary">Free · no balance to track</p></div>
      : <div key={p._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"><div><strong>{p.label}</strong><p className="text-text-secondary">Unavailable · {unlinkedHint(p.provider)}</p></div><div className="flex gap-2">{p.provider === 'deepseek' && <button className="ui-button-primary" disabled={busy} onClick={() => void send({ name: p.label, provider: 'deepseek', currency: 'USD', source: 'api', profileIds: [p._id], threshold: null })}>Connect live balance</button>}<button className="ui-button" onClick={() => { setEditing('new'); setForm({ ...empty, name: p.label, provider: p.provider, profileIds: [p._id], source: ['openrouter','deepseek'].includes(p.provider) ? 'api' : 'manual' }); }}>Set up balance & alerts</button></div></div>)}
    {editing && <form className="ui-card space-y-3 p-3" onSubmit={e => { e.preventDefault(); void send({ ...(editing !== 'new' ? { id: editing } : {}), ...form, threshold: form.threshold.trim() === '' ? null : Number(form.threshold), manualBalance: form.manualBalance.trim() === '' ? null : Number(form.manualBalance), managementKey: form.managementKey || undefined }); }}>
      <h4 className="font-semibold">{editing === 'new' ? 'Add provider' : 'Edit provider balance'}</h4>
      <label className="block">Account name<input required className="ui-control w-full" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
      <div className="grid gap-3 sm:grid-cols-2"><label>Provider<select className="ui-control w-full" disabled={editing !== 'new'} value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value, profileIds: [], source: ['openrouter','deepseek'].includes(e.target.value) ? 'api' : 'manual' })}>{['openrouter','deepseek','google','openai','anthropic','groq','together','fireworks','custom'].map(p => <option key={p}>{p}</option>)}</select></label><label>Currency<select className="ui-control w-full" disabled={editing !== 'new'} value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value as 'USD' | 'CNY' })}><option>USD</option><option>CNY</option></select></label></div>
      <details><summary className="cursor-pointer text-xs text-text-secondary">Advanced · linked API keys ({form.profileIds.length})</summary><fieldset><legend className="text-sm">Keys sharing this wallet</legend>{profiles.filter(p => p.provider === form.provider).map(p => <label key={p._id} className="flex gap-2 py-1 text-sm"><input type="checkbox" checked={form.profileIds.includes(p._id)} onChange={e => setForm({ ...form, profileIds: e.target.checked ? [...form.profileIds,p._id] : form.profileIds.filter(id => id !== p._id) })} />{p.label}</label>)}</fieldset></details>
      <label className="block">Balance source<select className="ui-control w-full" value={form.source} onChange={e => setForm({ ...form, source: e.target.value as Account['source'] })}>{['openrouter','deepseek'].includes(form.provider) && <option value="api">Provider API</option>}<option value="manual">Enter a verified balance manually</option><option value="unavailable">Unavailable</option></select></label>
      {form.source === 'api' && form.provider === 'openrouter' && <label className="block">OpenRouter management key<input type="password" autoComplete="new-password" className="ui-control w-full" value={form.managementKey} onChange={e => setForm({ ...form, managementKey: e.target.value })} /><span className="text-xs text-text-secondary">Stored encrypted; used only to read account credit. Leave blank to keep the saved key.</span></label>}
      {form.source === 'manual' && <label className="block">Verified balance ({form.currency})<input type="number" step="0.000001" className="ui-control w-full" value={form.manualBalance} onChange={e => setForm({ ...form, manualBalance: e.target.value })} /><span className="text-xs">Leave blank to retain the prior observation without refreshing its date.</span></label>}
      <label className="block">Notify admins at or below ({form.currency})<input type="number" min="0" step="0.01" placeholder="Off — no threshold set" className="ui-control w-full" value={form.threshold} onChange={e => setForm({ ...form, threshold: e.target.value })} /><span className="text-xs text-text-secondary">Leave blank to disable notifications for this account.</span></label>
      <div className="flex gap-2"><button disabled={busy} className="ui-button-primary">Save provider</button><button type="button" className="ui-button" onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
  </section>;
}
