'use client';
import { visibleInterval } from '@/lib/os/visibleInterval';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOsCompanies } from './CompaniesModule';
import { jobIsBusy, type JobView } from './jobs/JobPrimitives';
import WorkBoard from './jobs/WorkBoard';
import MarketingOverview, { useMarketingGeneration } from './jobs/MarketingOverview';
import BrandAssetsPanel from './jobs/BrandAssetsPanel';
import WatchesPanel from './content/WatchesPanel';
import GiveWork from './workspace/GiveWork';
import { useOpenJob } from './jobs/JobRow';
import RunningNow, { isRunningJob } from './jobs/RunningNow';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { activityFor, useActivity } from './jobs/ActivityList';
import ActionMenu from '@/components/ui/ActionMenu';

/**
 * Jobs: non-code work Nucleas designs and runs for each company. The Marketing and Content windows
 * are this view filtered to their categories.
 */
export default function JobsModule({ categories, title = 'Jobs', initialCompanyId, initialKind, initialView, initialWatchId, initialWatchBrief, embedded = false }: { categories?: string[]; title?: string; initialCompanyId?: string; initialKind?: string; initialView?: string; initialWatchId?: string; /** Open Inboxes with a new rule filled from a request understood elsewhere. */ initialWatchBrief?: string; embedded?: boolean }) {
    const { companies: osCompanies } = useOsCompanies();
    const [jobs, setJobs] = useState<JobView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [company, setCompany] = useState(initialCompanyId ?? 'all');
    // Marketing only: the company's Marketing plan, shown instead of the jobs.
    const [showOverview, setShowOverview] = useState(initialKind === 'marketing_plan');
    const [showAssets, setShowAssets] = useState(false);
    // Marketing only: the mailboxes and watches that feed its inbox jobs.
    const [showInboxes, setShowInboxes] = useState(initialView === 'inboxes' || Boolean(initialWatchBrief));
    // A request understood as an inbox rule or digest opens a new rule already filled in.
    const [watchBrief, setWatchBrief] = useState<string | null>(initialWatchBrief ?? null);
    const wm = useWindowManager();
    const openJob = useOpenJob();
    const [open, setOpen] = useState<string | null>(null);
    const marketing = title === 'Marketing';
    const [creating, setCreating] = useState(Boolean(initialCompanyId && initialKind && initialKind !== 'marketing_plan'));
    const [linkBuilding, setLinkBuilding] = useState(initialKind === 'link_building');
    const [reloadKey, setReloadKey] = useState(0);
    const reload = useCallback(() => setReloadKey((k) => k + 1), []);

    useEffect(() => {
        const refreshVisible = () => {
            if (document.visibilityState === 'visible') reload();
        };
        window.addEventListener('nucleas:jobs-changed', reload);
        window.addEventListener('focus', refreshVisible);
        document.addEventListener('visibilitychange', refreshVisible);
        return () => {
            window.removeEventListener('nucleas:jobs-changed', reload);
            window.removeEventListener('focus', refreshVisible);
            document.removeEventListener('visibilitychange', refreshVisible);
        };
    }, [reload]);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const res = await fetch('/api/os/jobs', { cache: 'no-store' });
            const body = (await res.json().catch(() => ({}))) as { jobs?: JobView[]; error?: string };
            if (cancelled) return;
            if (!res.ok) setError(body.error ?? `Failed (${res.status})`);
            else {
                setJobs(body.jobs ?? []);
                setError(null);
            }
        })().catch(() => {
            if (!cancelled) setError('Could not refresh jobs. Retrying shortly.');
        });
        return () => {
            cancelled = true;
        };
    }, [reloadKey]);

    // Watches and articles run outside of jobs; they are shown here too, so this is one live view of everything.
    const activity = useActivity(reloadKey);

    // Other teammates can handle review cards even when no worker is running.
    // Keep the shared list fresh while idle too, and refresh immediately on return.
    const busy = (jobs?.some(jobIsBusy) ?? false) || Boolean(activity?.busy);
    useEffect(() => {
        const stopPolling = visibleInterval(() => {
            if (document.visibilityState === 'visible') reload();
        }, busy ? 5000 : 15_000);
        return stopPolling;
    }, [busy, reload]);

    const inView = useMemo(
        () => (jobs ?? []).filter((j) => (!categories || (j.design ? categories.includes(j.design.category) : true)) && (company === 'all' || j.companyId === company)),
        [jobs, categories, company]
    );
    // The Work view pins everything running to its bottom, whichever company is selected, so nothing running is ever out of sight.
    const workView = !categories && title === 'Jobs';
    const runningJobs = useMemo(() => (workView ? (jobs ?? []).filter(isRunningJob) : []), [workView, jobs]);
    const companies = useMemo(() => {
        const all = new Map((jobs ?? []).map((j) => [j.companyId, j.companyName]));
        for (const item of osCompanies ?? []) all.set(item.id, item.name);
        return [...all.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    }, [jobs, osCompanies]);
    const created = (j: JobView) => {
        setJobs((list) => [j, ...(list ?? []).filter((x) => x.id !== j.id)]);
        setOpen(j.id);
        setCreating(false);
        openJob(j);
    };
    const stopCreating = () => { setCreating(false); setLinkBuilding(false); };
    const companyName = companies.find(([id]) => id === company)?.[1] ?? 'this company';
    const { busy: planBusy, error: planError, generate: generatePlan } = useMarketingGeneration(company, companyName, (job) => {
        created(job); setShowOverview(false);
    });
    if (error && !jobs) return <div className="p-4 text-sm text-red-400">{error}</div>;
    if (!jobs) return <div className="p-4 text-sm text-text-secondary">Loading…</div>;

    return (
        <div className={`touch-comfort ${embedded ? "" : "h-full min-h-0"} flex flex-col text-text-primary`}>
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border">
                <select value={company} onChange={(e) => setCompany(e.target.value)} className="ui-control" aria-label="Company">
                    <option value="all">All companies</option>
                    {companies.map(([id, name]) => (
                        <option key={id} value={id}>
                            {name}
                        </option>
                    ))}
                </select>
                <span className="flex-1" />
                {busy ? <span className="text-[11px] text-sky-400">Working…</span> : null}
                {marketing && (showOverview || showInboxes || showAssets) ? <button type="button" className="ui-button" onClick={() => { setShowOverview(false); setShowInboxes(false); setShowAssets(false); }}>Back to marketing jobs</button> : null}
                {marketing ? <ActionMenu align="right" trigger={({ toggle, isOpen }) => <button type="button" className="ui-button" aria-haspopup="menu" aria-expanded={isOpen} onClick={toggle}>Setup</button>} items={[
                    { label: 'Marketing plan', disabled: company === 'all', onClick: () => { setShowOverview(true); setShowInboxes(false); setShowAssets(false); } },
                    { label: 'Email monitoring', onClick: () => { setShowInboxes(true); setShowOverview(false); setShowAssets(false); } },
                    { label: 'Brand assets', disabled: company === 'all', onClick: () => { setShowAssets(true); setShowOverview(false); setShowInboxes(false); } },
                ]} /> : null}
                {!creating || (marketing && company === 'all') ? <button type="button" disabled={marketing && company === 'all'} onClick={() => { setCreating(true); setShowOverview(false); setShowInboxes(false); setShowAssets(false); }} className="ui-button-primary">
                    Give work
                </button> : null}
            </div>

            {showOverview && title === 'Marketing' && company !== 'all' ? (
                <div className={`${embedded ? "" : "min-h-0 flex-1 overflow-y-auto"} p-3`}>
                    <MarketingOverview key={company} companyId={company} busy={planBusy} error={planError} onGenerate={() => void generatePlan()} />
                </div>
            ) : null}

            {showInboxes && title === 'Marketing' ? (
                <div className={embedded ? "min-w-0" : "min-h-0 flex-1 overflow-y-auto"}>
                    <WatchesPanel key={watchBrief ?? 'inboxes'} initialWatchId={initialWatchId} companyId={company === 'all' ? undefined : company} newWatchBrief={watchBrief ?? undefined} />
                </div>
            ) : null}

            {showAssets && title === 'Marketing' && company !== 'all' ? (
                <div className={`${embedded ? "" : "min-h-0 flex-1 overflow-y-auto"} p-3`}>
                    <BrandAssetsPanel key={company} companyId={company} companyName={companies.find(([id]) => id === company)?.[1] ?? 'Company'} />
                </div>
            ) : null}

            <div className={`${embedded ? "" : "min-h-0 flex-1 overflow-y-auto"} p-3 space-y-4 ${(showAssets && title === 'Marketing' && company !== 'all') || (showOverview && title === 'Marketing' && company !== 'all') || (showInboxes && title === 'Marketing') ? 'hidden' : ''}`}>
                {marketing && company === 'all' ? <p className="text-xs text-text-secondary">Choose a company to give Marketing work.</p> : null}
                {creating && !(marketing && company === 'all') ? (
                    <GiveWork
                        key={`${company}-${linkBuilding}`}
                        companyId={company === 'all' ? initialCompanyId : company}
                        companyName={company === 'all' ? undefined : companyName}
                        initialKind={linkBuilding ? 'link_building' : undefined}
                        onCancel={stopCreating}
                        onCreated={(id, job) => {
                            stopCreating();
                            if (job) return created(job);
                            setOpen(id);
                            reload();
                            wm.open('job', { payload: { jobId: id } });
                        }}
                        onInboxWatch={marketing ? (brief) => { stopCreating(); setWatchBrief(brief); setShowAssets(false); setShowOverview(false); setShowInboxes(true); } : undefined}
                    />
                ) : null}
                {inView.length === 0 && !creating && !marketing && !(['you', 'working', 'set', 'failed'] as const).some((g) => activityFor(activity, g, company, categories).length) ? (
                    <p className="text-sm text-text-secondary">
                        No {title === 'Jobs' ? '' : `${title.toLowerCase()} `}work yet. Press Give work and say what you want, or ask Nucleas (&ldquo;every day, …&rdquo;, &ldquo;research … and add it to …&rdquo;).
                    </p>
                ) : null}
                <WorkBoard
                    jobs={inView}
                    activity={(activity?.items ?? []).filter((item) => item.group !== 'working' && (!categories || categories.includes(item.category)) && (company === 'all' || item.companyId === company))}
                    names={new Map(companies)}
                    selected={company}
                    createdId={open}
                />
                {workView ? <RunningNow jobs={runningJobs} items={activityFor(activity, 'working', 'all')} /> : null}
            </div>
        </div>
    );
}
