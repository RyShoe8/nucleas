import type { Room } from './officeState';

export type StudioFeature = 'casino' | 'arcade' | 'model' | 'easel' | 'printer' | 'awards';
type Theme = { id: string; label: string; feature: StudioFeature; objects: string[] };
type CompanyContext = Pick<Room, 'name' | 'description' | 'domain' | 'kind'>;

const themes: { match: RegExp; theme: Theme }[] = [
  { match: /\b(casinos?|gambl\w*|sportsbooks?|betting|wagering|sweepstakes)\b/, theme: { id: 'gambling', label: 'Casino & betting research', feature: 'casino', objects: ['cards', 'chips', 'odds'] } },
  { match: /\b(video games?|pc games?|games|gaming|esports|game (launcher|development|nights?)|play ?bound)\b/, theme: { id: 'games', label: 'Play & community', feature: 'arcade', objects: ['controller', 'trophy', 'arcade'] } },
  { match: /\b(sports?|athletics?|football|baseball|basketball|soccer|league)\b/, theme: { id: 'sports', label: 'Sports & community', feature: 'awards', objects: ['trophy', 'books', 'chart'] } },
  { match: /\b(email|signatures?|correspondence|tailnote)\b/, theme: { id: 'correspondence', label: 'Identity & correspondence', feature: 'printer', objects: ['mail', 'palette', 'books'] } },
  { match: /\b(banks?|banking|payments?|finance|financial|fintech|payroll|accounting|pay)\b/, theme: { id: 'finance', label: 'Commerce & payments', feature: 'printer', objects: ['chart', 'globe', 'safe'] } },
  { match: /\b(homes?|houses?|properties|property|hearth|gutters?|construction|contractors?|plumbing|hvac|real estate)\b/, theme: { id: 'property', label: 'Places & services', feature: 'model', objects: ['house', 'tools', 'plant'] } },
  { match: /\b(media|marketing|advertising|creative|design|content|cinema|photography|demo)\b/, theme: { id: 'creative', label: 'Creative studio', feature: 'easel', objects: ['camera', 'palette', 'books'] } },
  { match: /\b(software|apps?|nucleas|platform|developer tools)\b/, theme: { id: 'software', label: 'Product studio', feature: 'awards', objects: ['laptop', 'chart', 'globe'] } },
];
const normalize = (text: string) => text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** One theme drives both the visible furniture and staff interaction inventory. */
export function officeTheme(room: CompanyContext): Theme {
  if (room.kind === 'management') return { id: 'management', label: 'Team leadership', feature: 'awards', objects: ['books', 'chart', 'globe'] };
  const description = normalize(room.description ?? '');
  const identity = normalize(`${room.name} ${room.domain ?? ''}`);
  // Casino games and sports betting are distinct from video games. Specific gambling
  // evidence wins even when a profile also calls the offering "gaming" or "sports".
  if (themes[0].match.test(`${description} ${identity}`)) return themes[0].theme;
  // Actual business context precedes a brand-name guess. Word boundaries prevent
  // names like Display Works, Cosplay Studio or Happy Tools from becoming game rooms.
  return themes.find(rule => rule.match.test(description))?.theme
    ?? themes.find(rule => rule.match.test(identity))?.theme
    ?? { id: 'general', label: 'Company studio', feature: 'awards', objects: ['books', 'globe', 'plant'] };
}
