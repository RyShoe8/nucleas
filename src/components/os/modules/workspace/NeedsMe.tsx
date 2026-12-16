'use client';
import PushToggle from '@/components/os/native/PushToggle';
import { roleMatches } from '@/lib/os/shellNav';
import SurfaceIcon from '../../shell/SurfaceIcon';
import SnoozeAttention from './SnoozeAttention';
import AttentionAnswer from './AttentionAnswer';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useCallback, useEffect, useState } from 'react';
import { ATTENTION_CHANGE_EVENTS, DIGEST_LABELS, DIGEST_MINUTES, type AttentionItem, type DigestMinutes } from '@/lib/attention/types';
import { visibleInterval } from '@/lib/os/visibleInterval';
/** changedAt: when work was last changed here, keyed job:<id> or responsibility:<id>. Its items hide at once until a list
 *  fetched after that change says whether they still need you; the server list can take a few seconds to rebuild. */
export default function NeedsMe({companyId,query='',role,assignedMemberId,changedAt={},onOpen}:{companyId?:string;query?:string;role?:string;assignedMemberId?:string;changedAt?:Record<string,number>;onOpen:(item:AttentionItem)=>void}) {
  const [items, setItems] = useState<AttentionItem[]>([]), [interval, setInterval] = useState<DigestMinutes>(0), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const [sound,setSound] = useState(true);
  const [loaded, setLoaded] = useState(false), [fetchedAt, setFetchedAt] = useState(0), [notice, setNotice] = useState('');
  const load = useCallback(async (signal: AbortSignal) => {
    const started = Date.now();
    try { const response = await fetch('/api/os/attention', { signal }); if (!response.ok) throw Error('Could not load your review requests.'); const data = await response.json(); if (!signal.aborted) { setItems(data.items); setFetchedAt(started); setLoaded(true); setInterval(data.intervalMinutes); setSound(data.soundEnabled!==false); setError(''); } } catch (e) { if (!signal.aborted) setError(e instanceof Error ? e.message : 'Could not load notifications.'); }
  }, []);
  useEffect(() => {
    let c: AbortController;
    const refresh = () => { c?.abort(); c = new AbortController(); void load(c.signal); };
    refresh();
    const stop = visibleInterval(refresh, 60_000);
    const dismissed = (event: Event) => {
      const change = (event as CustomEvent<{ jobId: string; dismissed: boolean }>).detail;
      if (!change || typeof change.jobId !== 'string') return;
      if (change.dismissed) setItems(old => old.filter(item => item.payload.jobId !== change.jobId));
      void refresh();
    };
    window.addEventListener('nucleas:attention-dismissed', dismissed);
    ATTENTION_CHANGE_EVENTS.forEach(event => window.addEventListener(event, refresh));
    window.addEventListener('focus', refresh);
    return () => { stop(); c.abort(); ATTENTION_CHANGE_EVENTS.forEach(event => window.removeEventListener(event, refresh)); window.removeEventListener('focus', refresh); window.removeEventListener('nucleas:attention-dismissed', dismissed); };
  }, [load]);
  const pending=(i:AttentionItem)=>[i.payload.jobId&&`job:${i.payload.jobId}`,i.payload.responsibilityId&&`responsibility:${i.payload.responsibilityId}`].some(k=>k&&(changedAt[k]??0)>fetchedAt);
  const visible=items.filter(i=>!pending(i)&&(!companyId||i.companyId===companyId)&&roleMatches(role,i.payload.role)&&(!assignedMemberId||i.payload.assignedMemberId===assignedMemberId)&&`${i.title} ${i.companyName} ${i.employeeName} ${i.detail}`.toLowerCase().includes(query.toLowerCase()));
  const [picked, setPicked] = useState<string>();
  const current = visible.find(i => i.id === picked) ?? visible[0];
  const groups=[...new Set(visible.map(i=>i.companyId))].map(id=>({id,name:visible.find(i=>i.companyId===id)!.companyName,items:visible.filter(i=>i.companyId===id)}));
  return <div className="space-y-4"><p className="attention-intro">{visible.length ? `${visible.length} ${visible.length === 1 ? 'decision' : 'decisions'} waiting for you. ` : 'Your personal review queue.'}</p>{error && <ErrorMessage>{error}</ErrorMessage>}{notice && <p role="status" className="text-sm text-text-secondary">{notice}</p>}
    {!loaded && !error ? <p role="status">Loading your requests…</p> : !visible.length && !error ? <div className="attention-empty"><span className="surface-icon"><SurfaceIcon name="result" /></span><strong>You’re all caught up</strong><p>New decisions will appear here when the team needs you.</p></div> : current && <section className="space-y-3" aria-label="Current decision">
      {visible.length > 1 && <label className="block text-sm">Review request<select className="ui-control ml-2 max-w-full" value={current.id} onChange={e => setPicked(e.target.value)}>
        {groups.map(group => <optgroup key={group.id} label={group.name}>{group.items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</optgroup>)}
      </select></label>}
      <article key={current.id} className="space-y-3 rounded-xl border border-border bg-background-card p-4">
        <p className="text-xs text-text-secondary">{[current.companyName, current.employeeName].filter(Boolean).join(' · ')}</p>
        <h3 className="text-lg font-semibold">{current.title}</h3><p className="text-sm">{current.detail}</p>
        <AttentionAnswer item={current} onAnswered={message => { setItems(old => old.filter(i => i.id !== current.id)); setPicked(undefined); setNotice(message); }} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={current.answer ? 'ui-button' : 'ui-button-primary'} onClick={() => onOpen(current)}>{current.answer ? 'Details' : 'Review request'}</button>
          <SnoozeAttention itemId={current.id} onSnoozed={() => { setItems(old => old.filter(i => i.id !== current.id)); setPicked(undefined); }} />
        </div>
      </article>
    </section>}
    <details className="rounded-xl border border-border p-3"><summary className="cursor-pointer text-sm">Notification preferences</summary><PushToggle />
    <label className="flex items-center gap-2 py-2 text-sm">
      <input type="checkbox" checked={sound} disabled={saving||!loaded} onChange={async e=>{
        const enabled=e.target.checked;
        setSaving(true);
        try {
          const response=await fetch('/api/os/attention',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({soundEnabled:enabled})});
          if(!response.ok)throw Error();
          setSound(enabled);setError('');
        } catch {setError('Could not save your notification sound. Try again.');}
        finally {setSaving(false);}
      }}/>Notification sound
    </label>
    <label className="block text-sm">Email summary<select aria-label="Email summary frequency" disabled={saving} value={interval} className="ui-control ml-3" onChange={async e => { const minutes = Number(e.target.value) as DigestMinutes; setSaving(true); try { const r = await fetch('/api/os/attention', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intervalMinutes: minutes }) }); if (!r.ok) throw Error('Could not save email settings.'); setInterval(minutes); setError(''); } catch (e) { setError((e as Error).message); } finally { setSaving(false); } }}>{DIGEST_MINUTES.map(m => <option key={m} value={m}>{DIGEST_LABELS[m]}</option>)}</select></label>
    <p className="text-xs text-text-secondary">A complete summary of items still waiting for you, with direct links. Empty summaries are never sent. Deliveries run within five minutes of your chosen interval.</p>
    </details>
  </div>;
}
