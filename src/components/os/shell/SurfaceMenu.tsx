'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import SurfaceIcon, { type SurfaceIconName } from './SurfaceIcon';

export type SurfaceMenuItem = { id: string; label: string; detail?: string; icon?: SurfaceIconName; disabled?: boolean; onSelect: () => void };
/** Portal menus remain inside the viewport even in a small, independently resized app. */
export default function SurfaceMenu({ label, children, items, selected, className = '' }: { label: string; children: ReactNode; items: SurfaceMenuItem[]; selected?: string; className?: string }) {
    const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 400 });
    const close = (restore = true) => { setOpen(false); if (restore) trigger.current?.focus(); };
    useLayoutEffect(() => {
        if (!open) return;
        const place = () => {
            const anchor = trigger.current?.getBoundingClientRect(), panel = menu.current;
            if (!anchor || !panel) return;
            const height = Math.min(panel.scrollHeight, window.innerHeight - 16);
            const below = window.innerHeight - anchor.bottom - 8;
            setPosition({ left: Math.max(8, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 8)), top: below >= height ? anchor.bottom + 6 : Math.max(8, anchor.top - height - 6), maxHeight: window.innerHeight - 16 });
        };
        place();
        const buttons = menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        (menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]') ?? buttons?.[0])?.focus();
        const away = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setOpen(false); };
        const scroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) place(); };
        document.addEventListener('pointerdown', away);
        window.addEventListener('resize', place);
        document.addEventListener('scroll', scroll, true);
        return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('resize', place); document.removeEventListener('scroll', scroll, true); };
    }, [open]);
    useEffect(() => { if (!open) return; const blur = () => setOpen(false); window.addEventListener('blur', blur); return () => window.removeEventListener('blur', blur); }, [open]);
    return <>
        <button ref={trigger} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} className={`surface-menu-trigger ${className}`} onClick={() => setOpen(v => !v)} onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); } }}>{children}</button>
        {open && createPortal(<div ref={menu} id={id} role="menu" aria-label={label} className="surface-menu" style={position} onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
            if (event.key === 'Tab') { close(); }
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
                const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                buttons[index]?.focus();
            }
        }}>{items.map(item => <button key={item.id} type="button" role={selected === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={selected === undefined ? undefined : selected === item.id} disabled={item.disabled} onClick={() => { close(); item.onSelect(); }}>
            {item.icon && <span className="surface-icon"><SurfaceIcon name={item.icon} /></span>}
            <span className="surface-menu-copy"><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</span>
            {selected === item.id && <SurfaceIcon name="result" width={16} />}
        </button>)}</div>, document.body)}
    </>;
}
