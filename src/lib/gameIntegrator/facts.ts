import { z } from 'zod';
import type { IntegratorPage } from './types';

/**
 * Research facts and how code settles them. A model reports each fact with the
 * page it came from and the exact words; code keeps a fact only when those words
 * are on that page and carry the value. Anything else stays a lead, never data.
 */
const PLATFORMS = ['Windows', 'macOS', 'Linux', 'Android', 'iOS', 'Web'] as const;
const MODES = ['online', 'lan', 'local', 'hotseat', 'none'] as const;
const protocol = z.enum(['udp', 'tcp', 'both']);
const port = z.number().int().min(1).max(65535);

/** The facts the pipeline understands, by system.key, with what a value must be. */
export const FACT_VALUES = {
  'basics.genres': z.array(z.string().trim().min(1).max(40)).min(1).max(6),
  'basics.platforms': z.array(z.enum(PLATFORMS)).min(1).max(6),
  'basics.maxPlayers': z.number().int().min(1).max(100_000),
  'basics.releaseYear': z.number().int().min(1970).max(2100),
  'basics.license': z.string().trim().min(2).max(120),
  'basics.developerName': z.string().trim().min(1).max(120),
  'multiplayer.modes': z.array(z.enum(MODES)).min(1).max(5),
  'multiplayer.port': port,
  'multiplayer.protocol': protocol,
  'dedicatedServer.available': z.boolean(),
  'dedicatedServer.port': port,
  'dedicatedServer.portEnd': port,
  'dedicatedServer.protocol': protocol,
  'dedicatedServer.savedWorlds': z.boolean(),
  'cloudSaves.path': z.object({ platform: z.enum(['win32', 'darwin', 'linux']), path: z.string().trim().min(3).max(300) }).strict(),
  'controls.controller': z.enum(['full', 'partial', 'none']),
  'hardware.minimum': z.string().trim().min(3).max(600),
  'hardware.recommended': z.string().trim().min(3).max(600),
  'soundtrack.url': z.string().trim().url().max(500),
  'discord.invite': z.string().trim().url().max(300),
} as const;
export type FactKey = keyof typeof FACT_VALUES;

export const rawFactSchema = z.object({
  key: z.string().max(60),
  value: z.unknown(),
  url: z.string().max(2000),
  quote: z.string().max(600),
});
export type RawFact = z.infer<typeof rawFactSchema>;

export interface Fact<K extends FactKey = FactKey> {
  key: K;
  value: z.infer<(typeof FACT_VALUES)[K]>;
  url: string;
  quote: string;
}

export const normalize = (text: string) =>
  text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

const sameUrl = (a: string, b: string) => {
  try {
    const x = new URL(a); const y = new URL(b);
    return x.host.replace(/^www\./, '') === y.host.replace(/^www\./, '') && x.pathname.replace(/\/$/, '') === y.pathname.replace(/\/$/, '');
  } catch { return false; }
};

/** Numbers a value claims, which the quote must contain. */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (value && typeof value === 'object' && !Array.isArray(value)) return [];
  return [];
}

export interface SettledFacts {
  facts: Fact[];
  /** Reported but not found on the page as quoted: kept as leads for the step detail. */
  leads: { key: string; url: string; reason: string }[];
}

/** Keep only facts whose quote is on the page they cite and whose value fits. */
export function settleFacts(raw: RawFact[], pages: IntegratorPage[]): SettledFacts {
  const facts: Fact[] = [];
  const leads: SettledFacts['leads'] = [];
  for (const item of raw) {
    const schema = FACT_VALUES[item.key as FactKey];
    if (!schema) { leads.push({ key: item.key, url: item.url, reason: 'unknown fact' }); continue; }
    const parsed = schema.safeParse(item.value);
    if (!parsed.success) { leads.push({ key: item.key, url: item.url, reason: 'value does not fit' }); continue; }
    const quote = normalize(item.quote);
    if (quote.length < 8) { leads.push({ key: item.key, url: item.url, reason: 'quote too short' }); continue; }
    const page = pages.find((p) => sameUrl(p.url, item.url));
    if (!page) { leads.push({ key: item.key, url: item.url, reason: 'page was not opened' }); continue; }
    if (!normalize(page.text).includes(quote)) { leads.push({ key: item.key, url: item.url, reason: 'quote not on the page' }); continue; }
    if (numbersIn(parsed.data).some((n) => !quote.includes(String(n)))) { leads.push({ key: item.key, url: item.url, reason: 'number not in the quote' }); continue; }
    facts.push({ key: item.key as FactKey, value: parsed.data as never, url: page.url, quote: item.quote.trim() });
  }
  return { facts, leads };
}

/** The first settled value for a key. */
export function factValue<K extends FactKey>(facts: Fact[], key: K): Fact<K> | undefined {
  return facts.find((f) => f.key === key) as Fact<K> | undefined;
}

export function factValues<K extends FactKey>(facts: Fact[], key: K): Fact<K>[] {
  return facts.filter((f) => f.key === key) as Fact<K>[];
}

/** One line of evidence for a step: where the fact came from. */
export const evidenceLine = (facts: Fact[]) => [...new Set(facts.map((f) => f.url))].slice(0, 5).join(' ');
