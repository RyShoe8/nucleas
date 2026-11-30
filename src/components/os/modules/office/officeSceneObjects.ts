import type { Destination, Point, World } from './officeSimulation';

export type ObjectVisit = `object:${string}`;
export type SceneObjectKind = 'books' | 'plant' | 'printer' | 'arcade' | 'easel' | 'model' | 'awards' | 'magazines' | 'window';
export interface SceneObject {
  id: string; companyId: string; kind: SceneObjectKind; name: string; action: string;
  point: Point; width: number; height: number; destination: Destination;
}
const DETAILS: Record<SceneObjectKind, [string, string]> = {
  books: ['Research library', 'Reading a reference book'], plant: ['Indoor garden', 'Watering the plants'],
  printer: ['Print station', 'Collecting a printout'], arcade: ['Arcade cabinet', 'Playing the arcade'],
  easel: ['Creative easel', 'Sketching at the easel'], model: ['Model workshop', 'Studying the model'],
  awards: ['Ideas & achievements', 'Exploring the display'], magazines: ['Reading nook', 'Browsing the magazines'],
  window: ['Studio window', 'Taking a moment by the window'],
};
/** This is the furniture inventory used by both rendering and server-side seat allocation. */
export function sceneObjects(world: Pick<World, 'suites'>): SceneObject[] {
  return world.suites.flatMap(suite => {
    const topic = `${suite.room.name} ${suite.room.description ?? ''} ${suite.room.domain ?? ''}`.toLowerCase();
    const special: SceneObjectKind = /game|play|sport|casino/.test(topic) ? 'arcade'
      : /home|house|gutter|build|hearth/.test(topic) ? 'model'
      : /design|media|creative|demo|content/.test(topic) ? 'easel'
      : /pay|finance|tailnote|email/.test(topic) ? 'printer' : 'awards';
    const kinds: SceneObjectKind[] = suite.room.relationship === 'client' ? [special, 'plant', 'window'] : ['books', special, 'plant', 'magazines', 'window'];
    return kinds.map((kind, i) => {
      const window=kind==='window';
      const id = `${suite.room.companyId}:${i}`, point = window?{x:suite.x+(suite.room.relationship==='client'?60:suite.w-85),y:suite.y+36}:{ x: suite.x + 62 + i * 145, y: suite.y + suite.h - 105 };
      const stand = { x: point.x, y: point.y + (window?65:32) }, aisleY = window?stand.y:suite.y + suite.h - 45;
      const hallX = suite.room.relationship === 'client' ? suite.x - 30 : suite.x + suite.w + 30;
      return { id, companyId: suite.room.companyId, kind, name: DETAILS[kind][0], action: DETAILS[kind][1], point,
        width: window?80:kind === 'plant' ? 58 : 100, height: window?35:kind === 'plant' ? 78 : kind === 'arcade' ? 114 : 100,
        destination: { key: `object:${id}`, point: stand, objectId: id, pose: 'idle', facing: 'north', label: DETAILS[kind][1],
          exit: [{ x: stand.x, y: aisleY }, { x: suite.lane, y: aisleY }, { x: suite.lane, y: suite.door.y }, suite.door,
            { x: hallX, y: suite.door.y }, { x: hallX, y: suite.y + suite.h + 30 }, { x: 90, y: suite.y + suite.h + 30 }] },
      } satisfies SceneObject;
    });
  });
}
export function objectDestination(world: World, target: ObjectVisit, companyId: string): Destination | null {
  return sceneObjects(world).find(o => `object:${o.id}` === target && o.companyId === companyId)?.destination ?? null;
}
