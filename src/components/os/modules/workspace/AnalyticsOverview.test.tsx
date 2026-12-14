import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AnalyticsOverview from './AnalyticsOverview';
import type { OsMetric } from '../CompanySnapshot';
const m: OsMetric = { key: 'contacts_total', label: 'Email contacts', unit: 'count', kind: 'snapshot', source: 'brevo', series: [{ date: '2026-12-03', value: 1234 }], current: 1234, previous: null, change: null, lastDay: null };
it('shows the observed audience measure with source and exploration actions', () => {
    const html = renderToStaticMarkup(<AnalyticsOverview metrics={[m]} onExplore={() => {}} onCategory={() => {}} />);
    expect(html).toContain('Email contacts'); expect(html).toContain('1,234'); expect(html).toContain('brevo');
    expect(html).toContain('What needs attention'); expect(html).toContain('Social'); expect(html).not.toContain('1,234 subscribers');
});
it('keeps unavailable data distinct from zero and offers setup', () => {
    const html = renderToStaticMarkup(<AnalyticsOverview metrics={[]} onExplore={() => {}} onCategory={() => {}} onConnections={() => {}} />);
    expect(html).toContain('No observations available yet'); expect(html).toContain('Open connections');
    expect(html).not.toContain('$0.00');
});

it('uses the full shared chart with controls outside the exploration button', () => {
    const html = renderToStaticMarkup(<AnalyticsOverview metrics={[m]} onExplore={() => {}} onCategory={() => {}} />);
    expect(html).toContain('Inspect Email contacts by date');
    expect(html).toContain('View exact values');
    expect(html).toContain('>Trend</button>');
    expect(html).toContain('>Bars</button>');
    expect(html).toContain('aria-label="Explore Email contacts"');
    expect(html).not.toContain('<polyline');
    expect(html).toContain('<article');
});

it('graphs recorded publisher metrics even when no preferred headline was returned', () => {
    const revenue: OsMetric = { ...m, key: 'prebid_revenue', label: 'Prebid revenue (est.)', source: 'admanager', kind: 'daily', unit: 'money', currency: 'USD', current: 1138 };
    const inactive = { ...revenue, key: 'adx_revenue', label: 'AdX revenue', current: 0, series: [] };
    const html = renderToStaticMarkup(<AnalyticsOverview metrics={[inactive, revenue]} onExplore={() => {}} onCategory={() => {}} />);
    expect(html).toContain('Inspect Prebid revenue (est.) by date');
    expect(html).toContain('$11.38');
    expect(html).not.toContain('Inspect AdX revenue by date');
});
