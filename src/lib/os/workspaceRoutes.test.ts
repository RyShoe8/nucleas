import { expect, it } from 'vitest';
import { companySection, workspaceTarget, libraryCollection } from './workspaceRoutes';
it('keeps company bookmarks compatible without confusing build IDs with jobs', () => {
    expect(companySection('setup')).toBe('settings'); expect(companySection('performance')).toBe('analytics'); expect(companySection('team')).toBe('people');
    expect(workspaceTarget('team', { payload: { companyId: 'c' } })).toEqual({ moduleId: 'company', payload: { companyId: 'c', section: 'people' } });
    const payload = { companyId: 'c', jobId: 'legacy-build', deliveryId: 'd' };
    expect(workspaceTarget('team', { payload })).toEqual({ moduleId: 'team', payload });
});

it('preserves legacy routes into the new secondary navigation', () => { expect(companySection('about')).toBe('library'); expect(companySection('connections')).toBe('settings'); expect(companySection('activity')).toBe('settings'); });

it('keeps old asset and research links useful and sends decision history to Work', () => {
    for (const view of ['assets', 'research', 'resources']) expect(libraryCollection(view)).toBe('resources');
    expect(libraryCollection('plan')).toBe('plan');
    expect(workspaceTarget('company', { payload: { companyId: 'c', section: 'library', view: 'decisions' } })).toEqual({ moduleId: 'company', payload: { companyId: 'c', section: 'work', view: 'history' } });
});

it('redirects retired apps to their shared workspaces',()=>{
 expect(workspaceTarget('mail')).toEqual({moduleId:'comms',payload:{view:'email'}});
 expect(workspaceTarget('mail',{payload:{view:'setup'}})).toEqual({moduleId:'comms',payload:{view:'setup'}});
 expect(workspaceTarget('inbox')).toEqual({moduleId:'work',payload:{view:'review'}});
});
