'use client';

import { useEffect, useState } from 'react';
import type { PrebidView } from '@/lib/metrics/prebid';

/** Header bidding revenue per exchange next to AdX, with each exchange's price points one click away. */
export default function PrebidExchanges({ companyId, period, range, site, showAdx = true }: { companyId: string; period: number; range: { start: string; end: string } | null; site?: string | null; showAdx?: boolean }) {
    const [open, setOpen] = useState<string | null>(null);
    const query = `period=${period}${site ? `&site=${encodeURIComponent(site)}` : ''}${range ? `&start=${range.start}&end=${range.end}` : ''}`;
    const url = `/api/os/companies/${companyId}/prebid?${query}${open ? `&exchange=${encodeURIComponent(open)}` : ''}`;
    const [result, setResult] = useState<{ url: string; view: PrebidView | null; error: string | null } | null>(null);
    useEffect(() => {
        const controller = new AbortController();
        void fetch(url, { signal: controller.signal })
            .then(async (res) => { const body = await res.json(); if (!res.ok) throw new Error(body.error ?? `Could not load Prebid revenue (${res.status}).`); return body as PrebidView; })
            .then((view) => { if (!controller.signal.aborted) setResult({ url, view, error: null }); })
            .catch((e: Error) => { if (!controller.signal.aborted) setResult({ url, view: null, error: e.message }); });
        return () => controller.abort();
    }, [url]);
    const view = result?.url === url ? result.view : null;
    const error = result?.url === url ? result.error : null;
    if (error) return <p className="text-xs text-amber-300">{error}</p>;
    if (!view || (!view.exchanges.length && !(view.adx && showAdx))) return null;
    const money = (n: number) => view.currency ? new Intl.NumberFormat('en-US', { style: 'currency', currency: view.currency }).format(n / 100) : '–';
    const count = (n: number) => new Intl.NumberFormat('en-US').format(n);
    const cpm = (revenue: number, impressions: number) => impressions ? money(Math.round((revenue / impressions) * 1000)) : '–';
    const prebidTotal = view.exchanges.reduce((n, e) => n + e.revenue, 0);
    const rows = [
        ...view.exchanges.map((e) => ({ key: e.exchange, label: e.exchange === 'unknown' ? 'Unknown exchange' : e.exchange === 'amazon' ? 'Amazon' : e.exchange, impressions: e.impressions, revenue: e.revenue, share: prebidTotal ? e.revenue / prebidTotal : 0, drill: true })),
        ...(view.adx && showAdx ? [{ key: 'adx', label: 'AdX', impressions: view.adx.impressions, revenue: view.adx.revenue, share: null as number | null, drill: false }] : []),
    ];
    return (
        <details className="space-y-2" open>
            <summary className="cursor-pointer text-[11px] uppercase tracking-wider text-text-secondary">Revenue by exchange</summary>
            <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-sm">
                    <thead className="text-xs text-text-secondary"><tr>
                        <th className="px-3 py-2 font-normal">Exchange</th><th className="px-3 py-2 text-right font-normal">Impressions</th>
                        <th className="px-3 py-2 text-right font-normal">Revenue</th><th className="px-3 py-2 text-right font-normal">Avg CPM</th>
                        <th className="px-3 py-2 text-right font-normal">Share of Prebid</th>
                    </tr></thead>
                    <tbody>{rows.map((r) => (
                        <tr key={r.key} className="border-t border-border">
                            <td className="px-3 py-1.5">{r.drill ? <button type="button" className="text-left hover:text-primary" onClick={() => setOpen(open === r.key ? null : r.key)}>{r.label} <span className="text-xs text-primary">{open === r.key ? 'Hide prices' : 'Prices →'}</span></button> : r.label}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{count(r.impressions)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{money(r.revenue)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{cpm(r.revenue, r.impressions)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{r.share === null ? '' : `${Math.round(r.share * 100)}%`}</td>
                        </tr>
                    ))}</tbody>
                </table>
            </div>
            {view.sites ? (
                <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-sm">
                        <thead className="text-xs text-text-secondary"><tr>
                            <th className="px-3 py-2 font-normal">Website</th><th className="px-3 py-2 text-right font-normal">Prebid impressions</th>
                            <th className="px-3 py-2 text-right font-normal">Prebid revenue</th>{showAdx && <th className="px-3 py-2 text-right font-normal">AdX impressions</th>}
                            {showAdx && <th className="px-3 py-2 text-right font-normal">AdX revenue</th>}
                        </tr></thead>
                        <tbody>{view.sites.map((s) => (
                            <tr key={s.site} className="border-t border-border">
                                <td className="px-3 py-1.5">{s.site}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{count(s.impressions)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{money(s.revenue)}</td>
                                {showAdx && <td className="px-3 py-1.5 text-right tabular-nums">{s.adx ? count(s.adx.impressions) : '–'}</td>}
                                {showAdx && <td className="px-3 py-1.5 text-right tabular-nums">{s.adx ? money(s.adx.revenue) : '–'}</td>}
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            ) : null}
            {open && view.buckets ? (
                <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
                    <table className="w-full text-left text-sm">
                        <thead className="sticky top-0 bg-background text-xs text-text-secondary"><tr><th className="px-3 py-2 font-normal">{open} price point (CPM)</th><th className="px-3 py-2 text-right font-normal">Impressions</th><th className="px-3 py-2 text-right font-normal">Revenue</th></tr></thead>
                        <tbody>{view.buckets.map((b) => <tr key={b.cpm} className="border-t border-border"><td className="px-3 py-1.5 tabular-nums">{money(b.cpm)}</td><td className="px-3 py-1.5 text-right tabular-nums">{count(b.impressions)}</td><td className="px-3 py-1.5 text-right tabular-nums">{money(b.revenue)}</td></tr>)}</tbody>
                    </table>
                </div>
            ) : null}
            <p className="text-[11px] text-text-secondary">{view.start} → {view.end}. Prebid and Amazon revenue is estimated from Ad Manager as impressions × the line item price, so it runs slightly below what exchanges pay. Display and native are both included.</p>
        </details>
    );
}
