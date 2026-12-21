import { expect, it } from 'vitest';
import { companySection, desktopJobPayload, jobTarget, workspaceTarget, libraryCollection } from './workspaceRoutes';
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

it('leads every link to a job to the one job window, keeping what it points at', () => {
    const target = { jobId: 'j', runId: 'r', companyId: 'c', companyName: 'PlayBound' };
    const job = { moduleId: 'job', payload: target };
    expect(workspaceTarget('work', { payload: target })).toEqual(job);
    expect(workspaceTarget('company', { payload: { ...target, section: 'work' } })).toEqual(job);
    expect(workspaceTarget('desk', { payload: { ...target, deskTool: 'work' } })).toEqual(job);
    expect(desktopJobPayload(target)).toEqual({ jobId: 'j', runId: 'r' });
});
it('leaves links that are not about a job alone', () => {
    expect(jobTarget('work', { view: 'review' })).toBeNull();
    expect(jobTarget('work', { jobId: 'j', create: '1' })).toBeNull();
    expect(jobTarget('team', { jobId: 'legacy-build' })).toBeNull();
    expect(jobTarget('desk', { jobId: 'j', deskTool: 'building' })).toBeNull();
});
