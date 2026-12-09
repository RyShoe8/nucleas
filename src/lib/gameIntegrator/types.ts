/**
 * The Game integrator: researches one game for a website that speaks the
 * PlayBound games protocol, wires it into every system the site has, writes its
 * editorial in the company's voice and hands it back for testing.
 *
 * Everything outside this module comes in through `IntegratorDeps`, so the
 * whole pipeline runs in tests with no network, models or database.
 */
export type IntegratorNeed = 'research' | 'write' | 'review';

export interface IntegratorAnswer {
  text: string;
  model: string;
  /** What the call cost, in millionths of a dollar; null when the provider gave no usage. */
  costMicros: number | null;
}

export interface IntegratorPage {
  url: string;
  title: string;
  text: string;
}

export interface IntegratorDeps {
  ask(input: { need: IntegratorNeed; system: string; user: string; maxTokens: number }): Promise<IntegratorAnswer | null>;
  search(query: string): Promise<{ title: string; url: string; text: string }[]>;
  /** Opens a page the way the research standard does: fetch first, the real browser when that fails. */
  openPage(url: string): Promise<{ status: 'opened' | 'gone' | 'blocked'; title?: string; text?: string }>;
  /** Public GitHub REST read (`repos/{owner}/{repo}/releases/latest`); null on any failure. */
  github(path: string): Promise<unknown>;
  /** A signed call to the site's games endpoint. */
  site(method: 'GET' | 'POST', op: string, query?: Record<string, string>, body?: unknown): Promise<unknown>;
  now(): Date;
}

export const INTEGRATION_SYSTEMS = [
  'basics', 'media', 'hardware', 'install', 'launchFixes', 'cloudSaves', 'controls', 'multiplayer', 'party', 'lan',
  'couch', 'dedicatedServer', 'playerCounter', 'editions', 'mods', 'editorial', 'tested', 'soundtrack', 'discord',
] as const;
export type IntegrationSystem = (typeof INTEGRATION_SYSTEMS)[number];

export type StepStatus = 'live' | 'unverified' | 'todo' | 'running' | 'blocked' | 'failed' | 'na';
export interface StepEntry { status: StepStatus; detail: string; evidence?: string; runId?: string }

export interface ClaimedRun {
  id: string;
  slug: string | null;
  sourceUrl: string | null;
  budgetMicros: number;
}

export interface GameContext {
  game: Record<string, unknown> & { slug: string; title: string; status?: string };
  editions: { slug: string; name: string; type?: string; status?: string; website?: string | null }[];
  mods: { slug: string; title: string; status?: string | null }[];
  report: { systems?: Record<string, { status: string; detail: string }> } | null;
  examples: Record<string, unknown>[];
}

export interface RunResult {
  runId: string;
  slug: string | null;
  title?: string;
  outcome: 'done' | 'failed';
  costMicros: number;
  summary: string;
  error?: string;
  steps: Partial<Record<IntegrationSystem, StepEntry>>;
}
