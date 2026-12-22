'use client';
import SurfaceIcon, { type SurfaceIconName } from '../shell/SurfaceIcon';
import { Activity, useId, useState, type ReactNode } from 'react';
/** Keep visited tabs mounted so drafts and filters survive navigation within an app.
 * Embedded, it is one row of choices inside a window that already has its own title.
 * A full-height module owns scrolling; document-like content uses the panel's scrollbar. */
export default function AppSections({ title, sections, layout = 'tabs', initialSection, embedded = false }: { title: string; initialSection?: string; embedded?: boolean; layout?: 'tabs' | 'settings'; sections: { id: string; label: string; detail?: string; icon?: SurfaceIconName; scroll?: 'panel' | 'module'; render: () => ReactNode }[] }) {
    const id = useId();
    const select = (key: string) => { setSelected(key); setVisited(previous => previous.includes(key) ? previous : [...previous, key]); };
    const initial = sections.some(section => section.id === initialSection) ? initialSection! : sections[0].id;
    const [selected, setSelected] = useState(initial);
    const [visited, setVisited] = useState<string[]>([initial]);
    return <div className={`nucleas-section-host ${embedded ? 'sections-embedded' : ''}`}><section className={`nucleas-app-sections ${layout === 'settings' ? 'settings-surface' : ''}`}>
        <header className={embedded ? 'pb-4' : 'nucleas-app-section-header'}>{!embedded && <h1>{title}</h1>}<div className={embedded ? 'surface-segments w-fit' : 'nucleas-app-tabs'} role="tablist" aria-label={title}>
            {sections.map(section => <button key={section.id} role="tab" id={`${id}-${section.id}`} aria-controls={`${id}-panel-${section.id}`} aria-selected={selected === section.id} tabIndex={selected === section.id ? 0 : -1} onClick={() => select(section.id)} onKeyDown={event => { if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return; event.preventDefault(); const index = sections.findIndex(s => s.id === section.id); const next = event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : (index + (['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1) + sections.length) % sections.length; select(sections[next].id); document.getElementById(`${id}-${sections[next].id}`)?.focus(); }}>{section.icon && !embedded && <span className="surface-icon"><SurfaceIcon name={section.icon} width={18} /></span>}<span><strong>{section.label}</strong>{section.detail && <small>{section.detail}</small>}</span></button>)}
        </div></header>
        {sections.filter(section => visited.includes(section.id)).map(section => <Activity key={section.id} mode={selected === section.id ? 'visible' : 'hidden'}><div id={`${id}-panel-${section.id}`} role="tabpanel" aria-labelledby={`${id}-${section.id}`} hidden={selected !== section.id} className={embedded ? "min-w-0" : layout === 'settings' ? 'settings-panel' : section.scroll === "module" ? "nucleas-module-viewport min-h-0 min-w-0 flex-1 overflow-hidden" : "min-h-0 min-w-0 flex-1 overflow-auto"}>{section.render()}</div></Activity>)}
    </section></div>;
}
