/** Builds the 3D office's scene data (public/office3d/office.js) from the organization's real teammates, people and companies. */
import type { TeamRole } from '@/lib/companies/teamRoles';

export type Look = Record<string, string>;
/** Starting looks until someone customizes them: distinct per role, from the approved prototype. */
export const DEFAULT_MATE_LOOKS: Record<string, Look> = {
 "marketing": {
  "skin": "#e7b48f",
  "hair": "bun",
  "hairColor": "#2d1f17",
  "eyes": "#3d6b45",
  "body": "slim",
  "top": "blazer",
  "topColor": "#e2603e",
  "bottom": "skirt",
  "pants": "#2b2f3a",
  "extra": "headset",
  "accColor": "#222222"
 },
 "content": {
  "skin": "#a8714d",
  "hair": "sidepart",
  "hairColor": "#14100e",
  "body": "average",
  "top": "sweater",
  "topColor": "#3d7fe0",
  "bottom": "trousers",
  "pants": "#3a3326",
  "glasses": "square",
  "facial": "stubble"
 },
 "design": {
  "skin": "#f1c9a5",
  "hair": "wavy",
  "hairColor": "#8a4b26",
  "eyes": "#2f5d7c",
  "body": "curvy",
  "top": "shirt",
  "topColor": "#f1e7da",
  "bottom": "jeans",
  "pants": "#3c5a80",
  "extra": "earrings"
 },
 "creative": {
  "skin": "#d9a07c",
  "hair": "curly",
  "hairColor": "#e1c27a",
  "body": "slim",
  "top": "hoodie",
  "topColor": "#8e3f73",
  "bottom": "jeans",
  "pants": "#33302c",
  "glasses": "round"
 },
 "video": {
  "skin": "#5e3c2c",
  "hair": "afro",
  "hairColor": "#1b1310",
  "body": "broad",
  "top": "tee",
  "topColor": "#d86aa8",
  "bottom": "shorts",
  "pants": "#25282d",
  "facial": "goatee",
  "extra": "headphones",
  "accColor": "#222222"
 },
 "engineering": {
  "skin": "#efc3a0",
  "hair": "beanie",
  "hairColor": "#3c2b22",
  "body": "average",
  "top": "hoodie",
  "topColor": "#169c9c",
  "bottom": "jeans",
  "pants": "#2b2f3a",
  "glasses": "square",
  "facial": "beard",
  "accColor": "#2b2f33"
 },
 "support": {
  "skin": "#c58c63",
  "hair": "ponytail",
  "hairColor": "#2a1c14",
  "eyes": "#5a3a1e",
  "body": "curvy",
  "top": "tee",
  "topColor": "#d39a1f",
  "bottom": "trousers",
  "pants": "#3a3326",
  "extra": "headset",
  "accColor": "#d39a1f"
 },
 "operations": {
  "skin": "#e8c2a0",
  "hair": "buzz",
  "hairColor": "#8a8a8a",
  "body": "broad",
  "top": "blazer",
  "topColor": "#55606b",
  "pants": "#2b2f33",
  "glasses": "square",
  "facial": "beard",
  "extra": "tie",
  "accColor": "#169c9c"
 }
};
export const DEFAULT_HUMAN_LOOKS: Look[] = [
 {
  "skin": "#e9bb98",
  "hair": "short",
  "hairColor": "#4a3426",
  "eyes": "#2f5d7c",
  "body": "average",
  "top": "tee",
  "topColor": "#2c6b4b",
  "bottom": "jeans",
  "pants": "#2f3a4a",
  "facial": "beard",
  "extra": "lanyard",
  "accColor": "#2c6b4b"
 },
 {
  "skin": "#f0cfb0",
  "hair": "long",
  "hairColor": "#c5ad74",
  "eyes": "#2f5d7c",
  "body": "slim",
  "top": "sweater",
  "topColor": "#b4569a",
  "bottom": "trousers",
  "pants": "#2b2f3a",
  "extra": "earrings"
 },
 {
  "skin": "#dfb08c",
  "hair": "crop",
  "hairColor": "#302a25",
  "body": "broad",
  "top": "shirt",
  "topColor": "#5a5fd6",
  "bottom": "trousers",
  "pants": "#33302c",
  "glasses": "round",
  "facial": "stubble"
 },
 {
  "skin": "#c28c66",
  "hair": "cap",
  "hairColor": "#1d1611",
  "body": "average",
  "top": "hoodie",
  "topColor": "#b86e2a",
  "bottom": "jeans",
  "pants": "#3c5a80",
  "facial": "mustache",
  "accColor": "#2c6b4b"
 }
];
const TEAM_LAYOUT = [
 {
  "id": "marketing",
  "name": "Marketing",
  "c": "#e2603e",
  "pod": [
   -24,
   -7
  ],
  "about": "Audience growth, links, campaigns and brand voice.",
  "roles": [
   "marketing"
  ]
 },
 {
  "id": "content",
  "name": "Content",
  "c": "#3d7fe0",
  "pod": [
   -12,
   -7
  ],
  "about": "Articles, reviews and social posts.",
  "roles": [
   "content"
  ]
 },
 {
  "id": "creative",
  "name": "Creative",
  "c": "#c0569e",
  "pod": [
   0.5,
   -7
  ],
  "about": "Product design, brand assets and video.",
  "roles": [
   "design",
   "creative",
   "video"
  ]
 },
 {
  "id": "engineering",
  "name": "Engineering",
  "c": "#169c9c",
  "pod": [
   -24,
   5
  ],
  "about": "Code, architecture and delivery.",
  "roles": [
   "engineering"
  ]
 },
 {
  "id": "support",
  "name": "Support",
  "c": "#d39a1f",
  "pod": [
   -12,
   5
  ],
  "about": "Customer conversations across channels.",
  "roles": [
   "support"
  ]
 },
 {
  "id": "operations",
  "name": "Operations",
  "c": "#6f8091",
  "pod": [
   0.5,
   5
  ],
  "about": "Spend, efficiency and workflow health.",
  "roles": [
   "operations"
  ]
 }
] as const;

