'use client';
import { use, useEffect, useState } from 'react';

type Grant = { _id: string; site: string; prefix: string; expiresAt: string; revokedAt?: string };
export default function ReportingAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [site, setSite] = useState('');
  const [grants, setGrants] = useState<Grant[]>([]);
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState('');
  const endpoint = `/api/os/companies/${encodeURIComponent(id)}/reporting-access`;
  async function load() {
    const response = await fetch(endpoint, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Unable to load access');
    setGrants(data.grants);
  }
  useEffect(() => { setOrigin(window.location.origin); load().catch(error => setMessage(error.message)); }, [endpoint]); // eslint-disable-line react-hooks/exhaustive-deps
  async function change(method: 'POST' | 'DELETE', body: object) {
    setBusy(true); setMessage(''); setToken('');
    try {
      const response = await fetch(endpoint, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Unable to update access');
      if (data.token) setToken(data.token);
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to update access'); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto my-12 max-w-3xl space-y-6 px-6 text-text-primary">
    <h1 className="text-2xl font-semibold">Website reporting access</h1>
    <p>Create a read-only credential for this company’s website. It shares traffic and search totals from Nucleas, with no provider credentials, customer records, or financial data.</p>
    <form className="ui-card space-y-3 p-5" onSubmit={event => { event.preventDefault(); void change('POST', { site }); }}>
      <label className="block">Company website <input className="mt-2 block w-full rounded border border-border bg-background-card p-3" required value={site} onChange={event => setSite(event.target.value)} placeholder="example.com" /></label>{' '}
      <button className="ui-button-primary" disabled={busy}>Create credential</button>
    </form>
    {message && <p role="alert">{message}</p>}
    {token && <section className="ui-card space-y-3 p-5"><h2 className="font-semibold">Copy this credential now</h2><p>It is shown once. Save it as NUCLEAS_REPORTING_TOKEN in the website’s server environment.</p><textarea className="w-full rounded border border-border bg-background-card p-3" readOnly aria-label="New reporting credential" value={token} /><button className="ui-button" onClick={() => navigator.clipboard.writeText(token).catch(() => setMessage('Select and copy the credential manually.'))}>Copy credential</button>{' '}<button className="ui-button" onClick={() => setToken('')}>Hide</button></section>}
    <section className="ui-card space-y-3 p-5">
      <h2 className="font-semibold">Website configuration</h2>
      <p>Only two server environment variables are needed: NUCLEAS_API_URL and NUCLEAS_REPORTING_TOKEN. The credential identifies the company and website.</p>
      <label className="block">NUCLEAS_API_URL<input className="mt-2 block w-full rounded border border-border bg-background-card p-3" readOnly value={origin} /></label>
      <button className="ui-button" disabled={!origin} onClick={() => navigator.clipboard.writeText(origin).catch(() => setMessage('Select and copy the API URL manually.'))}>Copy API URL</button>
      <p>Use this HTTPS origin as shown, without adding an API path.</p>
    </section>
    <h2 className="text-lg font-semibold">Issued credentials</h2>
    <ul className="space-y-3">{grants.map(grant => <li className="ui-card flex flex-wrap items-center justify-between gap-3 p-4" key={grant._id}>{grant.site} · {grant.prefix}… · Expires {new Date(grant.expiresAt).toLocaleDateString()} {grant.revokedAt ? '· Revoked' : <button className="ui-button" disabled={busy} onClick={() => void change('DELETE', { id: grant._id })}>Revoke</button>}</li>)}</ul>
    <p>Credentials expire after one year. Create a replacement, update the website, then revoke the old credential.</p>
  </main>;
}
