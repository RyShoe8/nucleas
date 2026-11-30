import { expect, it } from 'vitest';
import { makeWorld, chooseDestinations, routeBetween, type DeskCollaboration } from './officeSimulation';
import { advanceScene, visibleSnapshot } from '@/lib/office/timeline';
import type { Room } from './officeState';
const rooms: Room[] = [
    { kind: 'management', companyId: 'management', name: 'Management', relationship: 'internal', color: '#abcdef', waiting: 0, working: 0, screens: [], desks: ['ryan','kelly'].map(id => ({ human: true, employeeId: id, name: id, role: 'operations', state: 'idle', says: null, waiting: 0, jobs: 1 })) },
    { companyId: 'company', name: 'Company', relationship: 'owned', color: '#abcdef', waiting: 1, working: 0, screens: [], desks: [{ role: 'marketing', name: 'Finn', state: 'waiting', says: 'Review', waiting: 1, jobs: 1 }] },
];
const review = (human = 'ryan'): DeskCollaboration => ({ humanId: `human:${human}`, virtualId: 'company:marketing', companyId: 'company', jobId: 'job', title: 'Private review', expiresAt: 100_000 });
it('walks reviewers into separate places beside the virtual employee, keeping the host at their desk', () => {
    const world = makeWorld(rooms), human = world.people.find(p => p.id === 'human:ryan')!, host = world.people.find(p => p.id === 'company:marketing')!;
    const destinations = chooseDestinations(world, 1, { [host.id]: 'pool' }, [review(), review('kelly')]);
    expect(destinations.get(host.id)).toMatchObject({ point: host.home.point, review: 'host', pose: 'seated' });
    const guest = destinations.get(human.id)!;
    expect(guest.review).toBe('guest');
    expect(guest.point).not.toEqual(host.home.point);
    expect(guest.point).not.toEqual(destinations.get('human:kelly')!.point);
    expect(routeBetween(human.home, guest)).toContainEqual(world.suites.find(s => s.room.companyId === 'company')!.door);
    const scene = advanceScene(null, rooms, 1000, undefined, [review()]);
    expect(scene.actors.find(a => a.id === human.id)).toMatchObject({ point: human.home.point, arrived: false });
});
it('returns people to Management after review ends and hides private visits from unauthorized viewers', () => {
    let scene = advanceScene(null, rooms, 1000, undefined, [review()]);
    scene = advanceScene(scene, undefined, 80_000, undefined, [review()]);
    expect(scene.actors.find(a => a.id === 'human:ryan')!.arrived).toBe(true);
    const filtered = visibleSnapshot({ revision: 1, serverTime: 80_000, scene }, new Set());
    expect(JSON.stringify(filtered)).not.toContain('Private review');
    expect(filtered.scene.actors.find(a => a.id === 'human:ryan')!.destination.key).toBe('desk:human:ryan');
    const returning = advanceScene(scene, undefined, 80_001, undefined, []);
    expect(returning.actors.find(a => a.id === 'human:ryan')).toMatchObject({ arrived: false, destination: { key: 'desk:human:ryan' } });
    expect(visibleSnapshot({ revision: 2, serverTime: 80_001, scene: returning }, new Set()).scene.actors.find(a => a.id === 'human:ryan')!.route).toEqual([]);
});
