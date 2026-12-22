'use client';
import ErrorMessage from '@/components/os/errors/ErrorMessage';
import { useEffect, useState } from 'react';
import type { JobSchedule } from '@/lib/jobs/schema';
import { EMPTY_SUBMISSION_CONTACT, SubmissionContactFields } from '../jobs/SubmissionContactEditor';
import type { JobView } from '../jobs/JobPrimitives';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** What link building needs before it can start: the inbox for replies, and which site when a company has several. */
export default function LinkBuildingSetup({ companyId, suggested, draftTurnId, level, onCreated, onBack }: {
    companyId: string;
    /** The schedule Nucleas read in the request, when it said one. */
    suggested?: JobSchedule;
    draftTurnId?: string;
    level?: string;
    onCreated: (job: JobView) => void;
    onBack: () => void;
}) {
    const [projects, setProjects] = useState<{ projectId: string; projectName: string }[] | null>(null);
    const [projectId, setProjectId] = useState('');
    const [frequency, setFrequency] = useState<'daily' | 'weekly' | 'monthly'>(suggested?.kind === 'weekly' || suggested?.kind === 'monthly' ? suggested.kind : 'daily');
    const [time, setTime] = useState(suggested?.time ?? '09:00');
    const [weekday, setWeekday] = useState(suggested?.weekday ?? suggested?.weekdays?.[0] ?? 1);
    const [dayOfMonth, setDayOfMonth] = useState(suggested?.dayOfMonth ?? 1);
    const [recordsPerRun, setRecordsPerRun] = useState(1);
    const [country, setCountry] = useState('United States');
    const [language, setLanguage] = useState('English');
    const [exclusions, setExclusions] = useState('');
    const [submissionContact, setSubmissionContact] = useState(EMPTY_SUBMISSION_CONTACT);
    const [contactReady, setContactReady] = useState(false);
    const [completion, setCompletion] = useState<'review' | 'automatic'>('review');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        const c = new AbortController();
        void fetch(`/api/os/companies/${companyId}/code`, { cache: 'no-store', signal: c.signal }).then(async (res) => {
            const body = (await res.json()) as { projects?: { projectId: string; projectName: string }[]; error?: string };
            if (!res.ok) throw Error(body.error ?? `Could not load this company’s websites (${res.status}).`);
            if (c.signal.aborted) return;
            setProjects(body.projects ?? []);
            if (body.projects?.length === 1) setProjectId(body.projects[0].projectId);
        }).catch((e) => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : 'Could not load this company’s websites.'); });
        return () => c.abort();
    }, [companyId]);
    const create = async () => {
        setBusy(true);
        setError('');
        const timezone = suggested?.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
        try {
            const res = await fetch('/api/os/jobs', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    companyId, draftTurnId, level, template: 'link_building', approve: completion,
                    config: { projectId, submissionContact, recordsPerRun, country, language, exclusions, schedule: { kind: frequency, time, timezone, ...(frequency === 'weekly' ? { weekday } : {}), ...(frequency === 'monthly' ? { dayOfMonth } : {}) } },
                }),
            });
            const body = (await res.json().catch(() => ({}))) as { job?: JobView; error?: string };
            if (!res.ok || !body.job) throw Error(body.error ?? `Could not start link building (${res.status}).`);
            window.dispatchEvent(new Event('nucleas:jobs-changed'));
            onCreated(body.job);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not start link building.');
        } finally {
            setBusy(false);
        }
    };
    const when = `${frequency === 'daily' ? 'Every day' : frequency === 'weekly' ? `Every ${DAYS[weekday]}` : `Monthly on day ${dayOfMonth}`} at ${time}`;
    const field = 'ui-control block w-full';
    return <div className="space-y-4">
        <p className="text-sm">{when}, {recordsPerRun === 1 ? 'one recommendation' : `${recordsPerRun} recommendations`} each time, for {country} in {language}. Opportunities that do not fit the approved Marketing Plan are left out.</p>
        {projects && projects.length > 1 ? <label className="block space-y-1 text-sm"><span>Website or project</span><select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="ui-control w-full"><option value="">Choose a website or project…</option>{projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.projectName}</option>)}</select></label> : null}
        {projects?.length === 0 ? <p className="text-sm text-amber-300">This company has no website or project linked in Nucleas yet, so there is nothing to build links for.</p> : null}
        <SubmissionContactFields companyId={companyId} value={submissionContact} onChange={setSubmissionContact} onReady={setContactReady} disabled={busy} />
        <details>
            <summary className="cursor-pointer text-sm">Change details</summary>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <label className="space-y-1"><span>Frequency</span><select value={frequency} onChange={(e) => setFrequency(e.target.value as typeof frequency)} className={field}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
                {frequency === 'weekly' ? <label className="space-y-1"><span>Day</span><select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} className={field}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label> : null}
                {frequency === 'monthly' ? <label className="space-y-1"><span>Day of month</span><input type="number" min={1} max={28} value={dayOfMonth} onChange={(e) => setDayOfMonth(Number(e.target.value))} className={field} /></label> : null}
                <label className="space-y-1"><span>Local time</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} /></label>
                <label className="space-y-1"><span>Recommendations</span><input type="number" min={1} max={10} value={recordsPerRun} onChange={(e) => setRecordsPerRun(Number(e.target.value))} className={field} /></label>
                <label className="space-y-1"><span>Country</span><input value={country} onChange={(e) => setCountry(e.target.value)} className={field} /></label>
                <label className="space-y-1"><span>Language</span><input value={language} onChange={(e) => setLanguage(e.target.value)} className={field} /></label>
                <label className="col-span-2 space-y-1 sm:col-span-3"><span>Leave out (optional)</span><input value={exclusions} onChange={(e) => setExclusions(e.target.value)} placeholder="Sites, categories, or tactics to exclude" className={field} /></label>
                <label className="col-span-2 space-y-1 sm:col-span-3"><span>When a run finishes</span><select value={completion} onChange={(e) => setCompletion(e.target.value as typeof completion)} className={field}><option value="review">I review each result</option><option value="automatic">Complete automatically when every check passes</option></select></label>
            </div>
        </details>
        {error ? <ErrorMessage className="text-sm text-red-400">{error}</ErrorMessage> : null}
        <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-button-primary" disabled={busy || !projectId || !contactReady} onClick={() => void create()}>{busy ? 'Starting…' : 'Approve and start'}</button>
            <button type="button" className="ui-button" disabled={busy} onClick={onBack}>Change the request</button>
        </div>
    </div>;
}
