'use client';
import type { JobSchedule } from '@/lib/jobs/schema';
export default function ScheduleEditor({ value, onChange, allowOnce = true }: { value: JobSchedule; onChange: (schedule: JobSchedule) => void; allowOnce?: boolean }) {
    const days = value.weekdays ?? [value.weekday ?? 1];
    const update = (change: Partial<JobSchedule>) => onChange({ ...value, ...change });
    return <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Schedule</legend>
        <div className="flex flex-wrap gap-3"><label className="text-sm">Repeat<select className="ui-control block" value={value.kind} onChange={e => onChange({ kind: e.target.value as JobSchedule['kind'], time: value.time ?? '09:00', timezone: value.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, ...(e.target.value === 'weekly' ? { weekdays: days } : e.target.value === 'monthly' ? { dayOfMonth: value.dayOfMonth ?? 1 } : {}) })}>{[...(allowOnce ? ['once'] : []), 'hourly', 'daily', 'weekly', 'monthly'].map(k => <option key={k} value={k}>{k === 'once' ? 'One-off' : k}</option>)}</select></label>
        {!['once', 'hourly'].includes(value.kind) && <label className="text-sm">Time<input type="time" className="ui-control block" value={value.time ?? '09:00'} onChange={e => update({ time: e.target.value })} /></label>}
        {value.kind !== 'once' && <label className="min-w-0 text-sm">Timezone<input className="ui-control block max-w-full" value={value.timezone ?? ''} placeholder="America/Chicago" onChange={e => update({ timezone: e.target.value })} /></label>}
        {value.kind === 'daily' && <label className="text-sm">Every (days)<input type="number" min="1" max="365" className="ui-control block w-24" value={value.everyDays ?? 1} onChange={e => update({ everyDays: Number(e.target.value) })} /></label>}
        {value.kind === 'monthly' && <label className="text-sm">Day of month<input type="number" min="1" max="28" className="ui-control block w-24" value={value.dayOfMonth ?? 1} onChange={e => update({ dayOfMonth: Number(e.target.value) })} /></label>}</div>
        {value.kind === 'weekly' && <div className="flex flex-wrap gap-1" aria-label="Days of the week">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => <button type="button" key={d} aria-pressed={days.includes(i)} className={days.includes(i) ? 'ui-button-primary' : 'ui-button'} onClick={() => update({ weekday: undefined, weekdays: days.includes(i) ? days.filter(day => day !== i) : [...days, i].sort() })}>{d}</button>)}</div>}
        {value.randomWindow && <p className="text-sm text-text-secondary">Randomized between {value.randomWindow.startHour}:00 and {value.randomWindow.endHour}:00. <button type="button" className="underline" onClick={() => update({ randomWindow: undefined })}>Use exact time instead</button></p>}
    </fieldset>;
}
