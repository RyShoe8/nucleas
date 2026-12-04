'use client';
import { useId, useState, type ReactNode } from 'react';
import SurfaceIcon, { type SurfaceIconName } from '../../shell/SurfaceIcon';

export type EditorSection = { id: string; label: string; description: string; icon: SurfaceIconName; content: ReactNode };
/** Long editors have a stable section index and one reading/editing pane, never a wall of fields. */
export default function EditorSections({ label, sections, disabled = false }: { label: string; sections: EditorSection[]; disabled?: boolean }) {
    const id = useId();
    const [selected, setSelected] = useState(sections[0]?.id);
    const active = sections.find(s => s.id === selected) ?? sections[0];
    if (!active) return null;
    return <div className="editor-host" onInvalidCapture={event => { const field = event.target as HTMLInputElement; const pane = field.closest<HTMLElement>('[data-editor-section]'); if (pane?.dataset.editorSection && pane.dataset.editorSection !== active.id) { event.preventDefault(); setSelected(pane.dataset.editorSection); setTimeout(() => { field.focus(); field.reportValidity(); }, 0); } }}><div className="editor-layout">
        <nav className="editor-index" aria-label={label}>{sections.map((s, index) => <button key={s.id} type="button" aria-current={active.id === s.id ? 'page' : undefined} aria-controls={`${id}-${s.id}`} onClick={() => setSelected(s.id)}>
            <span className="surface-icon"><SurfaceIcon name={s.icon} width={18} /></span><span><strong>{s.label}</strong><small>{String(index + 1).padStart(2, '0')}</small></span>
        </button>)}</nav>
        <div className="editor-panes">{sections.map(s => <section key={s.id} id={`${id}-${s.id}`} data-editor-section={s.id} hidden={s.id !== active.id} aria-label={s.label} className="editor-pane">
            <header><h3>{s.label}</h3><p>{s.description}</p></header><fieldset disabled={disabled} className="min-w-0">{s.content}</fieldset>
        </section>)}</div>
    </div></div>;
}
