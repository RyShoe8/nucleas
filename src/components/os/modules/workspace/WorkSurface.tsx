'use client';
import { useId, type ReactNode } from 'react';
import SurfaceMenu from '../../shell/SurfaceMenu';
import RetainedSection from './RetainedSection';
export type WorkSection = 'result' | 'evidence' | 'settings';

/** Shared hierarchy for scheduled work, one-off assignments and ongoing responsibilities. */
export default function WorkSurface({ title, owner, cadence, status, section, onSection, result, evidence, settings, notice, actions, embedded = false }: {
    embedded?: boolean; title: string; owner?: string; cadence: string; status: string;
    section: WorkSection; onSection: (section: WorkSection) => void;
    result: ReactNode; evidence: ReactNode; settings: ReactNode; notice?: ReactNode; actions?: ReactNode;
}) {
    const id = useId();
    const reviewingApproach = status === 'Review the approach';
    const openApproach = () => {
        onSection('result');
        requestAnimationFrame(() => document.getElementById(id + '-result')?.focus());
    };
    return <section className="min-w-0 space-y-4" aria-label={title}>
        <header className="work-detail-heading">
            {!embedded && <><div className="min-w-0 flex-1"><h2 className="break-words">{title}</h2><p>{[owner, cadence].filter(Boolean).join(' · ')}</p></div>{reviewingApproach ? <button type="button" className="ui-button-primary" aria-controls={id + '-result'} onClick={openApproach}>{status}</button> : <span className="work-state" role="status">{status}</span>}</>}
            {section !== 'result' && <button type="button" className="ui-button" onClick={() => onSection('result')}>← Result</button>}
            <SurfaceMenu label="Work options" items={[
                { id: 'evidence', label: 'Evidence & history', icon: 'evidence', onSelect: () => onSection('evidence') },
                { id: 'settings', label: 'Settings', icon: 'settings', onSelect: () => onSection('settings') },
            ]}>More ▾</SurfaceMenu>
            {actions}
        </header>
        {notice}
        {([['result', result], ['evidence', evidence], ['settings', settings]] as const).map(([key, content]) => <RetainedSection key={key} active={section === key}><div className="work-result" id={`${id}-${key}`} tabIndex={-1} aria-label={key === 'evidence' ? 'Evidence & history' : key === 'settings' ? 'Settings' : 'Result'}>{content}</div></RetainedSection>)}
    </section>;
}
