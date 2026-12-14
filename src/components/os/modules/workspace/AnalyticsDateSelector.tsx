'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { periodDates } from '@/lib/metrics/period';
import { reportWindow } from '@/lib/metrics/reportWindow';

type DateRange = { start: string; end: string };

export default function AnalyticsDateSelector({ period, range, onChange }: {
    period: number;
    range: DateRange | null;
    onChange: (period: number, range: DateRange | null) => void;
}) {
    const id = useId();
    const panel = useRef<HTMLDialogElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState<DateRange>({ start: '', end: '' });
    const [error, setError] = useState('');
    const dates = periodDates(period, new Date());
    const applied = range ?? { start: dates[0], end: dates.at(-1)! };
    const latest = dates.at(-1)!;

    useEffect(() => {
        if (!open) return;
        const dialog = panel.current;
        dialog?.showModal();
        return () => dialog?.close();
    }, [open]);

    const close = () => { setOpen(false); trigger.current?.focus(); };
    return <div className="w-full sm:w-auto">
        <button ref={trigger} type="button" className="ui-button w-full text-left sm:w-auto"
            aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
            onClick={() => { if (!open) { setDraft(applied); setError(''); } setOpen(!open); }}>
            <span className="flex items-center justify-between gap-4">
                <span><span className="block text-xs text-text-secondary">Date range</span>
                    <span className="block">{range ? `${range.start} → ${range.end}` : `Last ${period} days`}</span>
                </span>
                <span aria-hidden="true">▾</span>
            </span>
        </button>
        {open && <dialog ref={panel} id={id} aria-label="Date range" onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === panel.current) { const r = panel.current.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close(); } }} className="fixed inset-0 m-auto w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-background-card p-4 text-text-primary shadow-xl backdrop:bg-black/35">
            <header className="mb-3 flex items-center justify-between"><strong>Date range</strong><button type="button" aria-label="Close date range" className="ui-button" onClick={close}>×</button></header>
            <div className="grid grid-cols-2 gap-2" aria-label="Preset date ranges">
                {[7, 14, 28, 90].map(days => <button key={days} type="button"
                    className={!range && period === days ? 'ui-button-primary' : 'ui-button'}
                    aria-pressed={!range && period === days}
                    onClick={() => { onChange(days, null); close(); }}>Last {days} days</button>)}
            </div>
            <form className="mt-4 space-y-3" onSubmit={event => {
                event.preventDefault();
                try {
                    reportWindow(draft.start, draft.end);
                    onChange(period, draft);
                    close();
                } catch (reason) { setError((reason as Error).message); }
            }}>
                <fieldset>
                    <legend className="mb-2 text-sm font-medium">Custom dates</legend>
                    <div className="grid grid-cols-2 gap-2">
                        <label className="min-w-0 text-xs">From
                            <input required type="date" className="ui-control mt-1 block w-full min-w-0" max={draft.end || latest}
                                value={draft.start} onChange={event => { setDraft({ ...draft, start: event.target.value }); setError(''); }} />
                        </label>
                        <label className="min-w-0 text-xs">Through
                            <input required type="date" className="ui-control mt-1 block w-full min-w-0" min={draft.start} max={latest}
                                value={draft.end} onChange={event => { setDraft({ ...draft, end: event.target.value }); setError(''); }} />
                        </label>
                    </div>
                </fieldset>
                <p className="text-xs text-text-secondary">Choose 1–90 completed reporting days.</p>
                {error && <p role="alert" className="text-sm text-text-primary">{error}</p>}
                <button type="submit" className="ui-button-primary w-full">Apply dates</button>
            </form>
        </dialog>}
    </div>;
}