export interface MateInput { role: TeamRole; name: string; roleName: string; look: Look | null; showBreaks: boolean }
export interface PersonInput { id: string; name: string; title?: string; role: string; look?: Look | null }
export interface CompanyInput { id: string; name: string; relationship: string; domain?: string }
export interface WorkInput { role: string; title: string }

const PALETTE = ['#2c6b4b', '#1f8a4c', '#6f62f0', '#e0663f', '#2f86c9', '#b4569a', '#d39a1f', '#169c9c'];
const hash = (s: string) => [...s].reduce((n, c) => (Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261);

/** Scene data: eight teammate desks in six pods, up to four people in the management suite, a showcase poster per company. */
export function buildOfficeData(input: { mates: MateInput[]; people: PersonInput[]; you: string; slots?: (string|null)[]; companies: CompanyInput[]; working: WorkInput[] }) {
  const byRole = new Map(input.mates.map(m => [m.role, m]));
  const TEAMS = TEAM_LAYOUT.map(t => ({ id: t.id, name: t.name, c: t.c, pod: [...t.pod], about: t.about, m: t.roles.filter(r => byRole.has(r as TeamRole)) }));
  const M: Record<string, { name: string; role: string; team: string; co: string; task: string; look: Look }> = {};
  for (const t of TEAMS) for (const role of t.m) {
    const mate = byRole.get(role as TeamRole)!;
    const task = input.working.find(w => w.role === role)?.title;
    M[role] = { name: mate.name, role: mate.roleName, team: t.id, co: 'all', task: task ?? 'Free for new work', look: mate.look ?? DEFAULT_MATE_LOOKS[role] };
  }
  const order = ['Administrator', 'Manager', 'User'];
  const people = [...input.people].sort((a,b) => order.indexOf(a.role)-order.indexOf(b.role) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0,4);
  const H: Record<string, { name: string; title: string; role: string; you?: 1; look: Look; c: string }> = {};
  people.forEach((p, i) => { H[`h:${p.id}`] = { name: p.name, title: p.title ?? p.role, role: p.role, ...(p.id === input.you ? { you: 1 as const } : {}), look: p.look ?? DEFAULT_HUMAN_LOOKS[i % DEFAULT_HUMAN_LOOKS.length], c: PALETTE[hash(p.id) % PALETTE.length] }; });
  const CO: Record<string, { name: string; c: string; rel: 'owned' | 'client'; domain: string; slot:number }> = {};
  const slots=input.slots??input.companies.map(c=>c.id).sort().slice(0,6);
  for (const c of input.companies) if(slots.includes(c.id)) CO[c.id] = { slot:slots.indexOf(c.id),name: c.name, c: PALETTE[hash(c.id) % PALETTE.length], rel: c.relationship === 'client' ? 'client' : 'owned', domain: c.domain ?? '' };
  return { TEAMS, M, H, HUMAN_IDS: Object.keys(H), CO };
}
export type OfficeData = ReturnType<typeof buildOfficeData>;
