import { expect, it } from 'vitest';
import { companySection, workspaceTarget } from './workspaceRoutes';
it('keeps company bookmarks compatible without confusing build IDs with jobs', () => {
    expect(companySection('setup')).toBe('settings'); expect(companySection('performance')).toBe('overview'); expect(companySection('team')).toBe('people');
    expect(workspaceTarget('team', { payload: { companyId: 'c' } })).toEqual({ moduleId: 'company', payload: { companyId: 'c', section: 'people' } });
    const payload = { companyId: 'c', jobId: 'legacy-build', deliveryId: 'd' };
    expect(workspaceTarget('team', { payload })).toEqual({ moduleId: 'team', payload });
});

it('preserves legacy routes into the new secondary navigation', () => { expect(companySection('about')).toBe('library'); expect(companySection('connections')).toBe('settings'); expect(companySection('activity')).toBe('settings'); });
