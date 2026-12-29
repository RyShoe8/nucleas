'use client';
import { useState } from 'react';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { workReliability } from '@/lib/jobs/workReliability';

const duration=(ms:number|null)=>ms===null?'Unavailable':ms<60000?(ms/1000).toFixed(1)+'s':Math.round(ms/60000)+' min';
const cause=(key:string)=>({budget:'Budget',unavailable:'Budget unavailable',organization:'Organization budget',project:'Project budget',work:'Work allowance',unknown_usage:'Unreported usage',credits:'Provider credits',capacity:'Provider capacity',invalid_choice:'Missing or changed option',unsupported_control:'Unsupported control',format:'Invalid reply',human_check:'Human check',unconfirmed_write:'Unconfirmed send',deadline:'Timeout',other:'Other'}[key]??'Other');
type Bench=Awaited<ReturnType<typeof workReliability>>['benchmarks'][number];
type BrowserPilot = NonNullable<NonNullable<Awaited<ReturnType<typeof workReliability>>['rows'][number]['browser']>['pilot']>;
function Pilot({sample}:{sample:BrowserPilot}) {
  const {before,after,change,cost}=sample;
  return <details className="my-3">
    <summary className="cursor-pointer">Same sites and browser · {after.attempts} pilot attempts on {after.sites} sites</summary>
    <p>{before.receipts} receipts in {before.attempts} attempts before release · {after.receipts} in {after.attempts} after release</p>
    <p>{change===null?'No matched comparison yet':(change>0?'+':'')+(change*100).toFixed(1)+' percentage points in confirmed completion'} · Target +20 points</p>
    <p>Browser cost per receipt · {cost===null?'Unavailable':cost?'Same or lower':'Higher'}</p>
    <p>Handoffs per attempt · {before.handoffsPerAttempt?.toFixed(2)??'—'} before · {after.handoffsPerAttempt?.toFixed(2)??'—'} after</p>
    <p>{sample.enough?'Sample size reached. Review the safety record, avoidable handoffs and total costs before expanding.':'Collect 30 matched pilot attempts across at least 5 sites before expanding.'}</p>
    <p>{sample.unmatched} unmatched attempts remain in the overall totals. Worker handoffs include required human checks. Chrome records whether a person intervened.</p>
    {sample.byExecutor.map(row=><p key={row.executor}>{row.executor==='local'?'Local browser':row.executor==='worker'?'Browser worker':'Unknown browser'} · {row.receipts}/{row.attempts} receipts across all pilot sites</p>)}
  </details>;
}
function Outcome({sample,label}:{sample:Bench['live'];label:string}){
  const pct=sample.rate===null?'—':(sample.rate*100).toFixed(1)+'%';
  return <div className="space-y-1 rounded-lg bg-background-elevated p-3 text-xs">
    <p><strong>{label} · {pct}</strong> · {sample.completed} of {sample.resolved} resolved runs completed</p>
    <p>{sample.failed} failed · {sample.rejected} rejected · {sample.progress} research only · {sample.waiting} for review · {sample.running} running</p>
    <p>{sample.reviewed} completed with a review pass or human decision · {sample.human} runs with human decisions</p>
    <p>Median time {sample.medianMs===null?'unavailable':(sample.medianMs/1000).toFixed(1)+'s across '+sample.timed+' runs'} · Cost per completion {sample.perCompletion===null?'unavailable':'$'+(sample.perCompletion/1e6).toFixed(4)}{sample.unknown?' ('+sample.unknown+' incomplete costs)':''}</p>
  </div>;
}
export default function WorkReliabilityReport() {
  const [report, setReport] = useState<Awaited<ReturnType<typeof workReliability>>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rollout, setRollout] = useState('');
  const wm = useWindowManager();
  async function load() {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/ai/budgets/reliability' + (rollout ? '?rollout=' + encodeURIComponent(new Date(rollout).toISOString()) : ''), { cache: 'no-store' });
      if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || 'Could not load work history.');
      setReport(await res.json());
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load report.'); }
    finally { setBusy(false); }
  }
  return <details className="rounded-xl border border-border p-4" onToggle={e => { if (e.currentTarget.open && !report && !busy) void load(); }}>
    <summary className="cursor-pointer font-semibold">Work completion · last 30 days</summary>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">Reading saved work…</p>}
    {report && <><p className="my-3">{report.created} new work requests. Run counts include trials. Credited links use saved submission or verification evidence.</p>
      <label className="block">Compare work before and after release <input type="datetime-local" value={rollout} onChange={e => setRollout(e.target.value)} /></label>
      {!!report.proposals?.length && <details className="my-3">
        <summary className="cursor-pointer">Recurring browser issues · {report.proposals.length} proposed fixes</summary>
        {report.proposals.map(proposal => <section key={proposal.key} className="my-3 space-y-2">
          <strong>{proposal.title}</strong>
          <p>{proposal.impact}</p>
          <details><summary className="cursor-pointer">How to test the fix</summary>
            <p>{proposal.fixture}</p><p>{proposal.expected}</p>
          </details>
          <button className="ui-button" onClick={() => wm.open('assistant', {payload: {
            askId: crypto.randomUUID(), ask: proposal.request,
          }})}>Plan this fix</button>
        </section>)}
      </details>}
      {!!report.operatorRoutes?.length&&<details className="my-3">
        <summary className="cursor-pointer">Completion evidence by tool · 30 days</summary>
        <p>Each tool is counted separately. Evidence means a verified integration result, a recorded post URL, an exported file with technical checks, or a reviewed research result with verified facts. These are internal records.</p>
        {report.operatorRoutes.map(r=><div className="my-3" key={r.method}>
          <b>{r.method}</b> · {r.verified} of {r.attempts} with evidence
          <p>{r.unconfirmed} uncertain · {r.blocked} blocked · {r.awaiting} for review · {r.other} other</p>
          {r.next&&<p>{r.next}</p>}
        </div>)}
      </details>}
      <button className="ui-button" disabled={busy} onClick={() => void load()}>Apply comparison</button>
      {report.comparisonWindow && <p>Equal observation periods from {new Date(report.comparisonWindow.start).toLocaleString()} through {new Date(report.comparisonWindow.end).toLocaleString()}. Release at {new Date(report.comparisonWindow.boundary).toLocaleString()}.</p>}
      {report.unattributedRuns > 0 && <p>{report.unattributedRuns} runs have no matching work record.</p>}
      <section className="my-4 space-y-2">
        <h3 className="font-semibold">Live work by type</h3>
        <p className="text-xs">Trials excluded. Completion is a run status. Check delivery receipts for external results. Costs include failed and rejected runs.</p>
        {report.benchmarks?.map(b=><details key={b.skill} className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer capitalize">{b.skill.replaceAll('_',' ')} · {b.live.completed}/{b.live.resolved} completed · {b.live.failed} failed</summary>
          <div className="mt-2 grid gap-2">
            {b.comparison?<><Outcome sample={b.comparison.before} label="Before"/><Outcome sample={b.comparison.after} label="After"/></>:<Outcome sample={b.live} label="Last 30 days"/>}
            {b.repeated.map(issue=>{
              const example=issue.examples[0];
              const work=report.rows.find(r=>r.jobId===example.jobId);
              const ids=issue.examples.filter(r=>r.jobId===example.jobId).map(r=>r.runId);
              return <div key={issue.reason} className="space-y-2 p-2">
                <b>{issue.reason} · {issue.before===null?issue.count+' failures':issue.before+' before, '+issue.after+' after'}</b>
                <p>{issue.next}</p>
                {work&&<div className="flex flex-wrap gap-2">
                  <button className="ui-button" onClick={()=>wm.open('work',{payload:{companyId:work.companyId,jobId:work.jobId,runId:example.runId}})}>Inspect latest failure</button>
                  <button className="ui-button" onClick={()=>wm.open('assistant',{payload:{companyId:work.companyId,askId:crypto.randomUUID(),
                    ask:'Investigate saved job '+work.jobId+' in company '+work.companyId+'. Inspect failed runs '+ids.join(', ')+'. The suspected category is '+issue.reason+'. Verify the underlying cause from saved evidence. '+issue.next+' Draft an approval-held reusable fix with a failing fixture, negative control and post-release check. No external actions, reruns or changes.'}})}>Propose a fix</button>
                </div>}
              </div>;
            })}
          </div>
        </details>)}
      </section>
      {report.rows.map(row => <details key={row.jobId} className="border-t border-border py-2">
        <summary>{row.title} · {row.completed}/{row.runs} runs completed · {row.failed + row.planningFailures} failed attempts</summary>
        <p>{row.planningFailures} planning failures · {row.failed} failed runs · {row.trialRuns} trial runs · ${(row.failedCostMicros / 1e6).toFixed(2)} recorded on failed runs{row.unknownCosts ? ` · incomplete cost for ${row.unknownCosts}` : ''}</p>
        {(row.recalledLeads > 0 || row.confirmedFacts > 0) && <p>{row.recalledLeads} saved leads supplied across live runs · {row.confirmedFacts} field confirmations recorded</p>}
        {(row.refusals>0 || row.deferred>0) && <p>{row.deferred} waiting for verification · {row.refusals} requests refused before dispatch</p>}
        {Object.keys(row.diagnostics).length>0&&<p>First blocker per run, including recovered runs · {Object.entries(row.diagnostics).map(([key,n])=>cause(key)+' × '+n).join(', ')}</p>}
        {row.browser && <details className="my-2">
          <summary className="cursor-pointer">Directory receipts · {row.browser.after.confirmed} of {row.browser.after.attempts} attempts{report.comparisonWindow?' after release':''}</summary>
          {row.browser.pilot && <Pilot sample={row.browser.pilot}/>}
          {(['before','after'] as const).map(side=>{
            const b=row.browser![side];
            if(!b.attempts)return b.manual?<p key={side}>{b.manual} marked submitted without a receipt</p>:null;
            return <section key={side} className="mt-2">
              <strong>{report.comparisonWindow?(side==='before'?'Before':'After'):'Last 30 days'} · {b.sites} sites</strong>
              <p>{b.confirmed}/{b.attempts} confirmed ({Math.round(b.confirmed/b.attempts*100)}%). {b.unattended} without handoff · {b.assisted} assisted · {b.unattributed} method unknown</p>
              <p>{b.manual} marked submitted without a receipt · {b.pending} awaiting moderation · {b.uncertain} uncertain</p>
              <p>{b.learned} verified picker patterns reused · {b.screens?`${b.agreement}/${b.screens} distinct layouts agreed with the browser's field order`:'No shadow layouts scored'}</p>
              {b.screens>0&&<small>Field order is a diagnostic check. Human-labeled accuracy is measured separately.</small>}
              {b.reasons.length>0&&<p>First recorded obstacle · {b.reasons.map(([key,n])=>cause(key)+' × '+n).join(', ')}</p>}
              {b.elapsed.count>0&&<p>Execution time across {b.elapsed.count} closed attempts · Median {duration(b.elapsed.median)} · 95th percentile {duration(b.elapsed.p95)}</p>}
              {b.humanWait.count>0&&<p>Time awaiting handback across {b.humanWait.count} attempts · Median {duration(b.humanWait.median)} · 95th percentile {duration(b.humanWait.p95)}</p>}
              {b.local>0&&<p>Chrome · {b.local} attempts · {b.localUnsent} without a recorded send · {b.localAssisted} with recorded human input</p>}
              <p>Browser worker · {b.handoffs} handoffs · {b.security} security checks · {b.repeated} additional handoffs in the same attempt</p>
              <p>{b.inspected} visual checks · {b.used} applied · {b.costPerReceipt===null?'Browser cost per receipt unavailable':'$'+(b.costPerReceipt/1e6).toFixed(4)+' browser cost per receipt'} · {b.unknown} incomplete costs</p>
              {b.stalls.length>0&&<p>Actions with no visible change · {b.stalls.map(([name,count])=>name+' × '+count).join(', ')}</p>}
            </section>;
          })}
          <p>Uses started browser attempts and their recorded model costs. A receipt confirms that the directory received the listing. Publication is tracked separately.</p>
        </details>}
        {row.humanDecisions > 0 && <p>{row.humanDecisions} live runs with a recorded human decision</p>}
        {row.queue && <p>Average Rogly admission time · {(row.queue.meanMs / 1000).toFixed(2)} seconds across {row.queue.calls} measured calls</p>}
        {Object.entries(row.blockers).map(([reason,count]) => <p key={reason}>{reason} · {count}</p>)}
        {row.comparison && <div>{(['before','after'] as const).map(side => {
          const c = row.comparison![side];
          return <section key={side} className="my-2">
            <strong>{side === 'before' ? 'Before release' : 'After release'}</strong>
            <p>{c.attempts} live runs started · {c.completed} completed ({c.accepted} accepted by a reviewer) · {c.awaitingReview} awaiting review · {c.researchProgress} research passes · {c.failed} failed · {c.rejected} rejected · {c.running} running</p>
            <p>{c.posted} deliveries recorded as posted · {c.creditedLinks} links credited in period</p>
            <p>${(c.costMicros / 1e6).toFixed(4)} recorded on those runs{c.unknownCosts > 0 && ` · cost incomplete for ${c.unknownCosts}`}</p>
          </section>;
        })}</div>}
        {row.posted > 0 && <p>{row.posted} deliveries recorded as posted</p>}
        {row.uncertain > 0 && <p>{row.uncertain} deliveries awaiting confirmation, including older work</p>}
        {row.researchPasses > 0 && <p>{row.researchPasses} research passes that advanced without delivering a result</p>}
        {row.creditedDestinations > 0 && <p>{row.creditedDestinations} credited link destinations</p>}
        {row.routes.length > 0 && <details className="my-2">
          <summary>Compare model routes for this work</summary>
          <p>Finished live attempts with a recorded route. Each attempt used the evidence available at the time.</p>
          {row.routes.map(route => <div key={route.route} className="border-t border-border py-2">
            <strong>{route.route}</strong>
            {(route.awaitingReview > 0 || route.rejected > 0) && <p>{route.awaitingReview} awaiting review · {route.rejected} rejected</p>}
            {route.passedReview > 0 && !route.unknownCosts && <p>${(route.costMicros / 1e6 / route.passedReview).toFixed(4)} per completed run with a passing review, including the cost of unsuccessful attempts</p>}
            <p>{route.attempts} attempts · {route.passedReview} completed with a passing review · {route.progress} research passes · {route.failed} failed · ${(route.costMicros / 1e6).toFixed(2)} recorded{route.unknownCosts ? ` · cost incomplete for ${route.unknownCosts}` : ''}</p>
          </div>)}
        </details>}
        {(!row.browser?.after.gapSites.length && (row.blockers['Capability gap'] > 0 || row.failed+row.planningFailures>=2)) && <button className="ui-button" onClick={() => wm.open('assistant', { payload: {
          companyId: row.companyId, askId: crypto.randomUUID(),
          ask: `Inspect saved Nucleas work ${row.jobId} for company ${row.companyId}. Recurring controls across sites: ${row.browser?.after.gapSites.map(g=>cause(g.key)+' on '+g.count+' sites').join(', ')||'unknown'}. Determine whether a reusable capability is missing. Group equivalent examples into one proposal using sanitized test fixtures. If confirmed, prepare an approval-held Building plan for Nucleas with a reproducible case, permissions, success checks and a way to resume this work. Do not execute the job or repeat an external submission.`,
        } })}>Investigate & propose a fix</button>}
        <button className="ui-button" onClick={() => wm.open('work', {payload:{companyId:row.companyId,jobId:row.jobId}})}>Inspect work</button>
      </details>)}</>}
    {(report || error) && <button className="ui-button" disabled={busy} onClick={() => void load()}>Refresh report</button>}
  </details>;
}
