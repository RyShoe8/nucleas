import { describe, expect, it } from 'vitest';
import { jobDesignSchema } from '@/lib/jobs/schema';
import { socialPublishDesign } from '@/lib/jobs/templates/socialPublish';
import { launchProposal, refreshLaunchGuidance } from './gameLaunch';

describe('PlayBound launch proposal', () => {
  const job = { status: 'proposed', request: 'Move games from Ready to Published and promote each on Facebook, Bluesky and Reddit.' };
  const design = { ...socialPublishDesign({ noun: 'game', sourceLabel: 'Catalog', platforms: [] }), title: 'PlayBound Weekly Game Launch Campaign' };
  it('adapts the pending weekly proposal to publication-driven drafts', () => {
    const launch = launchProposal('playbound.club', job, design);
    expect(jobDesignSchema.safeParse(launch?.design).success).toBe(true);
    expect(launch?.publishing.channels.every(channel => channel.mode === 'manual')).toBe(true);
    expect(launch?.publishing.brief).toContain('Include all verified PlayBound benefits');
    expect(launch?.design.instructions).toContain(launch?.publishing.brief);
    expect(launch?.publishing.source).toMatchObject({ publishedGames: true });
  });
  it('updates the old generated limit and preserves surrounding campaign guidance', () => {
    const updated = refreshLaunchGuidance('Intro. Lead with gameplay and mention at most one verified PlayBound benefit. Use the existing URL.');
    expect(updated).toContain('Include all verified PlayBound benefits');
    expect(updated).toMatch(/^Intro.*Use the existing URL\.$/);
    expect(refreshLaunchGuidance(updated)).toBe(updated);
  });
  it('leaves other companies, responsibilities and active jobs alone', () => {
    expect(launchProposal('example.com', job, design)).toBeNull();
    expect(launchProposal('playbound.club', job, { ...design, title: 'Weekly newsletter' })).toBeNull();
    expect(launchProposal('playbound.club', { ...job, status: 'active' }, design)).toBeNull();
  });
});
