'use client';
import { useState } from 'react';
import { useOsCompanies } from './CompaniesModule';
import BrandAssetsPanel from './jobs/BrandAssetsPanel';
import MarketingOverview, { useMarketingGeneration } from './jobs/MarketingOverview';
import { useOpenJob } from './jobs/JobRow';
import WatchesPanel from './content/WatchesPanel';
import RetainedSection from './workspace/RetainedSection';

const VIEWS = [['plan', 'Marketing plan'], ['inboxes', 'Email monitoring'], ['assets', 'Brand assets']] as const;
type View = typeof VIEWS[number][0];

/** What marketing work draws on: each company's plan and brand assets, and the mailboxes Nucleas watches. The jobs themselves are in Work. */
export default function MarketingSetup({ payload }: { payload?: Record<string, string> }) {
    const { companies, error } = useOsCompanies();
    const [companyId, setCompanyId] = useState(payload?.companyId ?? '');
    const [view, setView] = useState<View>(VIEWS.find(([id]) => id === payload?.view)?.[0] ?? 'plan');
    const company = companies?.find(c => c.id === companyId);
    const choose = <p className="text-sm text-text-secondary">Choose a company first.</p>;
    return <div className="touch-comfort space-y-4">
        <div className="flex flex-wrap items-center gap-3">
            <nav className="surface-segments" aria-label="Marketing setup">{VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</nav>
            <select value={companyId} onChange={e => setCompanyId(e.target.value)} className="ui-control" aria-label="Company">
                <option value="">All companies</option>
                {companies?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
        </div>
        {error && <p role="alert" className="text-sm text-red-400">Could not load your companies: {error}</p>}
        <RetainedSection active={view === 'plan'}>{company ? <CompanyPlan key={company.id} companyId={company.id} companyName={company.name} /> : choose}</RetainedSection>
        <RetainedSection active={view === 'inboxes'}><WatchesPanel initialWatchId={payload?.watchId} companyId={companyId || undefined} newWatchBrief={payload?.watchBrief} /></RetainedSection>
        <RetainedSection active={view === 'assets'}>{company ? <BrandAssetsPanel key={company.id} companyId={company.id} companyName={company.name} /> : choose}</RetainedSection>
    </div>;
}

function CompanyPlan({ companyId, companyName }: { companyId: string; companyName: string }) {
    const generation = useMarketingGeneration(companyId, companyName, useOpenJob());
    return <MarketingOverview companyId={companyId} busy={generation.busy} error={generation.error} onGenerate={() => void generation.generate()} />;
}
