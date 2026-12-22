import type { SubmittedSite } from '@/lib/jobs/linkOpportunities';

const date = (value: string) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export default function SubmittedSites({ sites }: { sites: SubmittedSite[] | null | undefined }) {
    if (sites === undefined) return null;
    if (!sites) return <p className="text-sm text-text-secondary">Submitted sites could not be loaded.</p>;
    if (!sites.length) return <p className="text-sm text-text-secondary">No sites submitted yet.</p>;
    const active = sites.filter(site => site.state === 'Active').length;
    return <details className="rounded-xl border border-border px-4 text-sm">
        <summary className="cursor-pointer py-3 font-semibold">
            Submitted sites · {sites.length}
            <span className="ml-3 text-emerald-400">{active} active</span>
        </summary>
        <ul className="divide-y divide-border">
            {sites.map(site => {
                const link = URL.canParse(site.url) ? new URL(site.url) : null;
                return <li key={site.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                        {link && /^https?:$/.test(link.protocol)
                            ? <a className="break-all font-medium hover:underline" href={link.href} target="_blank" rel="noreferrer">{link.hostname.replace(/^www\./, '')} ↗</a>
                            : <span className="break-all">{site.url}</span>}
                        {site.submittedAt && <div className="text-xs text-text-secondary">Submitted {date(site.submittedAt)}</div>}
                    </div>
                    <div className="shrink-0 text-right">
                        <span className={site.state === 'Active' ? 'font-semibold text-emerald-400' : 'font-medium'}>{site.state}</span>
                        {site.checkedAt && <div className="text-xs text-text-secondary">Checked {date(site.checkedAt)}</div>}
                    </div>
                </li>;
            })}
        </ul>
    </details>;
}
