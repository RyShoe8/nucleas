import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLACES, TEAM_SPACES } from './shellNav';
import { companySection, currentWindows, RETIRED_WINDOWS, desktopJobPayload, jobTarget, workspaceTarget, libraryCollection } from './workspaceRoutes';
it('keeps company bookmarks compatible without confusing build IDs with jobs', () => {
    expect(companySection('setup')).toBe('settings'); expect(companySection('performance')).toBe('analytics'); expect(companySection('team')).toBe('people');
    expect(workspaceTarget('team', { payload: { companyId: 'c' } })).toEqual({ moduleId: 'company', payload: { companyId: 'c', section: 'people' } });
    const payload = { companyId: 'c', jobId: 'legacy-build', deliveryId: 'd' };
    expect(workspaceTarget('team', { payload })).toEqual({ moduleId: 'job', payload: { companyId: 'c', buildId: 'legacy-build', deliveryId: 'd' } });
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

const registered = [...readFileSync('src/components/os/modules/registerModules.ts', 'utf8').matchAll(/\bid: '([^']+)'/g)].map(m => m[1]);
it('opens every retired window in one that still exists', () => {
    expect(registered.length).toBe(14);
    for (const id of RETIRED_WINDOWS) {
        expect(registered).not.toContain(id);
        for (const payload of [undefined, { companyId: 'c' }, { companyId: 'c', jobId: 'j' }] as (Record<string, string> | undefined)[]) expect(registered, id).toContain(workspaceTarget(id, { payload }).moduleId);
    }
});
it('sends each retired window to the place that took it over', () => {
    const to = (id: string, payload?: Record<string, string>) => workspaceTarget(id, { payload });
    expect(to('today')).toEqual({ moduleId: 'company', payload: { view: 'week' } });
    expect(to('companies')).toEqual({ moduleId: 'company' });
    expect(to('integrations', { companyId: 'c' }).payload).toMatchObject({ companyId: 'c', section: 'connections' });
    expect(to('meeting').payload).toEqual({ view: 'meetings' });
    expect(to('marketing', { companyId: 'c', view: 'inboxes' }).payload).toMatchObject({ companyId: 'c', space: 'marketing', tab: 'setup', view: 'inboxes' });
    expect(to('content', { tab: 'jobs' })).toEqual({ moduleId: 'work', payload: { space: 'content', role: 'content' } });
    expect(to('content', { tab: 'games' }).payload).toMatchObject({ space: 'content', view: 'games' });
    expect(to('building').payload).toMatchObject({ space: 'engineering', tab: 'setup' });
    expect(to('ai-spend').payload).toMatchObject({ section: 'spend' });
    expect(to('voice').moduleId).toBe('assistant');
});
it('only names registered windows in menus', () => {
    for (const place of [...PLACES, ...TEAM_SPACES.flatMap((s): readonly { label: string; moduleId: string }[] => s.tools)]) expect(registered, place.label).toContain(place.moduleId);
});
it('moves saved windows to their new place without opening one twice', () => {
    const saved = [{ id: '1', moduleId: 'attention' }, { id: '2', moduleId: 'work' }, { id: '3', moduleId: 'mail' }, { id: '4', moduleId: 'companies' }, { id: '5', moduleId: 'video' }];
    expect(currentWindows(saved).map(w => [w.id, w.moduleId])).toEqual([['1', 'work'], ['3', 'comms'], ['4', 'company'], ['5', 'video']]);
});
