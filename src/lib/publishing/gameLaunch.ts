import { socialPublishDesign } from '@/lib/jobs/templates/socialPublish';
import type { WorkAgreement } from '@/lib/work/agreements';
import type { JobDesign } from '@/lib/jobs/schema';
import { SOCIAL_PLATFORMS, type PublishingConfig } from './config';

export const launchEndpoint = 'https://playbound.club/api/integrations/nucleas/roundup';
const originalBenefits = 'Lead with gameplay. Include all verified PlayBound benefits that apply to this game and help the player.';
const benefitGuidance = originalBenefits + ' Explain what PlayBound adds separately from built-in features. Describe each available edition and link to it. Give Facebook and Reddit room for a deeper gameplay story and practical edition advice.';

export const launchVideoBrief = 'Prepare one 30–60 second PlayBound-branded promo per game from existing gameplay footage. Cut together a gameplay hook, distinct moments and a PlayBound end card. Use company footage or reusable public clips. No recording is required. Send the video for review alongside the social drafts.';

// Approved campaigns carry a saved copy of the original generated instructions.
export function refreshLaunchGuidance(text: string): string {
  const updated = text.includes(benefitGuidance) ? text : text.replace('Lead with gameplay and mention at most one verified PlayBound benefit.', originalBenefits).replace(originalBenefits, benefitGuidance);
  return updated.includes(launchVideoBrief) ? updated : updated.replace('Keep each draft in the approved brand voice for human review.', 'Keep each draft in the approved brand voice for human review. ' + launchVideoBrief);
}

const brief = refreshLaunchGuidance('Prepare one campaign as soon as a game is published. Use the existing canonical game URL. ' + benefitGuidance + ' Draft a Facebook hook and player question, a concise Bluesky discovery post, and a Reddit discussion or practical tip for an eligible subreddit. Keep each draft in the approved brand voice for human review.');

/** Recognize the previously proposed launch responsibility before its first approval. */
export function launchProposal(domain: string | null | undefined, job: { status: string; request?: string; publishing?: unknown; workAgreement?: WorkAgreement }, design: JobDesign | null) {
  if (job.status !== 'proposed' || job.publishing || !design || !/^(?:https?:\/\/)?(?:www\.)?playbound\.club\/?$/i.test(domain ?? '')) return null;
  if (!/game launch campaign/i.test(design.title)) return null;
  if (!/\bready\b/i.test(job.request ?? '') || !/\bpublished\b/i.test(job.request ?? '') || !['facebook', 'bluesky', 'reddit'].every(platform => job.request?.toLowerCase().includes(platform)) || !/\bgames?\b/i.test(job.request ?? '')) return null;
  const publishing: PublishingConfig = {
    source: { type: 'site', publishedGames: true, feedUrl: launchEndpoint, feedKind: 'sitemap', pathPrefix: '/games/', noun: 'game' },
    channels: SOCIAL_PLATFORMS.map(platform => ({ platform, mode: 'manual' })),
    brief, examples: {}, notifyUserIds: [],
  };
  const campaign: JobDesign = { ...socialPublishDesign({ noun: 'game', sourceLabel: 'When PlayBound publishes a game', platforms: ['Facebook','Bluesky','Reddit'] }), title: 'PlayBound Game Launch Campaign', instructions: [brief, design.schedule.kind === 'goal' && design.schedule.goal?.period === 'week' ? `Weekly planning target: ${design.schedule.goal.quantity} games. Every release qualifies, including releases outside working hours or beyond the target.` : ''].filter(Boolean).join(' '), safeguards: ['Each published game gets one campaign.', 'Every social draft waits for human review.'], recommendedCompletion: 'review' };
  const workAgreement = job.workAgreement && {
    ...job.workAgreement, outcome: 'Prepare one social campaign for every newly published PlayBound game.',
    standard: brief, schedule: { kind: 'hourly' as const, timezone: job.workAgreement.schedule?.timezone ?? 'America/Chicago' },
    gates: campaign.safeguards,
  };
  return { publishing, design: campaign, ...(workAgreement ? { workAgreement } : {}) };
}
