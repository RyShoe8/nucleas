import type { OsCompanyDetail } from './companyTypes';

/** Status comes from saved company records, never inferred from a job's success. */
export default function CompanyReadiness({ detail, onOpen }: { detail: OsCompanyDetail; onOpen: (view: string) => void }) {
    const overview = detail.overviewStatus;
    const available = detail.hasCompletedOverview;
    const approval = (status: string | undefined) => status === 'approved' ? 'Approved' : status === 'draft' ? 'Needs approval' : status === 'rejected' ? 'Rejected' : status === 'none' ? 'Not created' : 'Status unavailable';
    const cards = [
        { view: 'about', title: 'Company overview', good: Boolean(available), status: overview === 'complete' ? 'Complete' : overview === 'failed' ? (available ? 'Available · update failed' : 'Generation failed') : overview && overview !== 'none' ? (available ? 'Available · updating' : 'Generating') : overview === 'none' ? 'Not created' : 'Status unavailable', hint: 'Site analysis · no approval step' },
        { view: 'plan', title: 'Marketing overview', good: detail.marketingStatus === 'approved', status: approval(detail.marketingStatus), hint: 'Strategy for your team' },
        { view: 'voice', title: 'Brand voice', good: detail.voiceStatus === 'approved', status: approval(detail.voiceStatus), hint: 'Writing style for your team' },
    ];
    return <section aria-label="Company knowledge status" className="grid gap-2 sm:grid-cols-3">
        {cards.map(card => <button key={card.view} type="button" onClick={() => onOpen(card.view)} className="ui-card min-w-0 p-3 text-left transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
            <span className="flex items-center justify-between gap-2 text-sm font-semibold">{card.title}<span aria-hidden>→</span></span>
            <span className={`mt-2 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${card.good ? 'border-emerald-500/40 bg-emerald-500/10 text-text-primary' : 'border-amber-500/40 bg-amber-500/10 text-text-primary'}`}><span aria-hidden>{card.good ? '✓' : '○'}</span>{card.status}</span>
            <span className="mt-2 block text-xs text-text-secondary">{card.hint}</span>
        </button>)}
    </section>;
}
