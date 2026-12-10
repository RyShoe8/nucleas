import { describe, expect, it, vi } from 'vitest';
import { runGameIntegration, slugify } from './pipeline';
import { settleFacts } from './facts';
import { RunBudget } from './budget';
import { assetPattern, githubRecipe, pickAsset } from './install';
import { wireGame } from './wiring';
import type { IntegratorDeps } from './types';

const page = { url: 'https://example.com/game', title: 'Game', text: 'Battle Tanks supports LAN play and online multiplayer for up to 8 players. The dedicated server listens on UDP port 27015. Hotseat for two players on one PC.' };

const longText = Array.from({ length: 750 }, (_, i) => `word${i}`).join(' ');
const editorial = {
  tagline: 'Tanks, friends and a lot of craters', description: 'A'.repeat(100), longDescription: `## Why\n${longText}`,
  whyWePickedIt: 'B'.repeat(100), thatOneThing: 'The ricochet shots feel great.', bestFor: ['LAN parties', 'Friends'], notFor: ['Solo players'], comparableTo: [],
  faq: [{ q: 'Is it free?', a: 'Yes, it is free.' }, { q: 'Does it run on Linux?', a: 'Yes.' }, { q: 'How many players?', a: 'Up to 8.' }],
  firstPlaySteps: [], multiplayerGamingSteps: [],
  qualityBar: { genuinelyFree: true, finished: true, activelyMaintained: true, standsAlone: true, highQuality: true, verdict: 'A great LAN party game.' },
};

function fakeDeps(overrides: Partial<IntegratorDeps> = {}, cost = 100_000) {
  const calls: { op: string; body: unknown }[] = [];
  const deps: IntegratorDeps = {
    ask: vi.fn(async ({ need }) => {
      if (need === 'research') return { model: 'm', costMicros: cost, text: JSON.stringify({ facts: [
        { key: 'multiplayer.modes', value: ['lan', 'online', 'hotseat'], url: page.url, quote: 'supports LAN play and online multiplayer' },
        { key: 'basics.maxPlayers', value: 8, url: page.url, quote: 'for up to 8 players' },
        { key: 'dedicatedServer.available', value: true, url: page.url, quote: 'The dedicated server listens on UDP port 27015' },
        { key: 'dedicatedServer.port', value: 27015, url: page.url, quote: 'listens on UDP port 27015' },
        { key: 'basics.license', value: 'GPL', url: page.url, quote: 'released under the GPL' },
      ], candidates: [{ kind: 'mod', title: 'Big Maps', url: 'https://example.com/mod', why: 'More maps' }] }) };
      if (need === 'review') return { model: 'm', costMicros: cost, text: '{"ok":true,"problems":[]}' };
      return { model: 'm', costMicros: cost, text: JSON.stringify(editorial) };
    }),
    search: vi.fn(async () => []),
    openPage: vi.fn(async (url: string) => (url === page.url || url === 'https://example.com/mod' ? { status: 'opened' as const, title: page.title, text: page.text } : { status: 'gone' as const })),
    github: vi.fn(async () => null),
    site: vi.fn(async (_m, op, _q, body) => {
      calls.push({ op, body });
      if (op === 'claim') return { run: { id: 'run1', slug: 'battle-tanks', sourceUrl: page.url, budgetMicros: 5_000_000 }, leaseId: 'lease-123456' };
      if (op === 'context') return { game: { slug: 'battle-tanks', title: 'Battle Tanks', steamAppId: '1234', platforms: ['Windows'] }, editions: [], mods: [], report: null, examples: [] };
      return { version: 1 };
    }),
    now: () => new Date('2026-12-09T12:00:00Z'),
    ...overrides,
  };
  return { deps, calls };
}

describe('settleFacts', () => {
  it('keeps a fact only when its quote is on the cited page', () => {
    const { facts, leads } = settleFacts([
      { key: 'basics.maxPlayers', value: 8, url: page.url, quote: 'for up to 8 players' },
      { key: 'basics.maxPlayers', value: 16, url: page.url, quote: 'for up to 8 players' },
      { key: 'basics.license', value: 'MIT', url: page.url, quote: 'released under the MIT licence' },
      { key: 'basics.license', value: 'MIT', url: 'https://other.example/', quote: 'for up to 8 players' },
      { key: 'made.up', value: 1, url: page.url, quote: 'for up to 8 players' },
    ], [page]);
    expect(facts).toHaveLength(1);
    expect(leads.map((l) => l.reason)).toEqual(['number not in the quote', 'quote not on the page', 'page was not opened', 'unknown fact']);
  });
});

