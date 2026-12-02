import { employeeAppearance } from '@/lib/companies/employeeIdentity';
import type { DeskFacing } from './officeSimulation';
export type CharacterPose = 'walk' | 'sit' | 'type' | 'pool' | 'coffee' | 'idle' | 'game' | 'arcade' | 'read' | 'water' | 'draw' | 'present' | 'discuss' | 'talk-seated' | 'listen-seated';
export const CHARACTER_SIZE = { width: 40, height: 56 };
const shade = (hex: string, factor: number) => '#' + [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * factor)).toString(16).padStart(2, '0')).join('');
/** Original pixel clusters, not a scaled vector figure. Frames are baked and reused. */
export function characterFrame(id: string, facing: DeskFacing, pose: CharacterPose, frame: number) {
  const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 56;
  const c = canvas.getContext('2d')!, a = employeeAppearance(id), head = a.fallbackHead;
  const ink = '#302833', skin = a.skin, sh = shade(skin, .75), hi = shade(skin, 1.12);
  const hair = a.hair, hairDark = shade(hair, .63), hairLight = shade(hair, 1.25);
  const shirt = `hsl(${a.shirtHue} 43% 49%)`, light = `hsl(${a.shirtHue} 43% 62%)`, dark = `hsl(${a.shirtHue} 38% 31%)`;
  const side = facing === 'east' || facing === 'west', rear = facing === 'north', sitting = ['sit', 'type', 'game', 'talk-seated', 'listen-seated'].includes(pose);
  const stride = pose === 'walk' ? [0, 1, 2, 1, 0, -1, -2, -1][frame % 8] : 0;
  const bob = pose === 'walk' && frame % 4 === 1 ? -1 : 0, lift = sitting ? 7 : 0;
  if (facing === 'west') { c.translate(40, 0); c.scale(-1, 1); }
  const r = (x: number, y: number, w: number, h: number, color: string) => { c.fillStyle = color; c.fillRect(x, y + lift + bob, w, h); };
  if (!sitting) for (const [x, step] of [[side ? 17 : 13, stride], [23, -stride]]) {
    r(x, 40, 6, 10 + step, ink); r(x + 1, 41, 4, 8 + step, '#4d536b'); r(x + 1, 42, 1, 6, '#6b7188');
    r(x, 49 + step, side ? 9 : 7, 4, '#2d2b38'); r(x + 1, 49 + step, 5, 1, '#8c8993'); r(x, 52 + step, 7, 1, '#b5a99d');
  } else { r(12, 36, 17, 7, ink); r(13, 37, 15, 4, '#50556c'); r(13, 42, 5, 3, '#302f3a'); r(24, 42, 7, 3, '#302f3a'); }
  r(12, 27, 17, 15, ink); r(13, 28, 15, 12, shirt); r(14, 29, 3, 9, light); r(26, 28, 2, 12, dark);
  r(14, 40, 13, 2, dark); r(17, 27, 7, 4, sh); r(17, 29, 7, 2, '#ecdfbf');
  if (a.outfit === 0) { r(15, 29, 3, 11, dark); r(23, 29, 3, 11, dark); r(20, 31, 1, 8, '#dac694'); }
  if (a.outfit === 1) { r(14, 28, 3, 5, dark); r(24, 28, 3, 5, dark); r(18, 37, 6, 2, dark); r(18, 31, 1, 4, '#e1d8c1'); r(23, 31, 1, 4, '#e1d8c1'); }
  if (a.outfit === 2) { r(16, 34, 9, 1, '#ece1c9'); r(16, 36, 9, 1, '#ece1c9'); }
  if (a.outfit === 3) { r(20, 30, 1, 10, '#e1cead'); r(21, 32, 1, 1, ink); r(21, 36, 1, 1, ink); }
  if (a.outfit === 4) { r(13, 30, 3, 10, '#e4d4b3'); r(25, 30, 3, 10, '#e4d4b3'); r(17, 32, 6, 7, dark); }
  if (a.outfit === 5) { r(10, 37, 21, 6, ink); r(11, 37, 19, 4, shirt); r(12, 40, 17, 1, dark); }
  const busy = ['type', 'game', 'read', 'draw', 'water', 'pool', 'present'].includes(pose), hands = busy ? frame % 2 : 0;
  for (const [x, step] of [[side ? 14 : 9, stride], [28, -stride]]) {
    r(x, 29, 4, busy ? 7 : 9 + step, ink); r(x + 1, 30, 3, 6, shirt); r(x + 1, busy ? 35 + hands : 37 + step, 3, 4, skin);
  }
  r(11, 8, 19, 17, ink); r(9, 13, 23, 8, ink); r(12, 7, 17, 20, ink);
  r(12, 9, 17, 15, skin); r(14, 24, 13, 2, sh); r(10, 14, 2, 5, skin); r(29, 14, 2, 5, sh);
  r(13, 10, 4, 8, hi); r(27, 12, 2, 11, sh); r(15, 25, 10, 1, skin);
  if (rear) { r(11, 8, 19, 16, hairDark); r(12, 7, 16, 16, hair); r(13, 10, 4, 11, hairLight); r(27, 11, 2, 10, hairDark); r(16, 22, 10, 3, hairDark); }
  else if (side) { r(28, 16, 5, 4, skin); r(31, 18, 2, 2, sh); r(25, 14, 4, 1, hairDark); r(26, 16, 3, 3, '#fff0d5'); r(28, 16, 2, 3, ink); r(27, 22, 4, 1, '#8c4b46'); }
  else { r(14, 14, 5, 1, hairDark); r(23, 14, 4, 1, hairDark); r(14, 16, 5, 3, '#fff2dd'); r(23, 16, 4, 3, '#fff2dd'); r(16, 16, 2, 3, ink); r(24, 16, 2, 3, ink); r(16, 16, 1, 1, '#fff'); r(24, 16, 1, 1, '#fff'); r(20, 18, 2, 3, sh); r(18, 23, 6, 1, '#884c44'); r(19, 24, 4, 1, hi); }
  r(12, 5, 16, 5, hairDark); r(10, 8, 20, 4, hair); r(13, 5, 13, 4, hair); r(13, 6, 8, 1, hairLight);
  if (head === 0) { r(11, 10, 4, 4, hair); r(13, 9, 9, 3, hair); r(25, 11, 4, 3, hairDark); }
  if (head === 1) { r(9, 10, 4, 18, hair); r(29, 10, 3, 20, hairDark); r(9, 25, 6, 5, hair); r(10, 12, 1, 14, hairLight); }
  if (head === 2) { for (let i = 0; i < 5; i++) { r(10 + i * 4, 4 + i % 2, 4, 6, hair); r(11 + i * 4, 4 + i % 2, 2, 1, hairLight); } r(9, 10, 3, 6, hair); }
  if (head === 3) { r(17, 1, 8, 5, ink); r(18, 2, 6, 4, hair); r(19, 2, 3, 1, hairLight); r(10, 10, 3, 3, hair); }
  if (head === 4) { r(11, 8, 4, 4, hairDark); r(15, 7, 12, 3, hairLight); r(12, 10, 4, 3, hair); }
  if (head === 5) { r(13, 8, 15, 3, hairLight); r(11, 10, 3, 5, hair); r(27, 10, 3, 5, hairDark); }
  if (a.accessory === 0 && !rear) { r(side ? 24 : 13, 15, 7, 1, ink); r(side ? 24 : 13, 19, 7, 1, ink); r(side ? 24 : 13, 16, 1, 3, ink); r(side ? 30 : 19, 16, 1, 3, ink); if (!side) { r(22, 15, 7, 1, ink); r(22, 19, 7, 1, ink); r(22, 16, 1, 3, ink); r(28, 16, 1, 3, ink); r(20, 16, 2, 1, ink); } }
  if (a.accessory === 1) { r(9, 14, 2, 5, '#d2b15d'); r(10, 18, 2, 2, '#f6d887'); }
  if (a.accessory === 3 && !rear) { r(side ? 26 : 15, 23, side ? 4 : 12, 2, hairDark); r(18, 25, 7, 1, hairDark); }
  if (pose === 'coffee') { r(28, 24 + frame % 2 * 4, 6, 7, ink); r(29, 25 + frame % 2 * 4, 4, 5, '#f3e4bd'); r(33, 26 + frame % 2 * 4, 2, 3, '#e4cca1'); }
  if (pose === 'read' || pose === 'listen-seated') { r(10, 34, 21, 9, '#3c3543'); r(11, 35, 9, 6, '#f2dfb4'); r(21, 35, 9, 6, '#e5cfa0'); r(20, 35, 1, 7, '#927756'); r(13, 37, 5, 1, '#ab9471'); }
  if (pose === 'discuss' || pose === 'talk-seated') { r(10, 33, 12, 10, '#454453'); r(11, 34, 10, 8, '#eddfb7'); r(13, 36, 6, 1, '#aa997b'); r(29, 29 - frame % 2 * 3, 6, 3, skin); }
  if (pose === 'game') { r(12, 36, 18, 5, '#282a3c'); r(13, 37, 4, 1, '#d3d8d2'); r(15, 36, 1, 3, '#d3d8d2'); r(25, 37, 2, 2, '#dc8b62'); }
  if (pose === 'water') { r(28, 34, 7, 7, '#769da9'); r(34, 32, 4, 3, '#b5d1c9'); r(28, 32, 4, 2, '#a1bec3'); r(37, 34 + frame % 2, 1, 4, '#a8d9e1'); }
  if (pose === 'draw' || pose === 'present') { r(31, 28 - frame % 2 * 2, 1, 12, '#e0ba6d'); r(31, 27 - frame % 2 * 2, 1, 2, '#d86f51'); }
  if (pose === 'pool') { r(33, 16 - frame % 2, 1, 35, '#b28b51'); r(34, 16 - frame % 2, 1, 35, '#e4c28b'); r(33, 15 - frame % 2, 2, 2, '#99d3ce'); }
  return canvas;
}
