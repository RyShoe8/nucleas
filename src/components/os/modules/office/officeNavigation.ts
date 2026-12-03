import type { Point, World } from './officeSimulation';
import { buildingArchitecture, suiteArchitecture, type Wall } from './officeArchitecture';

/** Walkable hallway floor as a coarse grid; rooms are only entered through their own exit routes. */
const CELL = 10, CLEARANCE = 8, TURN = 40;
type Rect = { x: number; y: number; w: number; h: number };
export interface HallwayGrid { columns: number; rows: number; blocked: Uint8Array; rooms: Rect[] }
const COMMONS_ROOMS: Rect[] = [{ x: 130, y: 42, w: 468, h: 496 }, { x: 650, y: 42, w: 608, h: 496 }];

const grids = new WeakMap<object, HallwayGrid>();
export function hallwayGrid(world: Pick<World, 'width' | 'height' | 'suites'>): HallwayGrid {
  const cached = grids.get(world.suites);
  if (cached) return cached;
  const columns = Math.ceil(world.width / CELL) + 1, rows = Math.ceil(world.height / CELL) + 1;
  const blocked = new Uint8Array(columns * rows);
  const rooms = [...COMMONS_ROOMS, ...world.suites.map(s => ({ x: s.x, y: s.y, w: s.w + 8, h: s.h + 8 }))];
  const walls: Wall[] = [...buildingArchitecture(world).walls, ...world.suites.flatMap(s => suiteArchitecture(s).walls)];
  const fill = (r: Rect, pad: number) => {
    for (let gy = Math.max(0, Math.ceil((r.y - pad) / CELL)); gy < rows && gy * CELL <= r.y + r.h + pad; gy++)
      for (let gx = Math.max(0, Math.ceil((r.x - pad) / CELL)); gx < columns && gx * CELL <= r.x + r.w + pad; gx++) blocked[gy * columns + gx] = 1;
  };
  for (const room of rooms) fill(room, 0);
  for (const wall of walls) fill(wall, CLEARANCE);
  const grid = { columns, rows, blocked, rooms };
  grids.set(world.suites, grid);
  return grid;
}

export const insideRoom = (grid: HallwayGrid, p: Point) => grid.rooms.some(r => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h);

function nearestOpen(grid: HallwayGrid, p: Point): number | null {
  const cx = Math.round(p.x / CELL), cy = Math.round(p.y / CELL);
  for (let r = 0; r <= 4; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const x = cx + dx, y = cy + dy;
    if (x >= 0 && y >= 0 && x < grid.columns && y < grid.rows && !grid.blocked[y * grid.columns + x]) return y * grid.columns + x;
  }
  return null;
}

/** Shortest hallway walk between two doorsteps (A*, few turns). Returns corner points, or null if unreachable. */
export function hallwayPath(grid: HallwayGrid, from: Point, to: Point): Point[] | null {
  const start = nearestOpen(grid, from), goal = nearestOpen(grid, to);
  if (start === null || goal === null) return null;
  const { columns } = grid, gx = goal % columns, gy = Math.floor(goal / columns);
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // State = cell * 4 + heading, so turns can carry a small cost.
  const cost = new Map<number, number>(), parent = new Map<number, number>();
  const open: [number, number][] = [];
  const push = (f: number, s: number) => { open.push([f, s]); let i = open.length - 1; while (i) { const j = (i - 1) >> 1; if (open[j][0] <= open[i][0]) break; [open[i], open[j]] = [open[j], open[i]]; i = j; } };
  const pop = () => { const top = open[0], last = open.pop()!; if (open.length) { open[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < open.length && open[l][0] < open[m][0]) m = l; if (r < open.length && open[r][0] < open[m][0]) m = r; if (m === i) break; [open[i], open[m]] = [open[m], open[i]]; i = m; } } return top; };
  const h = (c: number) => (Math.abs(c % columns - gx) + Math.abs(Math.floor(c / columns) - gy)) * CELL;
  for (let d = 0; d < 4; d++) { cost.set(start * 4 + d, 0); push(h(start), start * 4 + d); }
  let end: number | null = null;
  while (open.length) {
    const [f, state] = pop(), cell = state >> 2, heading = state & 3, g = cost.get(state)!;
    if (f > g + h(cell)) continue;
    if (cell === goal) { end = state; break; }
    const x = cell % columns, y = Math.floor(cell / columns);
    steps.forEach(([dx, dy], d) => {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= columns || ny >= grid.rows) return;
      const next = ny * columns + nx;
      if (grid.blocked[next]) return;
      const ng = g + CELL + (d === heading ? 0 : TURN), ns = next * 4 + d;
      if (ng < (cost.get(ns) ?? Infinity)) { cost.set(ns, ng); parent.set(ns, state); push(ng + h(next), ns); }
    });
  }
  if (end === null) return null;
  const cells: number[] = [];
  for (let s: number | undefined = end; s !== undefined; s = parent.get(s)) cells.push(s >> 2);
  cells.reverse();
  const points = cells.map(c => ({ x: (c % columns) * CELL, y: Math.floor(c / columns) * CELL }));
  // Keep only corners: straight runs collapse to their ends.
  return points.filter((p, i) => i === 0 || i === points.length - 1 ||
    (points[i - 1].x === p.x) !== (points[i + 1].x === p.x) || (points[i - 1].y === p.y) !== (points[i + 1].y === p.y));
}
