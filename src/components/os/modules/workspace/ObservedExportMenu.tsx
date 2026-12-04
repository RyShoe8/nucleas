'use client';
import { useEffect, useId, useRef } from 'react';
import type { ExportFormat } from '@/lib/metrics/observedExport';

export default function ObservedExportMenu({ disabled, exporting, onExport }: { disabled: boolean; exporting: ExportFormat | null; onExport: (format: ExportFormat) => void }) {
    const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const element = menu.current;
        if (!element) return;
        const place = () => {
            if (!element.matches(':popover-open') || !trigger.current) return;
            const anchor = trigger.current.getBoundingClientRect();
            const width = Math.min(256, window.innerWidth - 16);
            element.style.width = `${width}px`;
            element.style.maxHeight = `${Math.max(80, window.innerHeight - 16)}px`;
            const height = element.getBoundingClientRect().height;
            element.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
            element.style.top = `${Math.max(8, Math.min(anchor.bottom + 4 + height <= window.innerHeight - 8 ? anchor.bottom + 4 : anchor.top - height - 4, window.innerHeight - height - 8))}px`;
        };
        element.addEventListener('toggle', place);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        const observer = new ResizeObserver(place);
        if (trigger.current) observer.observe(trigger.current);
        return () => { element.removeEventListener('toggle', place); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); observer.disconnect(); };
    }, []);
    return <>
        <button ref={trigger} type="button" className="ui-button" disabled={disabled || Boolean(exporting)} popoverTarget={id} aria-haspopup="menu">{exporting ? `Exporting .${exporting}…` : 'Export observed data ▾'}</button>
        <div ref={menu} id={id} popover="auto" role="menu" aria-label="Export observed data" className="rounded-lg border border-border bg-background-card text-text-primary shadow-xl p-1" style={{ position: 'fixed', inset: 'auto', margin: 0, width: 256, overflowY: 'auto' }}>
            {([{ format: 'csv', detail: 'Spreadsheet: summary and daily values' }, { format: 'pdf', detail: 'Laid-out overview with trends' }, { format: 'jpg', detail: 'Image of the stats' }] as const).map(option => <button key={option.format} type="button" role="menuitem" className="block w-full rounded-md px-3 py-2 text-left hover:bg-primary/10 focus-visible:outline focus-visible:outline-primary" onClick={() => { menu.current?.hidePopover(); onExport(option.format); }}><span className="text-sm font-medium">.{option.format}</span><span className="block text-xs text-text-secondary">{option.detail}</span></button>)}
        </div>
    </>;
}
