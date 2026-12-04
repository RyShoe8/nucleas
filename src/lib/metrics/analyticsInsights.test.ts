import { expect, it } from 'vitest';
import { analyticsInsights } from './analyticsInsights';
const base = { key: 'sessions', label: 'Sessions', current: 50, change: -0.5, coverage: { observed: 7, days: 7, previousObserved: 7 } };
it('uses comparable observations for a change and never invents its cause', () => {
    expect(analyticsInsights([base])[0]).toMatchObject({ title: 'Sessions down 50%', tone: 'attention' });
    expect(analyticsInsights([base])[0].detail).toContain('not its cause');
});
it('prioritizes missing coverage over claiming performance fell', () => {
    expect(analyticsInsights([{ ...base, coverage: { ...base.coverage, observed: 3 } }])[0].tone).toBe('quality');
    expect(analyticsInsights([{ ...base, coverage: { ...base.coverage, previousObserved: 3 } }])).toEqual([]);
});
it('flags stale observations and omits comparisons with unknown baselines', () => {
    expect(analyticsInsights([{ ...base, updatedAt: '2026-11-01T00:00:00Z' }], new Date('2026-12-04T00:00:00Z'))[0].tone).toBe('quality');
    expect(analyticsInsights([{ ...base, change: null }])).toEqual([]);
});
