'use client';
import { useState } from 'react';
import type { AttentionItem, AttentionResponse } from '@/lib/attention/types';

/** Answers a request where it is shown. Approving an external action takes a second, explicit tap. */
export default function AttentionAnswer({ item, onAnswered }: { item: AttentionItem; onAnswered: (message: string) => void }) {
  const answer = item.answer;
  const [choices, setChoices] = useState<Record<string, string>>(() => answer?.kind === 'questions' ? Object.fromEntries(answer.questions.filter(q => q.recommended).map(q => [q.id, q.recommended!])) : {});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!answer) return null;
  const send = async (response: AttentionResponse, done: string) => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/os/attention/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: item.id, response }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(data.error || 'Could not answer this request.');
      onAnswered(done);
      window.dispatchEvent(new Event('nucleas:jobs-changed'));
      void window.nucleasDesktop?.attentionChanged?.({ itemId: item.id }).catch(() => {});
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not answer this request.'); setConfirming(false); }
    finally { setBusy(false); }
  };
  const who = item.employeeName;
  return <div className="attention-answer px-4 pb-3 space-y-3">
    {answer.kind === 'questions' && <form className="space-y-3" onSubmit={e => { e.preventDefault();
      const answers = Object.fromEntries(answer.questions.flatMap(q => { const text = (texts[q.id] ?? '').trim(); return choices[q.id] || text ? [[q.id, { ...(choices[q.id] ? { option: choices[q.id] } : {}), ...(text ? { text } : {}) }]] : []; }));
      void send({ kind: 'questions', answers }, `${who} has your answer and is updating the plan.`); }}>
      {answer.questions.map(q => <fieldset key={q.id} className="space-y-2"><legend className="text-sm font-medium">{q.question}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.question}>{q.options.map(o => <button key={o.id} type="button" role="radio" aria-checked={choices[q.id] === o.id} disabled={busy}
          className={`${choices[q.id] === o.id ? "ui-button-primary" : "ui-button"} min-h-11`} onClick={() => setChoices(c => ({ ...c, [q.id]: c[q.id] === o.id ? '' : o.id }))}>{o.label}{q.recommended === o.id ? ' · suggested' : ''}</button>)}</div>
        <input className="ui-control w-full min-h-11" placeholder={`Or tell ${who} in your own words`} aria-label={`Your answer to ${q.question}`} maxLength={1000} disabled={busy} value={texts[q.id] ?? ''} onChange={e => setTexts(t => ({ ...t, [q.id]: e.target.value }))} />
      </fieldset>)}
      <button type="submit" className="ui-button-primary min-h-11" disabled={busy || !answer.questions.some(q => choices[q.id] || (texts[q.id] ?? '').trim())}>{busy ? 'Sending…' : `Send to ${who}`}</button>
    </form>}
    {answer.kind === 'decide' && <div className="flex flex-wrap gap-2">
      {confirming ? <>
        <button type="button" className="ui-button-primary min-h-11" disabled={busy} onClick={() => void send({ kind: 'decide', decision: 'approve' }, 'Approved. The action runs now and its receipt appears in activity.')}>{busy ? 'Approving…' : 'Yes, approve this action'}</button>
        <button type="button" className="ui-button min-h-11" disabled={busy} onClick={() => setConfirming(false)}>Back</button>
      </> : <>
        <button type="button" className="ui-button-primary min-h-11" disabled={busy} onClick={() => setConfirming(true)}>{answer.approveLabel}</button>
        <button type="button" className="ui-button min-h-11" disabled={busy} onClick={() => void send({ kind: 'decide', decision: 'deny' }, 'Denied. Nothing was sent.')}>{answer.denyLabel}</button>
      </>}
    </div>}
    {answer.kind === 'retry' && <button type="button" className="ui-button-primary min-h-11" disabled={busy} onClick={() => void send({ kind: 'retry' }, `${who} is trying once more.`)}>{busy ? 'Starting…' : 'Try once more'}</button>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </div>;
}
