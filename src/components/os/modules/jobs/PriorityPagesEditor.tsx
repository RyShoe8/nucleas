'use client';
type PriorityPage = { url: string; purpose: string; keywords: string[] };
export default function PriorityPagesEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    let pages: PriorityPage[];
    try { const data = JSON.parse(value || '[]'); if (!Array.isArray(data) || data.some(p => !p || typeof p.url !== 'string' || typeof p.purpose !== 'string' || !Array.isArray(p.keywords) || p.keywords.some((k: unknown) => typeof k !== 'string'))) throw Error(); pages = data; }
    catch { return <label className="block text-sm">Priority pages · saved format needs review<textarea className="ui-control mt-2 w-full min-h-40" value={value} onChange={e => onChange(e.target.value)} /></label>; }
    const update = (index: number, change: Partial<PriorityPage>) => onChange(JSON.stringify(pages.map((page, i) => i === index ? { ...page, ...change } : page)));
    return <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Priority pages</legend>
        {pages.map((page, index) => <div key={index} className="editor-field-group space-y-3"><div className="flex items-center justify-between"><strong className="text-xs text-text-secondary">Page {index + 1}</strong><button type="button" className="editor-text-action" aria-label={`Remove page ${index + 1}`} onClick={() => onChange(JSON.stringify(pages.filter((_, i) => i !== index)))}>Remove</button></div>
            <label className="block text-sm">Page URL<input type="url" className="ui-control mt-1 w-full" value={page.url} onChange={e => update(index, { url: e.target.value })} /></label>
            <label className="block text-sm">Purpose<input className="ui-control mt-1 w-full" value={page.purpose} onChange={e => update(index, { purpose: e.target.value })} /></label>
            <label className="block text-sm">Keywords · one per line<textarea className="ui-control mt-1 w-full" rows={3} value={page.keywords.join('\n')} onChange={e => update(index, { keywords: e.target.value.split('\n') })} /></label>
        </div>)}
        {!pages.length && <p className="text-sm text-text-secondary">Add the pages this strategy should improve.</p>}
        <button type="button" className="ui-button" onClick={() => onChange(JSON.stringify([...pages, { url: '', purpose: '', keywords: [] }]))}>+ Add priority page</button>
    </fieldset>;
}
