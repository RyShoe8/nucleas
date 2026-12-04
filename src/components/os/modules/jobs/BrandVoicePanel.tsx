'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { hasReviewableVoice } from '@/lib/brandVoice/readiness';

import { useEffect, useState } from 'react';
import type { JobView } from './JobPrimitives';

type Voice = { persona: string; examples: string; status: 'draft' | 'approved'; revision: number; sources: string[] };
const EMPTY: Voice = { persona: '', examples: '', status: 'draft', revision: 0, sources: [] };

export default function BrandVoicePanel({ companyId, onCreated }: { companyId: string; onCreated: (job: JobView) => void }) {
  const [voice, setVoice] = useState<Voice>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  // Bumped when a generated result is accepted in any window, so this panel never keeps an older persona and revision.
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    const onGenerated = () => { setReloadKey((n) => n + 1); setMessage('A new draft was saved from the generated result. Review it, then approve it.'); };
    window.addEventListener('nucleas:voice-generated', onGenerated);
    return () => window.removeEventListener('nucleas:voice-generated', onGenerated);
  }, []);
  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    fetch(`/api/os/brand-voices/${companyId}`, { cache: 'no-store' }).then(async (res) => {
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not load Voice.');
      if (!cancelled) { setVoice(body.voice ?? EMPTY); setLoading(false); setError(''); }
    }).catch((e: Error) => { if (!cancelled) { setError(e.message); setLoading(false); } });
    return () => { cancelled = true; };
  }, [companyId, reloadKey]);

  async function save(status: Voice['status'], generate = false) {
    setBusy(true); setError(''); setMessage('');
    try {
      const res = await fetch(`/api/os/brand-voices/${companyId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ persona: voice.persona, examples: voice.examples, revision: voice.revision, status }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not save Voice.');
      setVoice(body.voice);
      window.dispatchEvent(new Event('nucleas:voice-changed'));
      if (generate) {
        const created = await fetch('/api/os/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ companyId, template: 'brand_voice', config: {} }) });
        const result = await created.json();
        if (!created.ok || !result.job) throw new Error(result.error || 'Could not create Voice job.');
        onCreated(result.job);
        window.dispatchEvent(new Event('nucleas:jobs-changed'));
      } else setMessage(status === 'approved' ? 'Voice approved. Your team will use it for content and social drafts.' : 'Voice draft saved.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Voice request failed.'); }
    finally { setBusy(false); }
  }

  if (!companyId) return <p className="text-sm text-text-secondary">Choose a company to build its Voice.</p>;
  if (loading) return <p className="text-sm text-text-secondary">Loading Voice…</p>;
  return <div className="voice-workbench space-y-5">
    <header className="editor-heading"><div><h2>Brand voice</h2><p>The voice your team uses for articles, reviews, and social posts.</p></div><span className="work-state">{voice.status === 'approved' ? 'Approved' : 'Draft'} · revision {voice.revision}</span></header>
    <label className="block space-y-2"><span className="text-sm font-medium">Voice guidelines</span><textarea aria-label="Brand persona" value={voice.persona} maxLength={20000} onChange={e=>setVoice({...voice,persona:e.target.value,status:'draft'})} placeholder="Generate a persona or write your brand’s voice guidelines here." className="ui-control voice-manuscript w-full resize-y" /></label>
    <details className="editor-disclosure" open={!voice.persona}><summary>Writing samples & generation</summary><div className="space-y-3 pt-4"><p className="text-sm text-text-secondary">Build from the company overview, website, and your own writing. Generation runs only when you request it.</p><label className="block space-y-2"><span className="text-sm font-medium">Brand writing samples</span><textarea aria-label="Brand writing samples" value={voice.examples} maxLength={16000} onChange={e=>setVoice({...voice,examples:e.target.value})} placeholder="Paste your own articles or posts, including source URLs. Third-party emails are sources, not your brand voice." className="ui-control w-full h-40 resize-y" /></label><button type="button" disabled={busy} className={voice.persona ? 'ui-button' : 'ui-button-primary'} onClick={()=>void save(voice.status,true)}>{busy ? 'Saving…' : voice.persona ? 'Generate an updated voice' : 'Generate Voice'}</button></div></details>
    {voice.sources.length>0 && <details className="editor-disclosure"><summary>Sources · {voice.sources.length}</summary><ul className="mt-3 space-y-2 text-sm text-text-secondary">{voice.sources.map((source,i)=><li key={i} className="break-words">{source}</li>)}</ul></details>}
    {error && <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage>}
    {message && <p role="status" className="text-sm text-primary">{message}</p>}
    <footer className="editor-actions">{voice.status !== 'approved' && <button type="button" disabled={busy || !hasReviewableVoice(voice.persona)} className="ui-button-primary" onClick={()=>void save('approved')}>Approve voice for the team</button>}<button type="button" disabled={busy} className={voice.status === 'approved' ? 'ui-button-primary' : 'ui-button'} onClick={()=>void save(voice.status)}>Save changes</button></footer>
  </div>;
}
