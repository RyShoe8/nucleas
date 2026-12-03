import { officeInteraction } from './officeInteraction';
import { COMMONS } from './officeCommons';
import { iso, type Camera } from './gameCamera';
import type { Amenity } from './officeActivities';
import { amenityDestination, studioStyle, DESK_VECTOR, type DeskFacing, type Actor, type World, type Point } from './officeSimulation';
import { sceneObjects, type SceneObject } from './officeSceneObjects';
import { OfficeSpriteAtlas, ART } from './officeSpriteAtlas';
import { characterFrame, type CharacterPose } from './officeCharacter';
import { OfficeStaffSprites } from './officeStaffSprites';
import { casinoDisplaySprite } from './officeCasinoDisplay';
import { buildingArchitecture, suiteArchitecture, suiteBackWall, type Wall, type Doorway } from './officeArchitecture';
import { OfficeBrandSigns, companySignBounds } from './officeBrandSigns';
import { BALL_COLORS, simulateShot, type Recreation, type Ball } from '@/lib/office/recreation';

export type Selection = { kind: 'company' | 'person' | 'amenity' | 'object'; id: string };
export type Hit = { target: Selection; x: number; y: number; w: number; h: number };
type Prop = { point: Point; art: number; width: number; height: number; target?: Selection; facing?: DeskFacing; chair?: boolean; wallObject?: 'window' | 'noticeboard'; casino?: boolean };
const COMMON: Record<Amenity, { point: Point; art: number; width: number; height: number }> = {
  conference: { point: { x: 285, y: 385 }, art: ART.conference, width: 235, height: 150 },
  projector: { point: { x: 285, y: 190 }, art: ART.projector, width: 165, height: 130 },
  pool: { ...COMMONS.pool, art: ART.pool },
  gaming: { ...COMMONS.gaming, art: ART.tv },
  couch: { ...COMMONS.couch, art: ART.sofa },
  coffee: { ...COMMONS.coffee, art: ART.coffee },
  water: { ...COMMONS.water, art: ART.water },
  plant: { point: { x: 1200, y: 140 }, art: ART.plant, width: 70, height: 90 },
  reception: { ...COMMONS.reception, art: ART.reception },
};
const DESK_ART = { north: ART.deskSouth, east: ART.deskEast, south: ART.deskNorth, west: ART.deskWest };
const CHAIR_ART = { north: ART.chairNorth, east: ART.chairEast, south: ART.chairSouth, west: ART.chairWest };
/** Orthographic pixel scene. Static architecture and character frames are bounded caches. */
export class OfficeGameRenderer {
  private ctx!: CanvasRenderingContext2D;
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private width = 0; private height = 0;
  private atlas: OfficeSpriteAtlas;
  private staff: OfficeStaffSprites;
  private world: World | null = null;
  private props: Prop[] = [];
  private objects: SceneObject[] = [];
  private floor: HTMLCanvasElement | null = null;
  private casinoDisplay: HTMLCanvasElement | null = null;
  private floorKey = '';
  private frames = new Map<string, HTMLCanvasElement>();
  private brands: OfficeBrandSigns;
  private shotAt = -1;
  private shots: Ball[][] = [];
  private disposed = false;
  constructor(private invalidate: () => void = () => {}) { this.brands = new OfficeBrandSigns(invalidate); this.atlas = new OfficeSpriteAtlas(invalidate); this.staff = new OfficeStaffSprites(()=>{for(const frame of this.frames.values())frame.width=frame.height=0;this.frames.clear();invalidate();}); }
  private point(p: Point, z = 0) { return iso(p, z, Boolean(this.camera.portrait)); }
  private rect(x: number, y: number, w: number, h: number, color: string) { this.ctx.fillStyle = color; this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
  private plane(x: number, y: number, w: number, h: number, color: string) { const p = this.point({ x, y }); this.rect(p.x, p.y, this.camera.portrait ? h : w, this.camera.portrait ? w : h, color); }
  private visible(p: Point, margin = 150) { const c = this.camera; return p.x * c.zoom + c.x > -margin * c.zoom && p.x * c.zoom + c.x < this.width + margin * c.zoom && p.y * c.zoom + c.y > -margin * c.zoom && p.y * c.zoom + c.y < this.height + margin * c.zoom; }
  private facing(f: DeskFacing): DeskFacing { return this.camera.portrait ? ({ north: 'west', west: 'north', south: 'east', east: 'south' } as const)[f] : f; }
  private label(x: number, y: number, text: string, foreground = '#f5e6c8', background = '#342e35', size = 12, maxWidth = Infinity): Omit<Hit, 'target'> {
    const c = this.ctx, font = Math.max(size, Math.min(40, 10 / this.camera.zoom)); c.font = `600 ${font}px ui-monospace, Consolas, monospace`;
    if(c.measureText(text).width+14>maxWidth){while(text.length>1&&c.measureText(text+'…').width+14>maxWidth)text=text.slice(0,-1);text+='…';}
    const w = Math.ceil(c.measureText(text).width + 14), h = font + 12;
    this.rect(x - w / 2 - 2, y - h - 2, w + 4, h + 4, '#211e29'); this.rect(x - w / 2, y - h, w, h, background);
    c.fillStyle = foreground; c.textAlign = 'center'; c.fillText(text, Math.round(x), Math.round(y - 7));
    return { x: x - w / 2, y: y - h, w, h };
  }
  private prepare(world: World) {
    this.world = world; this.floorKey = ''; this.objects = sceneObjects(world); this.props = [];
    for (const [id, spec] of Object.entries(COMMON)) this.props.push({ ...spec, target: { kind: 'amenity', id } });
    for (let i = 0; i < 6; i++) { const d = amenityDestination('conference', i); this.props.push({ point: d.point, art: CHAIR_ART[d.facing!], facing: d.facing, chair: true, width: 44, height: 62, target: { kind: 'amenity', id: 'conference' } }); }
    for (const p of world.people) {
      const facing = p.home.facing ?? 'north', v = DESK_VECTOR[facing], distance = p.room.relationship === 'client' ? 42 : 56;
      const center = { x: p.home.point.x + v.x * distance, y: p.home.point.y + v.y * distance };
      this.props.push({ point: { x: center.x, y: center.y + 27 }, art: DESK_ART[facing], facing, width: p.room.relationship === 'client' ? 112 : 135, height: 100, target: { kind: 'person', id: p.id } });
      this.props.push({ point: { ...p.home.point }, art: CHAIR_ART[facing], facing, chair: true, width: 43, height: 59, target: { kind: 'person', id: p.id } });
    }
    for (const o of this.objects) this.props.push({ point: o.point, art: o.kind === 'window' || o.kind === 'noticeboard' || o.kind === 'casino' ? 0 : ART[o.kind], wallObject: o.kind === 'window' || o.kind === 'noticeboard' ? o.kind : undefined, casino: o.kind === 'casino', width: o.width, height: o.height, target: { kind: 'object', id: o.id } });
    this.brands.retain(new Set(world.suites.map(s => s.room.logo)));
  }
  private boards(x: number, y: number, w: number, h: number, base: string, wood = true) {
    this.plane(x, y, w, h, base);
    // Integer clusters and staggered joins; generated once per camera change, never per animation tick.
    for (let yy = 0, row = 0; yy < h; yy += 22, row++) {
      for (let xx = -(row % 2) * 60; xx < w; xx += 120) {
        const left = Math.max(0, xx), right = Math.min(w, xx + 120), seed = (row * 17 + Math.floor(xx / 120) * 13 + 77) >>> 0;
        this.plane(x + left, y + yy, right - left, Math.min(2, h - yy), wood ? '#805b453f' : '#26374720');
        this.plane(x + left, y + yy, 2, Math.min(22, h - yy), '#443b3b2a');
        if (wood && right - left > 38) { this.plane(x + left + 8, y + yy + 7, Math.min(65, right - left - 10), 1, '#fff0bf35'); this.plane(x + left + 12, y + yy + 15, 20 + seed % 25, 1, '#89573225'); }
      }
    }
  }
  private rug(x: number, y: number, w: number, h: number, color: string, trim: string) {
    this.plane(x, y, w, h, '#443244'); this.plane(x + 3, y + 3, w - 6, h - 6, trim); this.plane(x + 7, y + 7, w - 14, h - 14, color);
    for (let xx = 15; xx < w - 10; xx += 12) { this.plane(x + xx, y + 10, 4, 2, trim); this.plane(x + xx, y + h - 12, 4, 2, trim); }
    for (let yy = 20; yy < h - 15; yy += 18) { this.plane(x + 10, y + yy, 2, 4, trim); this.plane(x + w - 12, y + yy, 2, 4, trim); }
  }
  private wall(x: number, y: number, w: number, color: string) {
    this.plane(x, y - 36, w, 47, '#463d3c'); this.plane(x + 3, y - 33, w - 6, 36, color);
    this.plane(x + 3, y - 33, w - 6, 3, '#fff2ce'); this.plane(x + 3, y + 3, w - 6, 6, '#996e48'); this.plane(x + 3, y + 3, w - 6, 1, '#d2a371');
    for (let i = 16; i < w - 4; i += 26) this.plane(x + i, y - 29, 1, 29, '#59493e0e');
  }
  private window(x: number, y: number) {
    this.plane(x, y - 33, 80, 35, '#5f443c'); this.plane(x + 4, y - 30, 72, 27, '#aed6df');
    // One consistent exterior view: sky, neighboring rooftops and a planted courtyard.
    this.plane(x + 7, y - 27, 24, 5, '#e7eff0'); this.plane(x + 44, y - 19, 29, 14, '#899eaa');
    for (let i = 0; i < 3; i++) this.plane(x + 48 + i * 8, y - 16, 3, 4, '#dbe8e7');
    this.plane(x + 12, y - 17, 17, 13, '#6b956d'); this.plane(x + 17, y - 21, 8, 17, '#7da777');
    this.plane(x + 4, y - 7, 72, 4, '#a0b284'); this.plane(x + 38, y - 30, 3, 27, '#ece0ba');
    this.plane(x + 3, y - 3, 75, 3, '#e8c68f'); this.plane(x - 3, y - 34, 7, 38, '#c89562'); this.plane(x + 77, y - 34, 7, 38, '#c89562');
  }
  private noticeboard(x: number, y: number) {
    this.plane(x - 3, y - 34, 86, 38, '#594c43'); this.plane(x, y - 31, 80, 32, '#c2a677');
    for (let i = 0; i < 4; i++) {
      const px = x + 5 + i * 18, py = y - 26 + i % 2 * 3;
      this.plane(px, py, 13, 20, i % 2 ? '#efe8d5' : '#d9e4d9'); this.plane(px + 5, py - 1, 3, 3, '#a36350');
      for (let line = 0; line < 3; line++) this.plane(px + 2, py + 6 + line * 4, 8 - line, 1, '#8b9993');
    }
  }
  private partition(wall: Wall) {
    if (wall.tall) { this.wall(wall.x, wall.y, wall.w, '#e0d8c6'); return; }
    this.plane(wall.x + 4, wall.y + 5, wall.w, wall.h, '#28363826');
    this.plane(wall.x, wall.y, wall.w, wall.h, '#6b706b');
    this.plane(wall.x, wall.y, wall.w > wall.h ? wall.w : 3, wall.w > wall.h ? 3 : wall.h, '#ebe7da');
  }
  private doorway(door: Doorway) {
    const horizontal = door.axis === 'x', x = door.x - (horizontal ? door.width / 2 : 0), y = door.y - (horizontal ? 0 : door.width / 2);
    this.plane(x, y, horizontal ? door.width : 8, horizontal ? 8 : door.width, '#d8c4a4');
    for (const offset of [0, door.width - 4]) {
      this.plane(x + (horizontal ? offset : -2), y + (horizontal ? -2 : offset), horizontal ? 4 : 12, horizontal ? 12 : 4, '#87745c');
    }
  }
  private architecture(world: World) {
    // Continuous stone circulation floor, with warmer floors inside the enclosed rooms.
    this.boards(12, 42, world.width - 24, world.height - 54, '#b7bdb9', false);
    this.plane(30, 50, 5, world.height - 76, '#859792');
    this.boards(138, 50, 452, 480, '#bd9976'); this.boards(658, 50, 592, 480, '#c5a17a');
    this.rug(144, 200, 432, 290, '#456b81', '#d6b572'); this.rug(665, 260, 574, 250, '#b1684f', '#e1bd80');
    // Keep the room's wood floor continuous. A tall brick-patterned rectangle behind
    // these sprites reads as a wall and makes the freestanding furniture look mounted.
    // Low floor mats and the sprites' contact shadows establish their floor contact.
    for (const id of ['coffee', 'water'] as const) {
      const { point, width } = COMMONS[id];
      const p = this.point(point), w = id === 'coffee' ? width + 12 : width + 8;
      this.rect(p.x - w / 2 - 2, p.y - 17, w + 4, 40, '#463c3340');
      this.rect(p.x - w / 2, p.y - 19, w, 38, '#524d41');
      this.rect(p.x - w / 2 + 3, p.y - 16, w - 6, 32, '#858270');
      for (let y = p.y - 11; y < p.y + 14; y += 5) this.rect(p.x - w / 2 + 7, y, w - 14, 1, '#686956');
    }
    for (const s of world.suites) {
      const style = studioStyle(s.room), floors = ['#c79a70', '#cab798', '#b49377', '#b3b4ae'];
      const back = suiteBackWall(s);
      this.boards(s.x, back + 8, s.w, s.y + s.h - back - 8, floors[style.seed % floors.length], style.seed % 4 !== 3);
      // A continuous paneled brand wall supports the signs; the entry band stays clear of desks.
      this.plane(s.x + 8, back + 10, s.w - 8, 154, '#ddd5c2');
      for (let x = s.x + 25; x < s.x + s.w - 8; x += 60) this.plane(x, back + 13, 1, 147, '#c5bcaa');
      this.plane(s.x + 8, back + 160, s.w - 8, 4, '#88785d');
      this.plane(s.x + 8, back + 10, s.w - 16, 5, style.accent);
      this.rug(s.x + 22, s.y + s.h - 153, s.w - 50, 133, style.rug, style.trim);
      for (const p of world.people.filter(p => p.room.companyId === s.room.companyId)) {
        const v = DESK_VECTOR[p.home.facing ?? 'north'], d = p.room.relationship === 'client' ? 42 : 56;
        this.rug(p.home.point.x + v.x * d - 65, p.home.point.y + v.y * d - 58, 130, 128, style.rug, style.trim);
      }
    }
    const building = buildingArchitecture(world);
    for (const wall of building.walls) this.partition(wall);
    for (const s of world.suites) {
      const architecture = suiteArchitecture(s);
      for (const wall of architecture.walls) this.partition(wall);
      for (const door of architecture.doors) this.doorway(door);
    }
    for (const door of building.doors) this.doorway(door);
    // Commons windows share the same facade as exterior company windows.
    for (const x of [180, 420, 700, 1000, 1140]) this.window(x, 42);
    this.rug(240, 595, 160, 32, '#79664b', '#dec28a');
  }
  private actorSprite(id: string, f: DeskFacing, pose: CharacterPose, time: number, interactionFrame?: number) {
    const frame = interactionFrame ?? (pose === 'walk' ? Math.floor(time * 9) % 8 : ['idle', 'sit'].includes(pose) ? 0 : Math.floor(time * 3) % 2);
    const key = `${id}:${f}:${pose}:${frame}`; let image = this.frames.get(key);
    if (!image) { image = this.staff.frame(id, f, pose, frame) ?? characterFrame(id, f, pose, frame); this.frames.set(key, image); if (this.frames.size > 384) { const oldest = this.frames.keys().next().value!; const old = this.frames.get(oldest)!; old.width = old.height = 0; this.frames.delete(oldest); } }
    return image;
  }
  private action(id: Amenity, p: Point, actors: Actor[], time: number, motion: boolean, rec?: Recreation) {
    const c = this.ctx, occupied = actors.some(a => a.arrived && a.destination.amenity === id);
    if (id === 'pool' && rec) {
      const shot = rec.pool.lastShot;
      if (shot && shot.at !== this.shotAt) { this.shotAt = shot.at; this.shots = simulateShot(shot.balls, shot.angle, shot.power).frames; }
      const elapsed = shot ? time - shot.at / 1000 : Infinity;
      const balls = shot && elapsed < shot.duration && motion ? this.shots[Math.min(this.shots.length - 1, Math.max(0, Math.floor(elapsed * 30)))] : rec.pool.balls;
      for (const b of balls ?? []) if (!b.pocketed) { const x = Math.round(p.x - COMMONS.pool.width*.38 + b.x / 320 * COMMONS.pool.width*.76), y = Math.round(p.y - COMMONS.pool.height*.807 + b.y / 160 * COMMONS.pool.height*.441); this.rect(x - 3, y - 2, 7, 6, '#272c33'); this.rect(x - 2, y - 3, 5, 5, BALL_COLORS[b.id]); this.rect(x - 1, y - 3, 2, 1, '#fff3c7'); }
    }
    if (id === 'gaming' && rec?.tv.on) { this.rect(p.x - 63, p.y - 127, 126, 57, '#20394b'); for (let i = 0; i < 12; i++) { const open = rec.tv.matched.includes(i) || rec.tv.open.includes(i) && (rec.tv.open.length < 2 || time * 1000 < rec.tv.revealUntil); this.rect(p.x - 52 + i % 4 * 27, p.y - 121 + Math.floor(i / 4) * 16, 20, 11, open ? BALL_COLORS[rec.tv.cards[i] + 1] : '#658a91'); } }
    if (id === 'projector') {
      this.rect(p.x - 53, p.y - 102, 107, 63, '#f2e6c8');
      const people=this.world?.people.filter(p=>!p.desk.human)??[];
      const counts=['working','waiting','idle'].map(state=>people.filter(p=>p.desk.state===state||(state==='idle'&&p.desk.state==='away')).length),max=Math.max(1,...counts);
      const slide=rec?.projectorSlide??0;
      c.font='7px monospace';c.textAlign='center';c.fillStyle='#51463e';c.fillText(['TEAM · WORKING','TEAM · REVIEW','TEAM · AVAILABLE'][slide%3],p.x,p.y-91);
      for(let i=0;i<3;i++){const h=counts[i]/max*31;this.rect(p.x-35+i*29,p.y-49-h,15,h,['#829f94','#c68a60','#658399'][i]);c.fillStyle='#51463e';c.fillText(String(counts[i]),p.x-28+i*29,p.y-42);}
    }
    if ((id === 'coffee' || id === 'water') && occupied && motion) for (let i = 0; i < 3; i++) this.rect(p.x - 25 + i * 7, p.y - 78 - ((time * 8 + i * 9) % 24), 2, 5, '#f7ead0b0');
    if (id === 'plant' && occupied && motion) { c.fillStyle = '#91c9df'; for (let i = 0; i < 3; i++) this.rect(p.x - 16 + i * 9, p.y - 42 + (time * 13 + i * 4) % 25, 2, 3, '#91c9df'); }
  }
  paint(ctx: CanvasRenderingContext2D, world: World, actors: Actor[], time: number, camera: Camera, width: number, height: number, selected: Selection | null, motion: boolean, recreation?: Recreation): Hit[] {
    this.ctx = ctx; this.camera = camera; this.width = width; this.height = height; const hits: Hit[] = [];
    if (world !== this.world) this.prepare(world);
    const key = [width, height, camera.x, camera.y, camera.zoom, camera.portrait].join(':');
    if (!this.floor) this.floor = document.createElement('canvas');
    if (this.floorKey !== key) {
      this.floor.width = width; this.floor.height = height; const c = this.floor.getContext('2d')!;
      this.ctx = c; c.fillStyle = '#282831'; c.fillRect(0, 0, width, height); c.save(); c.translate(camera.x, camera.y); c.scale(camera.zoom, camera.zoom); this.architecture(world); c.restore(); this.ctx = ctx; this.floorKey = key;
    }
    ctx.imageSmoothingEnabled = false; ctx.drawImage(this.floor, 0, 0, width, height); ctx.save(); ctx.translate(camera.x, camera.y); ctx.scale(camera.zoom, camera.zoom);
    const entities: { depth: number; paint: () => void }[] = [];
    for (const prop of this.props) {
      const p = this.point(prop.point); if (!this.visible(p)) continue;
      entities.push({ depth: p.y - (prop.chair ? 3 : 0), paint: () => {
        const art = prop.facing ? (prop.chair ? CHAIR_ART : DESK_ART)[this.facing(prop.facing)] : prop.art;
        if(prop.wallObject) { if (prop.wallObject === 'window') this.window(prop.point.x - 40, prop.point.y); else this.noticeboard(prop.point.x - 40, prop.point.y); }
        else if (prop.casino) { this.casinoDisplay ??= casinoDisplaySprite(); ctx.drawImage(this.casinoDisplay, Math.round(p.x - prop.width / 2), Math.round(p.y - prop.height), prop.width, prop.height); }
        else {
          if (prop.target?.kind === 'amenity' && ['coffee','water','pool','reception'].includes(prop.target.id)) { ctx.fillStyle='#30282035'; ctx.beginPath(); ctx.ellipse(p.x,p.y-2,prop.width*.42,6,0,0,Math.PI*2); ctx.fill(); }
          this.atlas.draw(ctx, art, p.x, p.y, prop.width, prop.height);
        }
        if (prop.target) {
          const corner = this.point({ x: prop.point.x - 43, y: prop.point.y - 34 });
          const box = prop.wallObject ? { x: corner.x, y: corner.y, w: camera.portrait ? 38 : 86, h: camera.portrait ? 86 : 38 } : { x: p.x - prop.width / 2, y: p.y - prop.height, w: prop.width, h: prop.height };
          hits.push({ target: prop.target, ...box });
          if (selected?.kind === prop.target.kind && selected.id === prop.target.id) { ctx.strokeStyle = '#f3d38c'; ctx.lineWidth = 2; ctx.strokeRect(box.x - 3, box.y - 3, box.w + 6, box.h + 6); }
        }
        if (prop.target?.kind === 'amenity') this.action(prop.target.id as Amenity, p, actors, time, motion, recreation);
      } });
    }
    const people = new Map(world.people.map(p => [p.id, p]));
    const badges: { actor: Actor; p: Point; name: string; waiting: number }[] = [];
    for (const actor of actors) {
      const person = people.get(actor.id), p = this.point(actor.point); if (!person || !this.visible(p, 100)) continue;
      const target = actor.route[0], direction = target ? this.point({ x: target.x - actor.point.x, y: target.y - actor.point.y }) : null;
      const interaction = motion ? officeInteraction(actor, actors, time, recreation) : null;
      const facing: DeskFacing = direction ? Math.abs(direction.x) > Math.abs(direction.y) ? direction.x < 0 ? 'west' : 'east' : direction.y < 0 ? 'north' : 'south'
        : this.facing(interaction?.facing ?? actor.destination.facing ?? (actor.destination.view === 'rear' ? 'north' : actor.destination.amenity === 'pool' ? actor.point.x < COMMONS.pool.point.x ? 'east' : 'west' : ['coffee', 'water', 'projector', 'plant'].includes(actor.destination.amenity ?? '') ? 'north' : 'south'));
      const object = actor.destination.objectId ? this.objects.find(o => o.id === actor.destination.objectId) : undefined;
      const pose: CharacterPose = interaction?.pose ?? (!actor.arrived ? 'walk' : object ? object.kind === 'window' ? 'idle' : object.kind === 'noticeboard' ? 'present' : object.kind === 'plant' ? 'water' : object.kind === 'easel' ? 'draw' : object.kind === 'arcade' ? 'arcade' : 'read'
        : actor.destination.review === 'host' ? 'type' : actor.destination.review === 'guest' ? 'discuss'
        : actor.destination.amenity === 'gaming' ? 'game' : actor.destination.amenity === 'plant' ? 'water' : actor.destination.amenity === 'projector' ? 'present'
        : actor.destination.pose === 'seated' ? person.desk.state === 'working' ? 'type' : 'sit' : actor.destination.pose);
      entities.push({ depth: p.y + 1, paint: () => {
        this.rect(p.x - 14, p.y - 4, 28, 6, '#27213140');
        if (selected?.kind === 'person' && selected.id === actor.id) { ctx.strokeStyle = '#f1cf83'; ctx.lineWidth = 2; ctx.strokeRect(p.x - 27, p.y - 94, 54, 96); }
        ctx.drawImage(this.actorSprite(actor.id, facing, pose, motion || !actor.arrived ? time : 0, interaction?.frame), Math.round(p.x - 32), Math.round(p.y - 90), 64, 90);
        hits.push({ target: { kind: 'person', id: actor.id }, x: p.x - 29, y: p.y - 90, w: 58, h: 90 });
      } });
      badges.push({ actor, p, name: person.desk.name, waiting: person.desk.waiting });
    }
    entities.sort((a, b) => a.depth - b.depth).forEach(e => e.paint());
    for (const suite of world.suites) {
      const bounds = companySignBounds(suite, camera.portrait); if (!this.visible({ x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 }, 300)) continue;
      const box = this.brands.draw(ctx, suite, camera, studioStyle(suite.room).accent);
      hits.push({ target: { kind: 'company', id: suite.room.companyId }, ...box });
    }
    const occupied = hits.filter(h => h.target.kind === 'company');
    for (const b of badges) {
      const focus = selected?.kind === 'person' && selected.id === b.actor.id;
      // Overview stays readable; closer views show every employee name and selected activity.
      if (camera.zoom < .32 && !focus && !b.waiting) continue;
      const name = (camera.zoom > .7 || focus ? b.name : b.name.split(' ')[0]) + (b.waiting ? ` · ${b.waiting}` : '');
      const font = Math.max(10, 10 / camera.zoom); ctx.font = `600 ${font}px ui-monospace, Consolas, monospace`; const w = ctx.measureText(name).width + 14;
      let y = b.p.y - 94;
      const overlaps = (h: Omit<Hit, 'target'>) => b.p.x - w / 2 < h.x + h.w && b.p.x + w / 2 > h.x && y > h.y && y - font - 12 < h.y + h.h;
      if (occupied.some(h => h.target.kind === 'company' && overlaps(h))) y = b.p.y + font + 20;
      for (let i = 0; i < 3 && occupied.some(overlaps); i++) y += font + 14;
      const box = this.label(b.p.x, y, name, b.waiting ? '#ffe0a0' : '#f7e9ca', '#38313c', 10); const hit = { target: { kind: 'person' as const, id: b.actor.id }, ...box }; occupied.push(hit); hits.push(hit);
      if (focus) this.label(b.p.x, b.p.y + 27, b.actor.arrived ? b.actor.destination.label : 'Walking to ' + b.actor.destination.label, '#39303f', '#f6e7c7', 11);
    }
    // Place a single shared activity badge after names, so it cannot cover either colleague.
    for (const b of badges) if (b.actor.arrived && b.actor.destination.review === 'host' && camera.zoom > .5 && selected?.id !== b.actor.id) {
      const font = Math.max(10, Math.min(40, 10 / camera.zoom)); ctx.font = `600 ${font}px ui-monospace, Consolas, monospace`;
      const w = ctx.measureText('Reviewing together').width + 14, h = font + 12;
      let y = b.p.y + 26;
      for (let i = 0; i < 8 && occupied.some(box => b.p.x - w / 2 < box.x + box.w && b.p.x + w / 2 > box.x && y > box.y && y - h < box.y + box.h); i++) y += h + 5;
      const box = this.label(b.p.x, y, 'Reviewing together', '#d4eadc', '#2e4940', 10);
      occupied.push({ target: { kind: 'person', id: b.actor.id }, ...box });
    }
    ctx.restore(); return hits;
  }
  dispose() { this.disposed = true; this.atlas.dispose(); this.staff.dispose(); this.brands.dispose(); for (const image of this.frames.values()) image.width = image.height = 0; this.frames.clear(); if (this.floor) this.floor.width = this.floor.height = 0; this.floor = null; if (this.casinoDisplay) this.casinoDisplay.width = this.casinoDisplay.height = 0; this.casinoDisplay = null; this.props = []; this.objects = []; this.shots = []; this.world = null; }
}
