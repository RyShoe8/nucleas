'use client';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import RetainedSection from './RetainedSection';
export type WorkSection = 'result' | 'evidence' | 'settings';

export type WorkStatus = { name: string; tone: 'quiet' | 'working' | 'attention' | 'done' };

/**
 * The one layout for a piece of work: where it stands in a sentence, the next step and the result, a conversation with
 * its teammate, then a single closed Details section for history, evidence, costs and settings.
 */
export default function WorkSurface({ title, company, owner, onOwner, cadence, status, sentence, progress, section, onSection, result, chat, evidence, settings, notice, actions, embedded = false }: {
    embedded?: boolean; title: string; company?: string; owner?: string; /** Opens the owner's desk. */ onOwner?: () => void; cadence: string;
    status: WorkStatus; sentence?: string; progress?: { completed: number; target: number; label: string };
    section: WorkSection; onSection: (section: WorkSection) => void;
    result: ReactNode; chat?: ReactNode; evidence: ReactNode; settings: ReactNode; notice?: ReactNode; actions?: ReactNode;
}) {
    const id = useId();
    const details = useRef<HTMLElement>(null);
    const open = section !== 'result';
    // A link inside the result ("Details of this run") opens the section lower down, so bring it into view.
    const wasOpen = useRef(open);
    useEffect(() => {
        if (open && !wasOpen.current) details.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        wasOpen.current = open;
    }, [open]);
    return <section className="min-w-0 space-y-5" aria-label={title}>
        <header className="work-detail-heading">
            {!embedded && <div className="min-w-0 flex-1 basis-40"><h2 className="break-words">{title}</h2>
                <p>{company}{company && ' · '}{owner && (onOwner ? <button type="button" className="underline underline-offset-2 hover:text-text-primary" onClick={onOwner}>{owner}’s desk</button> : owner)}{owner && ' · '}{cadence}</p></div>}
            <span className="work-state" data-tone={status.tone}>{status.name}</span>
            {sentence && <p className="work-sentence" role="status">{sentence}</p>}
            {progress && <div className="work-goal"><div role="progressbar" aria-label="Progress toward the goal" aria-valuemin={0} aria-valuemax={progress.target} aria-valuenow={Math.min(progress.completed, progress.target)}><i style={{ width: `${Math.min(100, progress.completed / progress.target * 100)}%` }} /></div><span>{progress.label}</span></div>}
        </header>
        {notice}
        <div className="work-result" id={`${id}-result`}>{result}</div>
        {chat}
        <section ref={details} className="work-details" aria-label="Details">
            <button type="button" className="work-details-toggle" aria-expanded={open} aria-controls={`${id}-details`} onClick={() => onSection(open ? 'result' : 'evidence')}>
                <span aria-hidden>{open ? '▾' : '▸'}</span><strong>Details</strong><small>History, evidence, costs and settings</small>
            </button>
            <div id={`${id}-details`} hidden={!open} className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2"><nav className="surface-segments" aria-label="Details">{([['evidence', 'History & evidence'], ['settings', 'Settings']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={section === key} onClick={() => onSection(key)}>{label}</button>)}</nav>{actions}</div>
                <RetainedSection active={section === 'evidence'}>{evidence}</RetainedSection>
                <RetainedSection active={section === 'settings'}>{settings}</RetainedSection>
            </div>
        </section>
    </section>;
}
