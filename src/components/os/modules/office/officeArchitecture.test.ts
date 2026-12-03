import { describe, expect, it } from 'vitest';
import { buildOffice } from './officeState';
import { makeWorld, amenityDestination, routeBetween, type Point } from './officeSimulation';
import { buildingArchitecture, suiteArchitecture, suiteBackWall, suiteHasExteriorWindow, type Wall } from './officeArchitecture';
import { companySignBounds } from './officeBrandSigns';
import { sceneObjects } from './officeSceneObjects';
import { COMMONS, POOL_PLACES } from './officeCommons';
import { iso } from './gameCamera';

function fixture() {
  const companies = Array.from({ length: 10 }, (_, i) => ({ id: `company-${i}`, name: `Company ${i}`, relationship: i > 6 ? 'client' as const : 'owned' as const }));
  return makeWorld(buildOffice({ companies, jobs: [], activity: [], today: [], assignments: companies.flatMap(c =>
    (['design', 'creative', 'engineering', 'marketing', 'support', 'operations'] as const).map(role => ({ companyId: c.id, role, active: true, displayName: role }))) }));
}

// Check the actual floor footprint, not the decorative height of a cutaway wall.
function crosses(a: Point, b: Point, wall: Wall) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    if (x > wall.x + .1 && x < wall.x + wall.w - .1 && y > wall.y + .1 && y < wall.y + wall.h - .1) return true;
  }
  return false;
}

describe('office building boundaries', () => {
  it('only places outside views on the exterior, with interactive boards on internal walls', () => {
    const world = fixture(), objects = sceneObjects(world);
    expect(world.suites.some(suiteHasExteriorWindow)).toBe(true);
    expect(world.suites.some(s => !suiteHasExteriorWindow(s))).toBe(true);
    for (const s of world.suites) {
      const wall = objects.find(o => o.companyId === s.room.companyId && ['window', 'noticeboard'].includes(o.kind))!;
      expect(wall.kind).toBe(suiteHasExteriorWindow(s) ? 'window' : 'noticeboard');
      expect(wall.point.y).toBe(suiteBackWall(s));
      expect(wall.destination.objectId).toBe(wall.id);
    }
  });

  it.each([false,true])('keeps pool players visible and equipment inside the room (portrait=%s)',portrait=>{
    const table=iso(COMMONS.pool.point,0,portrait);
    for(const place of POOL_PLACES){
      const p=iso(place,0,portrait);
      expect(p.x+32<=table.x-COMMONS.pool.width/2 || p.x-32>=table.x+COMMONS.pool.width/2 || p.y<=table.y-COMMONS.pool.height || p.y-90>=table.y).toBe(true);
    }
    const corner=iso({x:650,y:42},0,portrait);
    for(const name of ['coffee','water'] as const){
      const prop=COMMONS[name],p=iso(prop.point,0,portrait);
      expect(p.y-prop.height).toBeGreaterThan(corner.y+12);
      expect(p.x-prop.width/2).toBeGreaterThan(corner.x+12);
    }
    const desk=iso(COMMONS.reception.point,0,portrait);
    const door=iso({x:530,y:530},0,portrait);
    expect(door.x+36<desk.x-COMMONS.reception.width/2 || door.x-36>desk.x+COMMONS.reception.width/2 || door.y<desk.y-COMMONS.reception.height || door.y>desk.y).toBe(true);
  });

  it('keeps every desk, object and shared-room exit clear of physical partitions', () => {
    const world = fixture(), walls = [...buildingArchitecture(world).walls, ...world.suites.flatMap(s => suiteArchitecture(s).walls)];
    const destinations = [...world.people.map(p => p.home), ...sceneObjects(world).map(o => o.destination),
      ...Array.from({ length: 6 }, (_, i) => amenityDestination('conference', i)),
      ...(['projector', 'pool', 'gaming', 'couch', 'coffee', 'water', 'plant', 'reception'] as const).flatMap(a =>
        Array.from({ length: a === 'pool' || a === 'coffee' || a === 'water' ? 2 : a === 'gaming' || a === 'couch' ? 3 : 1 }, (_, i) => amenityDestination(a, i)))];
    for (const destination of destinations) {
      const route = [destination.point, ...destination.exit];
      for (let i = 1; i < route.length; i++) for (const wall of walls) {
        expect(crosses(route[i - 1], route[i], wall), `${destination.key}: ${JSON.stringify([route[i - 1], route[i], wall])}`).toBe(false);
      }
    }
  });

  it.each([false, true])('keeps upright company signs clear of staff and within each room (portrait=%s)', portrait => {
    const world = fixture();
    for (const suite of world.suites) {
      const box = companySignBounds(suite, portrait), corner = iso({ x: suite.x, y: suite.y }, 0, portrait);
      expect(box.x).toBeGreaterThan(corner.x);
      expect(box.y).toBeGreaterThan(corner.y);
      expect(box.x + box.w).toBeLessThan(corner.x + (portrait ? suite.h : suite.w));
      expect(box.y + box.h).toBeLessThan(corner.y + (portrait ? suite.w : suite.h));
      for (const person of world.people.filter(p => p.room.companyId === suite.room.companyId)) {
        const p = iso(person.home.point, 0, portrait);
        expect(p.x - 32 >= box.x + box.w || p.x + 32 <= box.x || p.y - 90 >= box.y + box.h || p.y <= box.y).toBe(true);
      }
      for (const object of sceneObjects(world).filter(o => o.companyId === suite.room.companyId)) {
        const p = iso(object.destination.point, 0, portrait);
        expect(p.x - 32 >= box.x + box.w || p.x + 32 <= box.x || p.y - 90 >= box.y + box.h || p.y <= box.y).toBe(true);
      }
    }
  });

  it('walks between offices by the shortest hallway route without crossing walls', () => {
    const world = fixture(), walls = [...buildingArchitecture(world).walls, ...world.suites.flatMap(s => suiteArchitecture(s).walls)];
    const length = (points: Point[]) => points.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0, 0);
    const homes = world.suites.map(s => world.people.find(p => p.room.companyId === s.room.companyId)!.home);
    const targets = [...homes, amenityDestination('pool', 0), amenityDestination('conference', 0), amenityDestination('reception', 0)];
    for (const from of targets) for (const to of targets) {
      if (from === to) continue;
      const route = [from.point, ...routeBetween(from, to, world)];
      expect(route.at(-1)).toEqual(to.point);
      for (let i = 1; i < route.length; i++) for (const wall of walls)
        expect(crosses(route[i - 1], route[i], wall), `${from.key} -> ${to.key}: ${JSON.stringify([route[i - 1], route[i]])}`).toBe(false);
      // Never longer than the old walk out to the far-left spine and back.
      expect(length(route)).toBeLessThanOrEqual(length([from.point, ...routeBetween(from, to)]) + 1);
    }
    // Neighbouring offices are next door, not a trip around the building.
    const [a, b] = world.suites.filter(s => s.y === world.suites[2].y && s.room.relationship !== 'client');
    const fromA = homes[world.suites.indexOf(a)], toB = homes[world.suites.indexOf(b)];
    expect(length([fromA.point, ...routeBetween(fromA, toB, world)])).toBeLessThan(length([fromA.point, ...routeBetween(fromA, toB)]) * 0.75);
  });
});
