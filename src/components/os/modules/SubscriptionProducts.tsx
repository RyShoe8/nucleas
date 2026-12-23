'use client';

import { Fragment, useEffect, useState } from 'react';
import type { SubscriptionLine, SubscriptionView } from '@/lib/metrics/subscriptions';

/** Subscription money and balances per product, each product's plans one click away. */
export default function SubscriptionProducts({ companyId, period, range, version }: { companyId: string; period: number; range: { start: string; end: string } | null; version?: string | null }) {
    const [open, setOpen] = useState<string | null>(null);
    const url = `/api/os/companies/${companyId}/subscriptions?period=${period}${range ? `&start=${range.start}&end=${range.end}` : ''}`;
    const request = `${url}|${version ?? ''}`;
    const [result, setResult] = useState<{ request: string; view: SubscriptionView | null; error: string | null } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        void fetch(url, { signal: controller.signal })
            .then(async (res) => { const body = await res.json(); if (!res.ok) throw new Error(body.error ?? `Could not load subscriptions (${res.status}).`); return body.view as SubscriptionView | null; })
            .then((view) => { if (!controller.signal.aborted) setResult({ request, view, error: null }); })
            .catch((e: Error) => { if (!controller.signal.aborted) setResult({ request, view: null, error: e.message }); });
        return () => controller.abort();
    }, [url, request]);
    if (result?.request !== request) return <p role="status" className="text-xs text-text-secondary">Loading subscriptions…</p>;
    if (result.error) return <p className="text-xs text-amber-300">{result.error}</p>;
    const view = result.view;
    if (!view) return <p className="text-xs text-text-secondary">Subscription analytics is connected but has not synced yet. Use Sync now to read its history.</p>;

    const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: view.currency }).format(n / 100);
    const count = (n: number) => new Intl.NumberFormat('en-US').format(n);
    const known = view.closeDate !== null;
    const cells = (r: SubscriptionLine) => <>
        <td className="px-2 py-1.5 sm:px-3 text-right tabular-nums">{known ? count(r.accounts) : '–'}</td>
        <td className="px-2 py-1.5 sm:px-3 text-right tabular-nums">{known ? count(r.subscriptions) : '–'}</td>
        <td className="px-2 py-1.5 sm:px-3 text-right tabular-nums">{known ? money(r.net) : '–'}</td>
        <td className="px-2 py-1.5 sm:px-3 text-right tabular-nums">{known ? money(r.mrr) : '–'}</td>
    </>;
    const t = view.total;
    const details: [string, string][] = [
        ['Collected', money(t.collected)], ['Refunded', money(t.refunded)], ['Tax collected', money(t.tax)], ['Disputed', money(t.disputed)],
        ['ARR', money(t.arr)], ['MRR at risk (past due)', `${money(t.atRiskMrr)} · ${count(t.atRiskAccounts)} ${t.atRiskAccounts === 1 ? 'account' : 'accounts'}`],
        ['New subscribers', count(t.newAccounts)], ['Returned', count(t.returnedAccounts)], ['Lost', count(t.lostAccounts)],
        ['Churn', view.churn ? `${(view.churn.lost / view.churn.base * 100).toFixed(1)}%` : 'Needs a complete period'],
        ['Moved to a higher price', count(t.valueIncreases)], ['Moved to a lower price', count(t.valueDecreases)], ['Failed renewals', count(t.failedRenewals)],
        ['Set to cancel (now)', `${count(view.scheduledCancellations)} · ${money(view.scheduledCancellationMrr)} MRR`],
        ...view.products.filter((p) => p.complimentary).map((p): [string, string] => [`${p.name}, complimentary (now)`, count(p.complimentary!)]),
    ];
    return (
        <details className="space-y-2" open>
            <summary className="cursor-pointer text-[11px] uppercase tracking-wider text-text-secondary">Subscriptions by product</summary>
            {view.warnings.map((w) => <p key={w} className="text-xs text-amber-300">{w}</p>)}
            {view.coveredDays < view.days ? <p className="text-xs text-amber-300">{view.coveredDays} of {view.days} days are available. Totals cover only those days.</p> : null}
            <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="text-xs text-text-secondary"><tr>
                        <th className="px-2 py-2 sm:px-3 font-normal">Product</th><th className="px-2 py-2 sm:px-3 text-right font-normal">Paying accounts</th>
                        <th className="px-2 py-2 sm:px-3 text-right font-normal">Subscriptions</th><th className="px-2 py-2 sm:px-3 text-right font-normal">Net collected</th>
                        <th className="px-2 py-2 sm:px-3 text-right font-normal">Active MRR</th>
                    </tr></thead>
                    <tbody>
                        {view.products.map((p) => <Fragment key={p.id}>
                            <tr className="border-t border-border">
                                <td className="px-2 py-1.5 sm:px-3">{p.plans?.length ? <button type="button" aria-expanded={open === p.id} className="text-left hover:text-primary" onClick={() => setOpen(open === p.id ? null : p.id)}>{p.name} <span className="text-xs text-primary">{open === p.id ? 'Hide plans' : 'Plans →'}</span></button> : p.name}</td>
                                {cells(p)}
                            </tr>
                            {open === p.id ? p.plans?.map((plan) => <tr key={plan.id} className="border-t border-border text-text-secondary">
                                <td className="py-1.5 pl-4 pr-2 sm:pl-6 sm:pr-3">{plan.name}{plan.capacity ? <span className="block text-[11px]">{count(plan.capacity)} {plan.capacityUnit ?? 'unit'}{plan.capacity === 1 ? '' : 's'} sold</span> : null}</td>
                                {cells(plan)}
                            </tr>) : null}
                        </Fragment>)}
                        <tr className="border-t border-border font-medium"><td className="px-2 py-1.5 sm:px-3">{t.name}</td>{cells(t)}</tr>
                    </tbody>
                </table>
            </div>
            <details className="text-sm"><summary className="cursor-pointer text-xs text-primary">Refunds, churn and revenue at risk</summary>
                <dl className="grid gap-x-6 gap-y-1 py-2 sm:grid-cols-2">{details.map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b border-border py-1"><dt className="text-text-secondary">{label}</dt><dd className="text-right tabular-nums">{value}</dd></div>)}</dl>
            </details>
            <details className="text-[11px] text-text-secondary"><summary className="cursor-pointer">Source & accuracy</summary>
                <p>{view.source}, in {view.currency}. Synced {new Date(view.syncedAt).toLocaleString()}; recent history last checked in full {new Date(view.reconciledAt).toLocaleString()}. History starts {view.historyFrom}.</p>
                <p>Net collected is subscription payments minus refunds on the days they happened, without tax. It is cash, not accounting revenue. One person with several products counts once in the total, so the products can add up to more.</p>
                <p>Active MRR spreads yearly plans over 12 months and leaves out past-due subscriptions, which Stripe’s own MRR includes. Churn is customers lost out of those held at the start or gained during the period.</p>
            </details>
            <p className="text-[11px] text-text-secondary">Money: {view.start} → {view.end}. {known ? `Accounts and MRR: end of ${view.closeDate}.` : 'No data for these days.'}</p>
        </details>
    );
}