describe('wireGame', () => {
  it('wires LAN, online, couch, a pending server and a player counter', () => {
    const { facts } = settleFacts([
      { key: 'multiplayer.modes', value: ['lan', 'hotseat'], url: page.url, quote: 'supports LAN play' },
      { key: 'dedicatedServer.available', value: true, url: page.url, quote: 'The dedicated server listens' },
      { key: 'dedicatedServer.port', value: 27015, url: page.url, quote: 'UDP port 27015' },
    ], [page]);
    const w = wireGame(facts, { steamAppId: '1234' });
    expect(w.integrations.multiplayer).toMatchObject({ adapterType: 'virtual-lan' });
    expect(w.integrations.party).toEqual({ enabled: true });
    expect(w.integrations.couch).toEqual({ mode: 'online' });
    expect(w.integrations.dedicatedServer).toEqual({ port: 27015, portEnd: 27015, protocol: 'udp' });
    expect(w.integrations.playerCounter).toEqual({ provider: 'steam-concurrent', appId: 1234 });
    expect(w.steps.dedicatedServer?.status).toBe('todo');
  });

  it('marks single-player games not applicable', () => {
    const { facts } = settleFacts([{ key: 'multiplayer.modes', value: ['none'], url: page.url, quote: 'Hotseat for two players' }], [page]);
    const w = wireGame(facts, {});
    expect(w.steps.party?.status).toBe('na');
    expect(w.integrations).toEqual({});
  });

  it('leaves multiplayer to do when nothing was confirmed', () => {
    expect(wireGame([], {}).steps.multiplayer?.status).toBe('todo');
  });
});

describe('install recipes', () => {
  it('turns release assets into version-proof patterns per platform', () => {
    const assets = [{ name: 'game-1.2.3-win64.zip' }, { name: 'game-1.2.3-macos.dmg' }, { name: 'game-1.2.3-linux-x64.tar.gz' }, { name: 'game-1.2.3-src.tar.gz' }];
    expect(pickAsset(assets, 'windows')?.name).toBe('game-1.2.3-win64.zip');
    expect(pickAsset(assets, 'linux')?.name).toBe('game-1.2.3-linux-x64.tar.gz');
    expect(new RegExp(assetPattern('game-1.2.3-win64.zip')).test('game-1.10.0-win64.zip')).toBe(true);
    const recipe = githubRecipe('o/r', { tag_name: 'v1.2.3', assets });
    expect(recipe?.recipe).toMatchObject({ kind: 'github-zip', repo: 'o/r' });
    expect(recipe?.platforms).toEqual(['Windows', 'macOS', 'Linux']);
  });

  it('gives no recipe without a Windows build', () => {
    expect(githubRecipe('o/r', { assets: [{ name: 'game-linux.tar.gz' }] })).toBeNull();
  });
});

describe('budget', () => {
  it('charges the reserve for calls with unknown cost', () => {
    const b = new RunBudget(1_000_000, 400_000);
    b.charge(null);
    expect(b.spentMicros).toBe(400_000);
    expect(b.canSpend()).toBe(true);
    b.charge(300_000);
    expect(b.canSpend()).toBe(false);
  });
});

describe('runGameIntegration', () => {
  it('returns null when nothing is queued', async () => {
    const { deps } = fakeDeps({ site: vi.fn(async () => ({ run: null, leaseId: null })) });
    expect(await runGameIntegration(deps, { companyName: 'PlayBound' })).toBeNull();
  });

  it('wires, writes editorial and completes within budget', async () => {
    const { deps, calls } = fakeDeps();
    const result = await runGameIntegration(deps, { companyName: 'PlayBound' });
    expect(result?.error).toBeUndefined();
    expect(result?.outcome).toBe('done');
    const applies = calls.filter((c) => c.op === 'apply').map((c) => c.body as Record<string, unknown>);
    expect(applies).toHaveLength(2);
    expect(applies[0].integrations).toMatchObject({ multiplayer: { adapterType: 'virtual-lan' }, couch: { mode: 'online' }, playerCounter: { appId: 1234 } });
    expect(applies[0].fields).toMatchObject({ maxPlayers: 8 });
    expect(applies[0].fields).not.toHaveProperty('license');
    expect(applies[0].candidates).toHaveLength(1);
    expect(applies[1].fields).toMatchObject({ tagline: editorial.tagline });
    const complete = calls.find((c) => c.op === 'complete')!.body as { outcome: string; costMicros: number };
    expect(complete).toMatchObject({ outcome: 'done', costMicros: 300_000 });
  });

  it('stops calling models at the cap and keeps the wiring', async () => {
    const { deps, calls } = fakeDeps({}, 4_700_000);
    const result = await runGameIntegration(deps, { companyName: 'PlayBound' });
    expect(result?.outcome).toBe('done');
    expect(result?.summary).toMatch(/Budget reached/);
    expect((deps.ask as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
    expect(calls.filter((c) => c.op === 'apply')).toHaveLength(2);
    expect(calls.find((c) => c.op === 'complete')!.body).toMatchObject({ outcome: 'done', costMicros: 4_700_000 });
  });

  it('reports a failure back to the site', async () => {
    const { deps, calls } = fakeDeps({ ask: vi.fn(async () => null) });
    const result = await runGameIntegration(deps, { companyName: 'PlayBound' });
    expect(result?.outcome).toBe('failed');
    expect(calls.find((c) => c.op === 'complete')!.body).toMatchObject({ outcome: 'failed' });
  });

  it('slugifies titles', () => {
    expect(slugify('Pokémon: Red & Blue!')).toBe('pokemon-red-blue');
  });
});

describe('server build request', () => {
  it('names the game, the findings and the checklist', async () => {
    vi.doMock('server-only', () => ({}));
    const { serverBuildRequest } = await import('./serverBuilds');
    const text = serverBuildRequest('battle-tanks', 'Battle Tanks', 'Ships a dedicated server (udp 27015)', 'https://example.com/game');
    expect(text).toContain('`battle-tanks`');
    expect(text).toContain('dedicated-server-game-checklist.md');
    expect(text).toContain('udp 27015');
  });
});
