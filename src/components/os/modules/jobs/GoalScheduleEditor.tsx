'use client';
import { useState } from 'react';
import { post } from './JobPrimitives';
import ScheduleEditor from '../workspace/ScheduleEditor';
import type { JobSchedule } from '@/lib/jobs/schema';
import type { JobView } from '@/lib/jobs/jobs';
export default function GoalScheduleEditor({ job, onChange }: { job: JobView; onChange: (job: JobView) => void }) {
    const [schedule,setSchedule] = useState<JobSchedule>(job.design?.schedule ?? {kind:'once'});
    const [busy,setBusy] = useState(false), [message,setMessage] = useState('');
    async function save() {
        setBusy(true); setMessage('');
        try {
            const result = await post(job.id,{action:'schedule',schedule});
            if (!result.job || result.error) throw Error(result.error || 'Could not save schedule.');
            onChange(result.job); setMessage('Schedule saved.'); window.dispatchEvent(new Event('nucleas:jobs-changed'));
        } catch(e) { setMessage(e instanceof Error?e.message:'Could not save schedule.'); } finally { setBusy(false); }
    }
    return <details className="ui-card p-3"><summary className="cursor-pointer font-medium">Timing & outcome goal</summary><div className="mt-3 space-y-3">
        <ScheduleEditor value={schedule} onChange={setSchedule}/>
        {schedule.kind==='goal'&&<p className="text-sm text-text-secondary">{job.design?.skill === 'link_building' ? 'Counts confirmed directory submissions and verified live links elsewhere, once per destination. Pending work reserves capacity without counting as success.' : 'Counts completed result records. Pending reviews reserve capacity.'} Quality checks and budgets still apply.</p>}
        {job.goalProgress&&<p className="text-sm">{job.goalProgress.completed} of {job.goalProgress.target} completed · {job.goalProgress.pending} pending{job.goalProgress.waiting ? ` · ${job.goalProgress.waiting} waiting on you` : ""} · period ends {new Date(job.goalProgress.periodEnd).toLocaleDateString()}</p>}
        <button className="ui-button-primary" disabled={busy||!job.canManage} onClick={()=>void save()}>{busy?'Saving…':'Save timing'}</button>{message&&<p role="status" className="text-sm">{message}</p>}
    </div></details>;
}
