'use client';
import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import RetainedSection from './RetainedSection';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import MarketingOverview, { useMarketingGeneration } from '../jobs/MarketingOverview';
import { libraryCollection } from '@/lib/os/workspaceRoutes';
const About = dynamic(() => import('../CompanyAbout'));
const Records = dynamic(() => import('./LibraryRecords'));
const Voice = dynamic(() => import('../BrandVoiceModule'));
const Content = dynamic(() => import('../ContentModule'));
export default function CompanyLibrary({ companyId, companyName, initialView = 'plan', onViewChange, knowledge, onWork, canManage }: { companyId: string; companyName: string; initialView?: string; onViewChange?: (view: string) => void; knowledge?: ReactNode; onWork?: (jobId: string) => void; canManage?: boolean }) {
    const [localView, setLocalView] = useState(initialView);
    const view = libraryCollection(onViewChange ? initialView : localView);
    const wm = useWindowManager();
    const generation = useMarketingGeneration(companyId, companyName, job => {
        if (onWork) onWork(job.id); else wm.open('work', { payload: { companyId, companyName, jobId: job.id } });
    });
    const setView = (value: string) => { setLocalView(value); onViewChange?.(value); };
    const views = [['about', 'Company knowledge'], ['plan', 'Marketing overview'], ['voice', 'Brand voice'], ['content', 'Content'], ['resources', 'Files & research']];
    return <section className="space-y-4"><div><h2 className="text-lg font-semibold">Library</h2><p className="text-sm text-text-secondary">The approved strategy, voice, and content your team works from.</p></div>
        <label className="block text-sm sm:hidden">Library collection<select aria-label="Library collection" className="ui-control mt-1 w-full" value={view} onChange={e => setView(e.target.value)}>{views.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><div className="hidden flex-wrap gap-2 sm:flex">{views.map(([key, label]) => <button key={key} aria-pressed={view === key} className={view === key ? 'ui-button-primary' : 'ui-button'} onClick={() => setView(key)}>{label}</button>)}</div>
        <RetainedSection active={view === 'plan'}><MarketingOverview companyId={companyId} busy={generation.busy} error={generation.error} onGenerate={() => void generation.generate()} canManage={canManage} /></RetainedSection>
        <RetainedSection active={view === 'voice'}><Voice embedded windowId={`library-${companyId}`} moduleId="brand-voice" payload={{ companyId, companyName }} /></RetainedSection>
        <RetainedSection active={view === 'content'}><Content embedded initialCompanyId={companyId} /></RetainedSection>
        <RetainedSection active={view === 'about'}>{knowledge ?? <About companyId={companyId} companyName={companyName} />}</RetainedSection>
        <RetainedSection active={view === 'resources'}><Records key={companyId} companyId={companyId} /></RetainedSection>
    </section>;
}
