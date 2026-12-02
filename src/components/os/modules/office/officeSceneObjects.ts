import type { Destination, Point, World } from './officeSimulation';
import { officeTheme, type StudioFeature } from './officeTheme';
import { suiteBackWall, suiteHasExteriorWindow } from './officeArchitecture';

export type ObjectVisit = `object:${string}`;
export type SceneObjectKind = StudioFeature | 'books' | 'plant' | 'magazines' | 'window' | 'noticeboard';
export interface SceneObject {
  id: string; companyId: string; kind: SceneObjectKind; name: string; action: string;
  point: Point; width: number; height: number; destination: Destination;
}
const DETAILS: Record<SceneObjectKind, [string, string]> = {
  books: ['Research library', 'Reading a reference book'], plant: ['Indoor garden', 'Watering the plants'],
  printer: ['Print station', 'Collecting a printout'], arcade: ['Arcade cabinet', 'Playing the arcade'],
  casino: ['Casino research display', 'Studying casino guides and comparing odds'],
  easel: ['Creative easel', 'Sketching at the easel'], model: ['Model workshop', 'Studying the model'],
  awards: ['Ideas & achievements', 'Exploring the display'], magazines: ['Reading nook', 'Browsing the magazines'],
  window: ['Studio window', 'Taking a moment by the window'],
  noticeboard: ['Team planning board', 'Reviewing the team planning board'],
};
/** This is the furniture inventory used by both rendering and server-side seat allocation. */
export function sceneObjects(world: Pick<World, 'suites'>): SceneObject[] {
  return world.suites.flatMap(suite => {
    const theme = officeTheme(suite.room), special = theme.feature;
    const wallObject = suiteHasExteriorWindow(suite) ? 'window' : 'noticeboard';
    const kinds: SceneObjectKind[] = suite.room.relationship === 'client' ? [special, 'plant', wallObject] : ['books', special, 'plant', 'magazines', wallObject];
    return kinds.map((kind, i) => {
      const wall=kind==='window'||kind==='noticeboard';
      const id = `${suite.room.companyId}:${i}`, point = wall?{x:suite.x+suite.w-65,y:suiteBackWall(suite)}:{ x: suite.x + 62 + i * 145, y: suite.y + suite.h - 105 };
      const stand = { x: point.x, y: point.y + (wall?245:32) }, aisleY = wall?stand.y:suite.y + suite.h - 45;
      const hallX = suite.room.relationship === 'client' ? suite.x - 30 : suite.x + suite.w + 30;
      const [name, action] = theme.id === 'gambling' && kind === 'books' ? ['Casino reference library', 'Reading a casino reference guide']
        : theme.id === 'gambling' && kind === 'magazines' ? ['Casino industry reading nook', 'Reading casino industry coverage'] : DETAILS[kind];
      return { id, companyId: suite.room.companyId, kind, name, action, point,
        width: wall?80:kind === 'plant' ? 58 : 100, height: wall?35:kind === 'plant' ? 78 : kind === 'arcade' ? 114 : 100,
        destination: { key: `object:${id}`, point: stand, objectId: id, companyId:suite.room.kind==='management'?undefined:suite.room.companyId, pose: 'idle', facing: 'north', label: action,
          exit: [{ x: stand.x, y: aisleY }, { x: suite.lane, y: aisleY }, { x: suite.lane, y: suite.door.y }, suite.door,
            { x: hallX, y: suite.door.y }, { x: hallX, y: suite.y + suite.h + 30 }, { x: 90, y: suite.y + suite.h + 30 }] },
      } satisfies SceneObject;
    });
  });
}
export function objectDestination(world: World, target: ObjectVisit, companyId: string): Destination | null {
  return sceneObjects(world).find(o => `object:${o.id}` === target && o.companyId === companyId)?.destination ?? null;
}
