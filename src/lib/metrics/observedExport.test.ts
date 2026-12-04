import { describe, expect, it } from 'vitest';
import { exportFileName, observedCsv, type ExportMetric } from './observedExport';

const metrics: ExportMetric[] = [
    { key: 'sessions', label: 'Sessions', unit: 'count', series: [{ date: '2026-12-01', value: 10 }, { date: '2026-12-02', value: 14 }], current: 24, previous: 20, change: 0.2, source: 'GA4' },
    { key: 'revenue_total', label: 'Revenue', unit: 'money', series: [{ date: '2026-12-02', value: 1250 }], current: 1250, previous: null, change: null, source: '=cmd' },
    { key: 'broken', label: 'Broken', unit: 'count', series: [], current: 0, previous: null, change: null, warning: 'stale' },
];

describe('observedCsv', () => {
    const csv = observedCsv({ title: "Dwight's Gutters", metrics, generatedAt: new Date('2026-12-03T12:00:00Z') });
    const lines = csv.replace('﻿', '').split('\r\n');

    it('has a header, a summary and one row per day with a column per metric', () => {
        expect(lines[0]).toBe('"Observed data","Dwight\'s Gutters"');
        expect(lines[1]).toBe('"Period","2026-12-01 to 2026-12-02"');
        expect(lines).toContain('"Sessions","24","20","+20%","GA4"');
        expect(lines).toContain('"Date","Sessions","Revenue (USD)"');
        expect(lines).toContain('"2026-12-01","10",""');
        expect(lines).toContain('"2026-12-02","14","12.50"');
        expect(csv).not.toContain('Broken');
    });

    it('guards formula cells but keeps signed numbers', () => {
        expect(csv).toContain('"\'=cmd"');
        expect(observedCsv({ title: 'x', metrics: [{ ...metrics[0], change: -0.1 }] })).toContain('"-10%"');
    });
});

it('names files after the company', () => {
    expect(exportFileName("Dwight's Gutters", 'pdf', new Date('2026-12-03T00:00:00Z'))).toBe('dwight-s-gutters-observed-data-2026-12-03.pdf');
});
