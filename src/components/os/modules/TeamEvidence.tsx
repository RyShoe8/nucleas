'use client';
import { TEAM, type TeamRole } from '@/lib/companies/teamRoles';
import type { JobView } from './workspace/workTypes';
type Board = import('@/lib/companies/teamBoard').TeamBoardView;
const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'source'; } };

/** What the team has worked out together so far: the plan it is building and the observations it relies on. */
export function SharedBoard({ board }: { board?: Board }) {
  if (!board || (!board.plan.length && !board.evidence.length)) return null;
  return <details className="rounded-2xl border border-border p-4">
    <summary className="cursor-pointer text-sm font-semibold">Working plan and shared evidence <span className="font-normal text-text-secondary">{board.plan.length} plan point{board.plan.length === 1 ? '' : 's'} · {board.evidence.length} observation{board.evidence.length === 1 ? '' : 's'}</span></summary>
    <p className="mt-2 text-xs text-text-secondary">Built by the team as it works and given to every member with the company context. It never overrides your approved marketing plan or a brief.</p>
    {board.plan.length > 0 && <><h5 className="mt-3 text-[11px] uppercase tracking-wider text-text-secondary">Working plan, newest first</h5>
      <ul className="mt-1 space-y-1.5 text-sm">{board.plan.map((item, index) => <li key={index}><span className="text-text-secondary">{TEAM[item.member]?.name ?? item.member} · {shortDay(item.at)} · </span>{item.point}</li>)}</ul></>}
    {board.evidence.length > 0 && <><h5 className="mt-3 text-[11px] uppercase tracking-wider text-text-secondary">Shared evidence, newest first</h5>
      <ul className="mt-1 space-y-1.5 text-sm">{board.evidence.map((item, index) => <li key={index}>{item.fact} <span className="text-xs text-text-secondary">[{item.status ?? 'unverified'}]</span> <a href={item.url} target="_blank" rel="noreferrer" className="text-xs underline text-text-secondary">{host(item.url)}</a><span className="text-xs text-text-secondary"> · found for {TEAM[item.member]?.name ?? item.member}, {shortDay(item.at)}</span></li>)}</ul></>}
  </details>;
}
type LogEntry = NonNullable<JobView['teamLog']>[number];

/** The team's exchange on one piece of work, as it happens: who asked whom, what an intern read, the facts used, the answer. */
export function LiveExchange({ log, live }: { log: LogEntry[]; live: boolean }) {
  if (!log.length) return live ? <p className="text-sm text-text-secondary">Starting…</p> : null;
  const name = (role?: TeamRole) => (role ? TEAM[role]?.name ?? role : '');
  return <div className="rounded-lg border border-border p-3">
    <h5 className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-text-secondary">{live && <span className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" aria-hidden />}{live ? 'Happening now' : 'How the team got here'}</h5>
    <ol className="mt-2 space-y-2.5 text-sm" aria-live={live ? 'polite' : undefined}>{log.map((entry, index) => <li key={index} className="flex gap-3">
      <time className="w-14 shrink-0 pt-0.5 text-[11px] tabular-nums text-text-secondary" dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</time>
      <div className="min-w-0 flex-1">
        {(entry.kind === 'ask' || entry.kind === 'answer') && <p className="text-xs font-medium">{name(entry.from)}{entry.to ? <span className="text-text-secondary"> → {name(entry.to)}</span> : null}</p>}
        <p className={`whitespace-pre-wrap break-words ${entry.kind === 'ask' || entry.kind === 'answer' ? '' : 'text-text-secondary'}`}>{entry.text}</p>
        {entry.facts?.length ? <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">{entry.facts.map((fact, i) => <li key={i}>{fact}</li>)}</ul> : null}
        {entry.sources?.length ? <p className="mt-1 text-xs text-text-secondary">Pages read: {entry.sources.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer" className="mr-2 underline">{host(url)}</a>)}</p> : null}
      </div>
    </li>)}</ol>
  </div>;
}
