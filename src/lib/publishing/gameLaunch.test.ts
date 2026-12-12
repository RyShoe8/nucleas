import { describe, expect, it } from 'vitest';
import { jobDesignSchema } from '@/lib/jobs/schema';
import { socialPublishDesign } from '@/lib/jobs/templates/socialPublish';
import { launchProposal } from './gameLaunch';

describe('PlayBound launch proposal', () => {
  const job = { status: 'proposed', request: 'Move games from Ready to Published and promote each on Facebook, Bluesky and Reddit.' };
  const design = { ...socialPublishDesign({ noun: 'game', sourceLabel: 'Catalog', platforms: [] }), title: 'PlayBound Weekly Game Launch Campaign' };
  it('adapts the pending weekly proposal to publication-driven drafts', () => {
    const launch = launchProposal('playbound.club', job, design);
    expect(jobDesignSchema.safeParse(launch?.design).success).toBe(true);
    expect(launch?.publishing.channels.every(channel => channel.mode === 'manual')).toBe(true);
    expect(launch?.publishing.source).toMatchObject({ publishedGames: true });
  });
  it('leaves other companies, responsibilities and active jobs alone', () => {
    expect(launchProposal('example.com', job, design)).toBeNull();
    expect(launchProposal('playbound.club', job, { ...design, title: 'Weekly newsletter' })).toBeNull();
    expect(launchProposal('playbound.club', { ...job, status: 'active' }, design)).toBeNull();
  });
});
