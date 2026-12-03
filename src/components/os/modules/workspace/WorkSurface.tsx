'use client';
import { useId, type ReactNode } from 'react';
import RetainedSection from './RetainedSection';
export type WorkSection = 'result' | 'evidence' | 'settings';

/** Shared hierarchy for scheduled work, one-off assignments and ongoing responsibilities. */
export default function WorkSurface({ title, owner, cadence, status, section, onSection, result, evidence, settings, notice, actions, embedded = false }: {
    embedded?: boolean; title: string; owner?: string; cadence: string; status: string;
    section: WorkSection; onSection: (section: WorkSection) => void;
    result: ReactNode; evidence: ReactNode; settings: ReactNode; notice?: ReactNode; actions?: ReactNode;
}) {
    const id = useId();
    return <section className="min-w-0 space-y-4" aria-label={title}>
        <header className="space-y-2">
            {!embedded && <div className="flex flex-wrap items-start justify-between gap-3"><h2 className="min-w-0 flex-1 break-words text-xl font-semibold">{title}</h2>{actions}</div>}
            {!embedded && <p className="text-sm text-text-secondary">{[owner, cadence].filter(Boolean).join(' · ')}</p>}
            {!embedded && <p className="text-sm font-medium" role="status">{status}</p>}
            {embedded && actions}
        </header>
        {notice}
        <nav aria-label="Work details" className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-border bg-background py-1">
            {([['result', 'Work & result'], ['evidence', 'Evidence & history'], ['settings', 'Work settings']] as const).map(([key, label]) => <button key={key} type="button" id={`${id}-${key}-button`} aria-controls={`${id}-${key}`} aria-current={section === key ? 'page' : undefined} onClick={() => onSection(key)} className={`min-h-11 rounded-lg px-3 py-2 text-sm ${section === key ? 'bg-primary/10 font-medium text-primary' : 'text-text-secondary hover:bg-background-card'}`}>{label}</button>)}
        </nav>
        {([['result', result], ['evidence', evidence], ['settings', settings]] as const).map(([key, content]) => <RetainedSection key={key} active={section === key}><div id={`${id}-${key}`} aria-labelledby={`${id}-${key}-button`}>{content}</div></RetainedSection>)}
    </section>;
}
