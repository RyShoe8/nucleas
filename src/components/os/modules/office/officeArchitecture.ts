import type { Suite, World } from './officeSimulation';

export type Wall = { x: number; y: number; w: number; h: number; tall?: boolean };
export type Doorway = { x: number; y: number; axis: 'x' | 'y'; width: number };
export const EXTERIOR_NORTH = 42;
export const FIRST_DESK_ROW = 350;

/** Only the first row touches the building's north facade. All other back walls are internal. */
export const suiteHasExteriorWindow = (suite: Suite) => suite.y === 30;
export const suiteBackWall = (suite: Suite) => suiteHasExteriorWindow(suite) ? EXTERIOR_NORTH : suite.y + 35;

export function suiteArchitecture(s: Suite): { walls: Wall[]; doors: Doorway[] } {
  const back = suiteBackWall(s), bottom = s.y + s.h, client = s.room.relationship === 'client';
  const doorX = client ? s.x : s.x + s.w, solidX = client ? s.x + s.w : s.x;
  const gap = 60;
  return {
    walls: [
      { x: s.x, y: back, w: s.w, h: 8, tall: true },
      { x: s.x, y: bottom, w: s.w, h: 8 },
      { x: solidX, y: back, w: 8, h: bottom - back },
      { x: doorX, y: back, w: 8, h: s.door.y - gap / 2 - back },
      { x: doorX, y: s.door.y + gap / 2, w: 8, h: bottom - s.door.y - gap / 2 },
    ],
    doors: [{ x: doorX, y: s.door.y, axis: 'y', width: gap }],
  };
}

/** Shared rooms use the same openings that the staff's routes pass through. */
export function buildingArchitecture(world: Pick<World, 'width' | 'height'>): { walls: Wall[]; doors: Doorway[] } {
  const walls: Wall[] = [
    { x: 12, y: EXTERIOR_NORTH, w: world.width - 24, h: 8, tall: true },
    { x: 12, y: EXTERIOR_NORTH, w: 8, h: world.height - EXTERIOR_NORTH - 12 },
    { x: world.width - 20, y: EXTERIOR_NORTH, w: 8, h: world.height - EXTERIOR_NORTH - 12 },
    { x: 12, y: world.height - 20, w: 42, h: 8 },
    { x: 126, y: world.height - 20, w: world.width - 138, h: 8 },
  ];
  const doors: Doorway[] = [{ x: 90, y: world.height - 20, axis: 'x', width: 72 }];
  for (const room of [{ left: 130, right: 590, door: 530 }, { left: 650, right: 1250, door: 980 }]) {
    walls.push(
      { x: room.left, y: EXTERIOR_NORTH, w: 8, h: 488 },
      { x: room.right, y: EXTERIOR_NORTH, w: 8, h: 488 },
      { x: room.left, y: 530, w: room.door - 36 - room.left, h: 8 },
      { x: room.door + 36, y: 530, w: room.right - room.door - 36, h: 8 },
    );
    doors.push({ x: room.door, y: 530, axis: 'x', width: 72 });
  }
  return { walls, doors };
}
