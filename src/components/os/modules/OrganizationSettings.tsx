'use client';
import { useEffect, useState } from 'react';
import ErrorMessage from '@/components/os/errors/ErrorMessage';

type Org = { name: string; domain?: string; isAdmin: boolean };
type Person = { _id: string; name: string; role: 'Administrator' | 'Manager' | 'User'; jobTitle?: string; email?: string; userId?: string };
const ROLE_HELP: Record<Person['role'], string> = { Administrator: 'Everything, including billing and settings', Manager: 'Gives work, approves actions, manages companies', User: 'Sees work and answers what is asked of them' };

async function send(url: string, method: string, body: object) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(d.error || 'Could not save. Try again.');
  return d;
}

/** Organization name and domain. Only the organization's administrator can change them. */
export function OrganizationProfile() {
  const [org, setOrg] = useState<Org | null>(null), [name, setName] = useState(''), [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false), [note, setNote] = useState(''), [error, setError] = useState('');
  useEffect(() => { let live = true; fetch('/api/organization').then(r => r.json()).then((d: Org) => { if (live) { setOrg(d); setName(d.name ?? ''); setDomain(d.domain ?? ''); } }).catch(() => { if (live) setError('Could not load your organization.'); }); return () => { live = false; }; }, []);
  if (!org) return <div className="p-4 sm:p-6">{error ? <ErrorMessage>{error}</ErrorMessage> : <p role="status">Loading…</p>}</div>;
  return <form className="p-4 sm:p-6 space-y-4 max-w-xl" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); setNote(''); try { await send('/api/organization', 'PUT', { name, domain }); setNote('Saved.'); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); } finally { setBusy(false); } }}>
    <div><h2 className="text-lg font-semibold">Organization</h2><p className="text-sm text-text-secondary">How your organization appears to your team and in emails.</p></div>
    <label className="block space-y-1"><span className="text-sm font-medium">Name</span><input className="ui-control w-full min-h-11" value={name} maxLength={100} disabled={!org.isAdmin || busy} onChange={e => setName(e.target.value)} /></label>
    <label className="block space-y-1"><span className="text-sm font-medium">Email domain</span><input className="ui-control w-full min-h-11" value={domain} placeholder="example.com" maxLength={255} disabled={!org.isAdmin || busy} onChange={e => setDomain(e.target.value)} /><small className="text-text-secondary">People with this email domain can be invited without extra checks.</small></label>
    {org.isAdmin ? <button type="submit" className="ui-button-primary min-h-11" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button> : <p className="text-sm text-text-secondary">Only the organization&apos;s administrator can change these.</p>}
    {note && <p role="status" className="text-sm text-text-secondary">{note}</p>}{error && <ErrorMessage>{error}</ErrorMessage>}
  </form>;
}

/** Everyone in the organization, their access level, and inviting someone new. */
export function OrganizationPeople() {
  const [people, setPeople] = useState<Person[] | null>(null), [error, setError] = useState(''), [tick, setTick] = useState(0);
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [role, setRole] = useState<Person['role']>('User'), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  useEffect(() => { let live = true; fetch('/api/employees', { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject()).then((d: Person[]) => { if (live) setPeople(d); }).catch(() => { if (live) setError('Could not load people.'); }); return () => { live = false; }; }, [tick]);
  const invite = async () => {
    setBusy(true); setError(''); setNote('');
    try { await send('/api/employees', 'POST', { name: name.trim(), email: email.trim(), role, weeklyHours: 40, employeeType: 'full-time' }); setNote(`Invitation sent to ${email.trim()}.`); setName(''); setEmail(''); setTick(n => n + 1); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not invite.'); } finally { setBusy(false); }
  };
  return <div className="p-4 sm:p-6 space-y-6 max-w-2xl">
    <div><h2 className="text-lg font-semibold">People</h2><p className="text-sm text-text-secondary">Your human team. AI teammates live in the team spaces.</p></div>
    {error && <ErrorMessage>{error}</ErrorMessage>}
    {!people && !error ? <p role="status">Loading…</p> : <ul className="divide-y divide-border rounded-xl border border-border">{people?.map(p => <li key={p._id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1"><strong className="block truncate">{p.name}</strong><small className="text-text-secondary">{[p.jobTitle, p.email].filter(Boolean).join(' · ')}{!p.userId ? ' · invitation pending' : ''}</small></div>
      <span className="text-sm" title={ROLE_HELP[p.role]}>{p.role}</span>
    </li>)}</ul>}
    <form className="space-y-3 rounded-xl border border-border p-4" onSubmit={e => { e.preventDefault(); void invite(); }}>
      <h3 className="font-medium">Invite someone</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <input className="ui-control min-h-11" placeholder="Name" aria-label="Name" value={name} maxLength={100} onChange={e => setName(e.target.value)} disabled={busy} />
        <input className="ui-control min-h-11" type="email" placeholder="Email" aria-label="Email" value={email} maxLength={200} onChange={e => setEmail(e.target.value)} disabled={busy} />
      </div>
      <fieldset className="space-y-2"><legend className="text-sm font-medium">Access</legend>
        {(Object.keys(ROLE_HELP) as Person['role'][]).map(r => <label key={r} className="flex items-start gap-2 min-h-11 text-sm"><input type="radio" name="role" className="mt-1" checked={role === r} onChange={() => setRole(r)} disabled={busy} /><span><strong>{r}</strong><span className="block text-text-secondary">{ROLE_HELP[r]}</span></span></label>)}
      </fieldset>
      <button type="submit" className="ui-button-primary min-h-11" disabled={busy || !name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())}>{busy ? 'Sending…' : 'Send invitation'}</button>
      {note && <p role="status" className="text-sm text-text-secondary">{note}</p>}
    </form>
  </div>;
}
