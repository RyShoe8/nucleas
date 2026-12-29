import { editorialContext } from '@/lib/brandVoice/editorialExamples';
import { brandVoiceContext } from '@/lib/brandVoice/service';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/services/email', () => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/ai/engine/ask', () => ({ askEngine: vi.fn(async () => null) }));
vi.mock('@/lib/integrations/connections', () => ({ readConnectionCredential: vi.fn(async () => 'credential') }));
const company = vi.hoisted(() => ({ id: 'c'.repeat(24) }));
vi.mock('@/lib/companies/companyProfile', () => ({
  loadCompanyViewer: async (userId: string) => ({ userId, organizationId: new (await import('mongoose')).Types.ObjectId(), employeeId: null, role: 'Administrator' }),
  getCompanyProfile: async (_v: unknown, id: string) => (id === company.id ? { id, name: 'PlayBound', domain: 'playbound.club', subreddit: 'PlayBoundGaming', socialLinks: [] } : null),
}));

import { Job, JobRun } from '@/lib/models/Job';
import { PublishDelivery, PublishItem } from '@/lib/models/Publishing';
import { BrandVoice } from '@/lib/models/BrandVoice';
import { IntegrationConnection } from '@/lib/models/Integration';
import { publicSignatureConcept, queueSignaturePost } from './signaturePost';
import type { PostInput } from './publishers';
import User from '@/lib/models/User';
import { sendEmail } from '@/lib/services/email';
import { WatchItem } from '@/lib/models/Watch';
import type { AdminBrowser } from './admin';
import { PublishError } from './publishers';
import { queueExistingAdminItem, refillAdminDelivery, editDelivery, markPosted, postDeliveryNow, publishingView, recoverStuckDeliveries, releaseHeldPosts, removeSkippedDelivery, runPublishing, skipDelivery, takeBaseline, type PublishDeps } from './engine';
import type { PublishingConfig } from './config';
import { redditDealBlock } from './redditDeals';

let replica: MongoMemoryReplSet;
const org = new Types.ObjectId();
const companyId = new Types.ObjectId(company.id);
let userId: Types.ObjectId;

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' } });
  await mongoose.connect(replica.getUri('nucleas_publishing_test'));
  await Promise.all([Job.syncIndexes(), JobRun.syncIndexes(), PublishItem.syncIndexes(), PublishDelivery.syncIndexes()]);
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await replica?.stop();
});

let pages: string[];
const sitemap = () => `<urlset>${pages.map((p) => `<url><loc>https://playbound.club/games/${p}</loc></url>`).join('')}</urlset>`;
const fetcher = async (url: string) => {
  if (url === 'https://playbound.club/sitemap.xml') return new Response(sitemap(), { status: 200 });
  const slug = /\/games\/([a-z0-9-]+)$/.exec(url)?.[1];
  if (slug === 'original-slug') return new Response(`<meta property="og:image" content="https://playbound.club/original-slug.jpg">
    <section id="playbound-enhancements"><ul><li><h3>Cloud saves</h3><p>Windows only</p><p>Restore progress.</p></li></ul></section>
    <a href="/games/original-slug/editions/remix">Remix</a>`);
  if (slug && pages.includes(slug)) return new Response(`<meta property="og:title" content="Game ${slug}"><meta property="og:description" content="About ${slug}"><meta property="og:image" content="https://playbound.club/${slug}.jpg"><main>Text</main>`, { status: 200 });
  return new Response('missing', { status: 404 });
};

const config: PublishingConfig = {
  source: { type: 'site', feedUrl: 'https://playbound.club/sitemap.xml', feedKind: 'sitemap', pathPrefix: '/games/', noun: 'game' },
  channels: [{ platform: 'facebook', mode: 'auto' }, { platform: 'bluesky', mode: 'auto' }, { platform: 'reddit', mode: 'manual' }],
  examples: { reddit: { text: 'Title: New Game Release: X\n\nBody' } },
  notifyUserIds: [],
  brief: 'Post every new game to our socials',
};

const write = async ({ system }: { system: string }) => (system.includes('{"title"') ? JSON.stringify({ title: 'New Game Release', body: 'Reddit body' }) : JSON.stringify({ body: 'A new game is here.' }));

let published: { platform: string; text: string }[];
let failFacebook: PublishError | null;
const deps = (): PublishDeps => ({
  search: async () => [],
  openPages: async () => [],
  fetcher,
  write,
  review: async () => JSON.stringify({ verdict: 'pass', problems: [] }),
  publish: {
    bluesky: async (_c, input) => {
      published.push({ platform: 'bluesky', text: input.text });
      return { url: `https://bsky.app/profile/pb/post/${published.length}` };
    },
    facebook: async (_c, input) => {
      if (failFacebook) throw failFacebook;
      published.push({ platform: 'facebook', text: input.text });
      return { url: `https://www.facebook.com/1_${published.length}` };
    },
  },
});

async function newRun(jobId: Types.ObjectId, dryRun: boolean) {
  return JobRun.create({ organizationId: org, jobId, companyId, dryRun, status: 'running', startedAt: new Date(), leaseOwner: 'owner', leaseExpiresAt: new Date(Date.now() + 600_000), progressState: { stage: 'preparing', label: 'x', percent: 5, updatedAt: new Date() } });
}

async function newJob() {
  return Job.create({ organizationId: org, companyId, createdByUserId: userId, status: 'testing', request: config.brief, publishing: { ...config, notifyUserIds: [String(userId)] }, design: { skill: 'social_publish' } });
}

beforeEach(async () => {
  await Promise.all([Job.deleteMany({}), JobRun.deleteMany({}), PublishItem.deleteMany({}), PublishDelivery.deleteMany({}), BrandVoice.deleteMany({}), IntegrationConnection.deleteMany({}), User.deleteMany({}), WatchItem.deleteMany({})]);
  userId = (await User.create({ name: 'Ryan Shoe', email: 'ryan@example.com', organizationId: String(org), password: 'x'.repeat(20) }))._id as Types.ObjectId;
  await BrandVoice.create({ organizationId: org, companyId, persona: 'Warm and nerdy. Short sentences.', status: 'approved', updatedByUserId: userId });
  await IntegrationConnection.create([
    { organizationId: org, companyId, provider: 'facebook', scope: 'company', status: 'connected', source: 'manual' },
    { organizationId: org, companyId, provider: 'bluesky', scope: 'company', status: 'connected', source: 'manual' },
  ]);
  pages = ['deus-ex', 'openra'];
  vi.mocked(sendEmail).mockClear();
  published = [];
  failFacebook = null;
});

describe('publishing jobs', () => {
  it.each(['posted', 'skipped', 'publishing', 'uncertain', 'ready'] as const)('recovers only missing release platforms and preserves the %s delivery', async status => {
    vi.stubEnv('NUCLEAS_ROUNDUP_SECRET', 'test-catalog-secret');
    vi.stubEnv('NUCLEAS_RELIABILITY_LAUNCH', String(companyId));
    try {
      const job = await newJob();
      const publishing = { ...config, baselineAt: new Date(Date.now() - 60000), source: { ...config.source, publishedGames: true } };
      const saved = await Job.findByIdAndUpdate(job._id, { $set: { status: 'active', publishing } }, { new: true }).lean();
      const previous = await newRun(job._id, false);
      const game = { id: 'b'.repeat(24), title: 'New release', slug: 'original-slug', url: 'https://playbound.club/games/original-slug', publishedAt: new Date().toISOString() };
      const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: game.id, url: game.url, status: 'processed',
        launchCheckpoint: { runId: previous._id, platforms: ['facebook', 'reddit'], policy: 'previous approval' } });
      const delivery = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'facebook', mode: 'auto', status, body: 'Keep my edits' });
      const run = async () => runPublishing(await newRun(job._id, false), 'owner', saved!, { ...deps(), publishedGames: async () => ({ games: [game] }) });
      await run();
      expect(await PublishDelivery.countDocuments({itemId:item._id})).toBe(1);
      await JobRun.updateOne({_id:previous._id},{$set:{status:'failed'}});
      await run();
      await run();
      const cards = await PublishDelivery.find({itemId:item._id}).lean();
      expect(cards).toHaveLength(2);
      expect(cards.find(c => c.platform === 'facebook')).toMatchObject({ _id: delivery._id, status, body: 'Keep my edits' });
      expect(cards.find(c => c.platform === 'reddit')).toMatchObject({ status: 'ready' });
      expect(published).toEqual([]);
      expect((await PublishItem.findById(item._id))?.launchCheckpoint).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });

  it('drafts a single published game using its catalog URL and ignores repeat signals', async () => {
    vi.stubEnv('NUCLEAS_ROUNDUP_SECRET', 'test-catalog-secret');
    try {
      const job = await newJob();
      const url = 'https://playbound.club/games/original-slug';
      pages.push('original-slug');
      const publishing = { ...config, baselineAt: new Date(Date.now() - 60000),
        source: { ...config.source, publishedGames: true }, channels: config.channels.map(channel => ({ ...channel, mode: 'manual' })) };
      await Job.updateOne({ _id: job._id }, { $set: { publishing } });
      const catalog = async () => ({ games: [{ id: 'a'.repeat(24), title: 'A different display title', slug: 'original-slug', url, publishedAt: new Date().toISOString(), description: 'An arcade racing game.' }] });
      const sample = await newRun(job._id, true);
      await runPublishing(sample, 'owner', (await Job.findById(job._id).lean())!, { ...deps(), publishedGames: catalog });
      const preview = await JobRun.findById(sample._id);
      expect(preview?.output?.records.map((record: { values: Record<string, unknown> }) => record.values.image_url)).toEqual(Array(3).fill('https://playbound.club/original-slug.jpg'));
      for (let signal = 0; signal < 2; signal++) {
        const current = (await Job.findById(job._id).lean())!;
        await runPublishing(await newRun(job._id, false), 'owner', current, { ...deps(), publishedGames: catalog });
      }
      const {VideoProject} = await import('@/lib/models/VideoStudio');
      expect(await VideoProject.countDocuments({'launchPromo.jobId':job._id})).toBe(1);
      expect(preview?.output?.records[0].values.promo_project_id).toBe(String((await VideoProject.findOne({'launchPromo.jobId':job._id}))?._id));
      const cards = await PublishDelivery.find({ jobId: job._id });
      expect(cards.map(card => card.platform).sort()).toEqual(['bluesky','facebook','reddit']);
      expect(cards.every(card => card.assets?.[0]?.url === 'https://playbound.club/original-slug.jpg')).toBe(true);
      expect(cards.every(card => card.link === url && card.status === 'ready')).toBe(true);
      for (const card of cards) {
        expect(card.body).toContain('Cloud saves (Windows only)');
        expect(card.body).toContain('Remix');
        expect(card.body).toContain(url + '/editions/remix');
      }
      const { rebuildLaunchDraft, startLaunchRewrite } = await import('./engine');
      const current = (await Job.findById(job._id).lean())!;
      const fb = cards.find(card => card.platform === 'facebook')!;
      expect(fb.error).toContain('250–400');
      expect(cards.find(card => card.platform === 'reddit')?.error).toContain('350–550');
      const rewrite = vi.fn(async ({ user }: { user: string }) => JSON.stringify({
        body: user.includes('Previous draft for revision') ? 'Private writing direction. ' + 'Brake before the turn. '.repeat(70) : 'Short hook.',
      }));
      const retry = { ...deps(), write: rewrite };
      const failed = await rebuildLaunchDraft(current, String(fb._id), { ...retry, review: async () => 'bad format' });
      expect(failed).toMatchObject({ ok: false, error: expect.stringContaining('invalid verdict') });
      expect((await PublishDelivery.findById(fb._id))?.body).toBe(fb.body);
      expect(rewrite.mock.calls.some(([input]) => input.user.includes('A new game is here.'))).toBe(true);
      const review = vi.fn(async ({ user }: { user: string }) => user.includes('Private writing direction.')
        ? JSON.stringify({ verdict: 'fail', problems: ['Remove internal notes'], edits: [{ before: 'Private writing direction.', after: '' }] })
        : JSON.stringify({ verdict: 'pass' }));
      expect(await rebuildLaunchDraft(current, String(fb._id), { ...retry, review })).toEqual({ ok: true });
      expect(review).toHaveBeenCalledTimes(2);
      const revised = await PublishDelivery.findById(fb._id);
      expect(revised?.status).toBe('ready');
      expect(revised?.body).toContain('Brake before the turn.');
      expect(revised?.body).not.toContain('Private writing direction.');
      expect(review.mock.calls[1][0].user).toContain(revised!.body);
      expect(revised?.body).toContain(url + '/editions/remix');
      expect(revised?.error).toBeUndefined();
      expect((await PublishDelivery.findById(cards.find(c => c.platform === 'reddit')!._id))?.body).toContain('Reddit body');
      // From the card: claimed at once, finished after the response, and the outcome is on the saved draft.
      const card = async () => (await publishingView(current))!.ready.find(d => d.id === String(fb._id))!;
      const bad = await startLaunchRewrite(current, String(fb._id), { ...retry, review: async () => 'bad format' });
      if (!bad.ok) throw new Error(bad.error);
      expect((await card()).rewriting).toBe(true);
      expect(await startLaunchRewrite(current, String(fb._id), retry)).toMatchObject({ ok: false, status: 409 });
      await bad.finish();
      expect(await card()).toMatchObject({ body: revised!.body, rewriteError: expect.stringContaining('saved draft is unchanged') });
      expect((await card()).rewriting).toBeUndefined();
      const good = await startLaunchRewrite(current, String(fb._id), { ...retry, review });
      if (!good.ok) throw new Error(good.error);
      expect((await card()).rewriteError).toBeUndefined();
      await good.finish();
      expect((await PublishDelivery.findById(fb._id).lean())?.rewrite).toBeUndefined();
      // A rewrite the server dropped does not hold the card forever.
      await PublishDelivery.updateOne({ _id: fb._id }, { $set: { rewrite: { startedAt: new Date(Date.now() - 16 * 60_000) } } });
      expect((await card()).rewriteError).toContain('stopped before it finished');
      expect((await startLaunchRewrite(current, String(fb._id), retry)).ok).toBe(true);
      expect(published).toHaveLength(0);
    } finally { vi.unstubAllEnvs(); }
  });
  it('keeps uncertain video deliveries editable without reopening automatic posting, and completes work after reconciliation', async () => {
    const saved = await newJob();
    const source = { type: 'video', projectId: String(saved._id), noun: 'approved video' };
    await Job.updateOne({_id:saved._id},{$set:{status:'ready','publishing.source':source}});
    const job = (await Job.findById(saved._id).lean())!;
    const item = await PublishItem.create({organizationId:org,companyId,jobId:job._id,key:'video:reviewed',status:'processed'});
    const cards = await PublishDelivery.create(['facebook','reddit'].map(platform=>({organizationId:org,companyId,jobId:job._id,itemId:item._id,platform,videoFileId:new Types.ObjectId(),mode:'manual',status:'failed',body:'Reviewed video copy',error:'Check the destination before retrying.'})));
    expect(await editDelivery(job,String(cards[0]._id),{body:'Updated copy for the approved video.'})).toEqual({ok:true});
    expect((await PublishDelivery.findById(cards[0]._id))?.status).toBe('failed');
    expect(await postDeliveryNow(job,String(cards[0]._id),String(userId),deps())).toMatchObject({ok:false});
    expect(await markPosted(job,String(cards[0]._id),String(userId),'https://www.facebook.com/confirmed',deps())).toEqual({ok:true});
    expect((await Job.findById(job._id))?.status).toBe('ready');
    expect(await skipDelivery(job,String(cards[1]._id),String(userId),deps())).toEqual({ok:true});
    expect((await Job.findById(job._id))?.status).toBe('done');
    expect(published).toHaveLength(0);
  });
  it('removes only skipped cards, preserves duplicate prevention, and hides old direct links', async () => {
    const job = await newJob();
    await takeBaseline(job.toObject(), deps());
    pages.push('factorio');
    const current = (await Job.findById(job._id).lean())!;
    await runPublishing(await newRun(job._id, false), 'owner', current, deps());
    const card = (await PublishDelivery.findOne({ platform: 'facebook' }).lean())!;
    expect(await removeSkippedDelivery(current, String(card._id), String(userId))).toMatchObject({ ok: false, status: 409 });
    expect(await skipDelivery(current, String(card._id), String(userId), deps())).toEqual({ ok: true });
    expect(await removeSkippedDelivery({ ...current, organizationId: new Types.ObjectId() }, String(card._id), String(userId))).toMatchObject({ ok: false });
    expect(await removeSkippedDelivery(current, String(card._id), String(userId))).toEqual({ ok: true });
    expect(await removeSkippedDelivery(current, String(card._id), String(userId))).toEqual({ ok: true });
    const view = (await publishingView(current, String(card._id)))!;
    expect([...view.ready, ...view.recent].some(d => d.id === String(card._id))).toBe(false);
    expect(await PublishDelivery.findById(card._id).lean()).toMatchObject({ status: 'skipped', dismissedByUserId: userId });
    await runPublishing(await newRun(job._id, false), 'owner', current, deps());
    expect(await PublishDelivery.countDocuments({ itemId: card.itemId, platform: 'facebook' })).toBe(1);
    expect(published).toEqual([]);
  });
  it('loads an older completed notification into history while keeping its Reddit draft actionable', async () => {
    const job = await newJob();
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: 'roundup:week', status: 'processed', title: 'Game Nights This Week' });
    const posts = await PublishDelivery.insertMany(Array.from({ length: 15 }, (_, i) => ({ organizationId: org, companyId, jobId: job._id, itemId: new Types.ObjectId(), platform: 'facebook', mode: 'auto', status: 'posted', body: 'Posted schedule', updatedAt: new Date(100000 + i * 1000) })));
    const reddit = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'reddit', mode: 'manual', status: 'ready', body: 'Manual schedule', title: 'Game Nights This Week' });
    const view = (await publishingView(job, String(posts[0]._id)))!;
    expect(view.ready.map(d => d.id)).toContain(String(reddit._id));
    expect(view.ready.map(d => d.id)).not.toContain(String(posts[0]._id));
    expect(view.recent.map(d => d.id)).toContain(String(posts[0]._id));
  });
  it('opens an older delivery from a notification while retaining its job scope',async()=>{
    const job=await newJob(),itemId=new Types.ObjectId();
    const deliveries=await PublishDelivery.insertMany(Array.from({length:35},(_,i)=>({organizationId:org,companyId,jobId:job._id,itemId:new Types.ObjectId(),platform:'facebook',mode:'manual',status:'ready',body:`Post ${i}`,createdAt:new Date(100000+i*1000)})));
    const id=String(deliveries[0]._id);
    expect((await publishingView(job))!.ready.some(d=>d.id===id)).toBe(false);
    expect((await publishingView(job,id))!.ready[0].id).toBe(id);
    const failed=await PublishDelivery.create({organizationId:org,companyId,jobId:job._id,itemId,platform:'facebook',mode:'manual',status:'failed',body:'Needs help'});
    expect((await publishingView(job,String(failed._id)))!.ready[0].status).toBe('failed');
    const foreign=await PublishDelivery.create({organizationId:org,companyId,jobId:new Types.ObjectId(),itemId:new Types.ObjectId(),platform:'facebook',mode:'manual',status:'ready',body:'Different job'});
    expect((await publishingView(job,String(foreign._id)))!.ready.some(d=>d.id===String(foreign._id))).toBe(false);
  });
  it('drafts samples on a dry run without recording or posting anything', async () => {
    const job = await newJob();
    const run = await newRun(job._id, true);
    await runPublishing(run, 'owner', job.toObject(), deps());
    const done = await JobRun.findById(run._id).lean();
    expect(done?.status).toBe('needs_review');
    const output = done?.output as { records: { values: Record<string, unknown> }[] };
    expect(output.records.map((r) => r.values.platform)).toEqual(['Facebook', 'Bluesky', 'Reddit']);
    expect(output.records[2]!.values).toMatchObject({ post_title: 'New Game Release', post_copy: 'Reddit body', target_url: 'https://playbound.club/games/openra' });
    expect(await PublishItem.countDocuments()).toBe(0);
    expect(published).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('keeps platform drafts separate, caps Bluesky, and uses the game page in an explicitly existing-item preview', async () => {
    const job = await newJob();
    const run = await newRun(job._id, true);
    const calls: string[] = [];
    await runPublishing(run, 'owner', job.toObject(), { ...deps(), write: async ({ system }) => {
      calls.push(system);
      return JSON.stringify({ title: 'Game title', body: 'Useful game facts. '.repeat(50) });
    } });
    const done = await JobRun.findById(run._id).lean();
    const output = done?.output as { summary: string; records: { values: Record<string, unknown> }[] };
    const bluesky = output.records.find((r) => r.values.platform === 'Bluesky')!;
    const facebook = output.records.find((r) => r.values.platform === 'Facebook')!;
    expect([...String(bluesky.values.post_copy)].length).toBeLessThanOrEqual(300);
    expect(String(facebook.values.post_copy).length).toBeGreaterThan(300);
    expect(output.records.every((r) => r.values.target_url === 'https://playbound.club/games/openra')).toBe(true);
    expect(output.summary).toContain('existing game');
    expect(output.summary).toContain('not a new-publication notification');
    expect(calls.some((system) => system.includes('Bluesky'))).toBe(true);
    expect(published).toEqual([]);
  });

  describe('researching and reviewing a post about a new item', () => {
    const pageWords = 'Game factorio is a game about building and maintaining automated factories on an alien planet while defending them.';
    const research = (): Partial<PublishDeps> => ({
      search: async () => [{ url: 'https://www.pcgamer.com/factorio-review' }, { url: 'https://playbound.club/games/factorio' }],
      openPages: async (urls) => urls.map((url) => ({ url, status: 'opened' as const, title: 'Review', text: pageWords })),
    });
    const extract = JSON.stringify({ sameItem: true, facts: [{ fact: 'You build automated factories on an alien planet.', quote: 'building and maintaining automated factories on an alien planet' }] });
    const post = (body: string) => JSON.stringify({ title: 'New Game Release', body });
    const runOne = async (writer: PublishDeps['write'], extra: Partial<PublishDeps> = research()) => {
      const job = await newJob();
      await takeBaseline(job.toObject(), deps());
      pages.push('factorio');
      await runPublishing(await newRun(job._id, false), 'owner', (await Job.findById(job._id).lean())!, { ...deps(), ...extra, write: writer });
      return PublishDelivery.find().sort({ platform: 1 }).lean();
    };

    it('writes from checked facts, and shows them on the card', async () => {
      const prompts: string[] = [];
      const deliveries = await runOne(async ({ system, user }) => {
        if (system.startsWith('You pull facts')) return extract;
        if (system.startsWith('You check a')) return '{"verdict":"pass"}';
        prompts.push(user);
        return post('A specific post');
      });
      expect(prompts.every((user) => user.includes('You build automated factories') && user.includes('from pcgamer.com'))).toBe(true);
      expect(deliveries[0]?.researched).toMatchObject([{ fact: 'You build automated factories on an alien planet.', site: 'pcgamer.com' }]);
      expect(deliveries.map((d) => [d.status, d.heldFor ?? null])).toEqual([['ready', 'reddit'], ['ready', 'reddit'], ['ready', null]]);
    });

    it('rewrites once after a failed review, and posts the fix', async () => {
      const seen: string[] = [];
      const deliveries = await runOne(async ({ system, user }) => {
        if (system.startsWith('You pull facts')) return extract;
        seen.push(user);
        return post(user.includes('A reviewer rejected') ? 'Specific rewrite' : 'Generic post');
      }, { ...research(), review: async ({user}) => user.includes('Generic post') ? '{"verdict":"fail","problems":["Could be any game"]}' : '{"verdict":"pass"}' });
      expect(seen.some((user) => user.includes('Could be any game') && user.includes('Generic post'))).toBe(true);
      expect(deliveries.map((d) => d.body)).toEqual(['Specific rewrite', 'Specific rewrite', 'Specific rewrite']);
      expect(deliveries.map((d) => d.heldFor ?? null)).toEqual(['reddit', 'reddit', null]);
    });

    it('holds a post for a person when the reviewer still has a concern', async () => {
      const deliveries = await runOne(async ({ system }) => {
        if (system.startsWith('You pull facts')) return extract;
        return post('Still wrong');
      }, { ...research(), review: async () => '{"verdict":"fail","problems":["Sounds nothing like the brand"]}' });
      expect(published).toEqual([]);
      expect(deliveries.map((d) => d.status)).toEqual(['ready', 'ready', 'ready']);
      expect(deliveries[0]?.error).toContain('Sounds nothing like the brand');
      expect(deliveries.every(d => !d.heldFor)).toBe(true);
      // A failed review on an older card must not escape through delayed release either.
      await PublishDelivery.updateMany({ platform: { $in: ['facebook','bluesky'] } }, { $set: { heldFor: 'reddit' } });
      const job = (await Job.findOne().lean())!;
      await releaseHeldPosts(job, deliveries[0].itemId, String(userId), null, deps());
      expect(published).toEqual([]);
      expect(await PublishDelivery.countDocuments({ status: 'ready', error: /Sounds nothing like the brand/ })).toBe(3);
    });

    it('still writes the post when research finds nothing and the review cannot be read', async () => {
      const deliveries = await runOne(async () => post('From our own page'), { search: async () => { throw new Error('search down'); }, review: async () => 'not json' });
      expect(deliveries.map((d) => [d.body, d.status])).toEqual([['From our own page', 'ready'], ['From our own page', 'ready'], ['From our own page', 'ready']]);
      expect(deliveries[0]?.researched ?? []).toEqual([]);
      expect(deliveries.every(d => d.error?.includes('review did not complete'))).toBe(true);
      expect(published).toEqual([]);
    });

    it('asks a free model for facts whatever the job level, and the stronger model to write and review', async () => {
      const { askEngine } = await import('@/lib/ai/engine/ask');
      const ask = vi.mocked(askEngine);
      ask.mockClear();
      ask.mockImplementation(async (input) => {
        const text = input.system.startsWith('You pull facts') ? extract : input.system.startsWith('You check a') ? '{"verdict":"pass"}' : post('A post');
        return { text, model: 'm', usedFallback: false };
      });
      try {
        await runOne(undefined, { ...research(), review: undefined });
        const calls = ask.mock.calls.map(([input]) => input);
        expect(calls.filter((input) => input.system.startsWith('You pull facts')).every((input) => input.level === 'free' && input.need === 'utility')).toBe(true);
        expect(calls.some((input) => input.system.startsWith('You pull facts'))).toBe(true);
        const paid = calls.filter((input) => !input.system.startsWith('You pull facts'));
        expect(paid.length).toBeGreaterThan(0);
        expect(paid.every((input) => input.need === 'review')).toBe(true);
        expect(paid[0].validate?.('bad format')).toContain('verdict');
        expect(paid[0].validate?.('{"verdict":"pass"}')).toBeNull();
        expect(paid.some((input) => input.system.startsWith('You check a') && input.system.includes('Warm and nerdy') && input.system.includes('Content and Marketing'))).toBe(true);
      } finally {
        ask.mockReset();
        ask.mockResolvedValue(null);
      }
    });
  });

  it('posts only what appears after the baseline: auto channels publish, manual ones become cards', async () => {
    const job = await newJob();
    expect(await takeBaseline(job.toObject(), deps())).toBe(2);

    const quiet = await newRun(job._id, false);
    await runPublishing(quiet, 'owner', (await Job.findById(job._id).lean())!, deps());
    expect((await JobRun.findById(quiet._id).lean())?.output).toMatchObject({ summary: 'No new games. Checked 2 eligible source items; 2 already handled.' });
    expect(sendEmail).not.toHaveBeenCalled();

    pages.push('factorio');
    const run = await newRun(job._id, false);
    await runPublishing(run, 'owner', (await Job.findById(job._id).lean())!, deps());
    // Facebook and Bluesky wait for the Reddit card, then go out once it is posted.
    expect((await JobRun.findById(run._id).lean())?.status).toBe('completed');
    expect(published).toEqual([]);
    const reddit = await PublishDelivery.findOne({ platform: 'reddit' }).lean();
    expect(await markPosted((await Job.findById(job._id).lean())!, String(reddit!._id), String(userId), undefined, deps())).toEqual({ ok: true });
    expect(published.map((p) => p.platform).sort()).toEqual(['bluesky', 'facebook']);
    const deliveries = await PublishDelivery.find().sort({ platform: 1 }).lean();
    expect(deliveries.map((d) => [d.platform, d.status])).toEqual([['bluesky', 'posted'], ['facebook', 'posted'], ['reddit', 'posted']]);
    expect(deliveries.map((d) => d.heldFor ?? null)).toEqual([null, null, null]);
    expect(deliveries.find((d) => d.platform === 'reddit')).toMatchObject({ title: 'New Game Release', link: 'https://playbound.club/games/factorio', assets: [{ kind: 'image', url: 'https://playbound.club/factorio.jpg' }] });
    expect(sendEmail).not.toHaveBeenCalled();

    // The next hour finds nothing new and posts nothing again.
    const again = await newRun(job._id, false);
    await runPublishing(again, 'owner', (await Job.findById(job._id).lean())!, deps());
    expect(published).toHaveLength(2);
    expect(await PublishDelivery.countDocuments()).toBe(3);
  });

  it('retries a game whose page timed out without reposting or reviving other skipped items', async () => {
    const job = await newJob();
    await takeBaseline(job.toObject(), deps());
    pages.push('wings-of-dawn');
    const first = await newRun(job._id, false);
    await runPublishing(first, 'owner', (await Job.findById(job._id).lean())!, {
      ...deps(),
      fetcher: async (url) => {
        if (url.endsWith('/games/wings-of-dawn')) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        return fetcher(url);
      },
    });
    const item = await PublishItem.findOne({ key: 'https://playbound.club/games/wings-of-dawn' }).lean();
    expect(item).toMatchObject({ status: 'skipped', skipReason: expect.stringContaining('timeout') });
    expect(await PublishDelivery.countDocuments()).toBe(0);
    expect(await JobRun.findById(first._id).lean()).toMatchObject({ status: 'needs_review', output: { gaps: [expect.stringContaining('timeout')] } });
    expect(sendEmail).not.toHaveBeenCalled();

    const second = await newRun(job._id, false);
    await runPublishing(second, 'owner', (await Job.findById(job._id).lean())!, deps());
    expect(await PublishItem.findById(item!._id).lean()).toMatchObject({ status: 'processed' });
    expect(await PublishDelivery.countDocuments()).toBe(3);

    const third = await newRun(job._id, false);
    await runPublishing(third, 'owner', (await Job.findById(job._id).lean())!, deps());
    expect(await PublishDelivery.countDocuments()).toBe(3);
    expect((await JobRun.findById(third._id).lean())?.output).toMatchObject({ summary: expect.stringMatching(/^No new games\. Checked \d+ eligible source items; \d+ already handled\.$/) });
  });

  describe('passing Reddit edits on to Facebook and Bluesky', () => {
    const writer = (edited: (system: string, user: string) => string | null): PublishDeps['write'] => async ({ system, user }) => {
      if (system.startsWith('A person edited the Reddit post')) return edited(system, user);
      return system.includes('{"title"') ? JSON.stringify({ title: 'New Game Release', body: 'Reddit body as written' }) : JSON.stringify({ body: system.startsWith('You write one Bluesky') ? 'Bluesky as written' : 'Facebook as written' });
    };
    const start = async (write: PublishDeps['write']) => {
      const job = await newJob();
      await takeBaseline(job.toObject(), deps());
      pages.push('factorio');
      await runPublishing(await newRun(job._id, false), 'owner', (await Job.findById(job._id).lean())!, { ...deps(), write });
      const current = (await Job.findById(job._id).lean())!;
      const card = async (platform: string) => (await PublishDelivery.findOne({ platform }).lean())!;
      return { current, card };
    };

    it('rewrites each held post with the Reddit edits, then posts it', async () => {
      const prompts: string[] = [];
      const write = writer((system, user) => {
        prompts.push(user);
        return JSON.stringify({ body: system.includes('Bluesky') ? 'Bluesky with the edits' : 'Facebook with the edits' });
      });
      const { current, card } = await start(write);
      const reddit = await card('reddit');
      expect(await editDelivery(current, String(reddit._id), { body: 'Reddit body with a correction' })).toEqual({ ok: true });
      expect(await markPosted(current, String(reddit._id), String(userId), undefined, { ...deps(), write })).toEqual({ ok: true });
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).toContain('Reddit body as written');
      expect(prompts[0]).toContain('Reddit body with a correction');
      expect((await card('facebook')).body).toBe('Facebook with the edits');
      expect((await card('bluesky')).body).toBe('Bluesky with the edits');
      expect(published.map((p) => p.text).sort()).toEqual(['Bluesky with the edits', 'Facebook with the edits']);
    });

    it('posts them as written when Reddit was not edited, without asking a model', async () => {
      const edits = vi.fn(() => null);
      const { current, card } = await start(writer(edits));
      await markPosted(current, String((await card('reddit'))._id), String(userId), undefined, deps());
      expect(edits).not.toHaveBeenCalled();
      expect(published.map((p) => p.text).sort()).toEqual(['Bluesky as written', 'Facebook as written']);
    });

    it('keeps a post the person already edited as they wrote it', async () => {
      const write = writer((system) => JSON.stringify({ body: system.includes('Bluesky') ? 'Bluesky with the edits' : 'Facebook with the edits' }));
      const { current, card } = await start(write);
      await editDelivery(current, String((await card('facebook'))._id), { body: 'Facebook my own way' });
      const reddit = await card('reddit');
      await editDelivery(current, String(reddit._id), { body: 'Reddit body with a correction' });
      await markPosted(current, String(reddit._id), String(userId), undefined, { ...deps(), write });
      expect((await card('facebook')).body).toBe('Facebook my own way');
      expect((await card('bluesky')).body).toBe('Bluesky with the edits');
    });

    it('holds back a post the edits could not be applied to, and says why', async () => {
      const write = writer(() => null);
      const { current, card } = await start(write);
      const reddit = await card('reddit');
      await editDelivery(current, String(reddit._id), { body: 'Reddit body with a correction' });
      await markPosted(current, String(reddit._id), String(userId), undefined, { ...deps(), write });
      expect(published).toEqual([]);
      const facebook = await card('facebook');
      expect(facebook).toMatchObject({ status: 'ready', body: 'Facebook as written', error: expect.stringContaining('could not apply and verify your Reddit edits') });
      expect(facebook.heldFor).toBeUndefined();
    });

    it('checks Voice again after adapting human edits for another channel', async () => {
      const write = writer(() => JSON.stringify({body:'A rewrite that misses our voice'}));
      const {current,card} = await start(write);
      const reddit = await card('reddit');
      await editDelivery(current,String(reddit._id),{body:'A concrete human correction'});
      const review = vi.fn(async () => JSON.stringify({verdict:'fail',problems:['The rewrite adds hype.']}));
      await markPosted(current,String(reddit._id),String(userId),undefined,{...deps(),write,review});
      expect(review).toHaveBeenCalledTimes(2);
      expect(review.mock.calls[0]).toBeDefined();
      expect(published).toEqual([]);
      expect(await card('facebook')).toMatchObject({status:'ready',error:expect.stringContaining('approved Voice')});
    });

    it('shows one card: the Reddit post, with the waiting posts on it', async () => {
      const { current } = await start(writer(() => null));
      const view = (await publishingView(current))!;
      expect(view.ready.map((d) => d.platform)).toEqual(['reddit']);
      expect(view.ready[0]?.following?.map((d) => d.platform).sort()).toEqual(['bluesky', 'facebook']);
    });

    it('asks again for a Bluesky post the edits made too long, instead of cutting it', async () => {
      const long = 'x'.repeat(400);
      const asked: string[] = [];
      const write = writer((system, user) => {
        if (!system.includes('Bluesky')) return JSON.stringify({ body: 'Facebook with the edits' });
        asked.push(user);
        return JSON.stringify({ body: user.includes('Keep it under 300') ? 'Bluesky short with the edits' : long });
      });
      const { current, card } = await start(write);
      const reddit = await card('reddit');
      await editDelivery(current, String(reddit._id), { body: 'Reddit body with a correction' });
      await markPosted(current, String(reddit._id), String(userId), undefined, { ...deps(), write });
      expect(asked).toHaveLength(2);
      expect((await card('bluesky')).body).toBe('Bluesky short with the edits');
    });

    it('keeps even a one-word change the person made to a waiting post', async () => {
      const write = writer((system) => JSON.stringify({ body: system.includes('Bluesky') ? 'Bluesky with the edits' : 'Facebook with the edits' }));
      const { current, card } = await start(write);
      await editDelivery(current, String((await card('bluesky'))._id), { body: 'Bluesky as written!' });
      const reddit = await card('reddit');
      await editDelivery(current, String(reddit._id), { body: 'Reddit body with a correction' });
      await markPosted(current, String(reddit._id), String(userId), undefined, { ...deps(), write });
      expect((await card('bluesky')).body).toBe('Bluesky as written!');
    });

    it('lets them go as written when Reddit is skipped', async () => {
      const { current, card } = await start(writer(() => null));
      await skipDelivery(current, String((await card('reddit'))._id), String(userId), deps());
      expect(published.map((p) => p.text).sort()).toEqual(['Bluesky as written', 'Facebook as written']);
    });

    it('sends them as written once nobody has handled Reddit for a day', async () => {
      const { current } = await start(writer(() => null));
      await runPublishing(await newRun(current._id, false), 'owner', current, deps());
      expect(published).toEqual([]);
      await PublishDelivery.updateMany({ heldFor: 'reddit' }, { $set: { holdUntil: new Date(Date.now() - 1000) } });
      await runPublishing(await newRun(current._id, false), 'owner', (await Job.findById(current._id).lean())!, deps());
      expect(published.map((p) => p.text).sort()).toEqual(['Bluesky as written', 'Facebook as written']);
      expect(await PublishDelivery.countDocuments({ heldFor: 'reddit' })).toBe(0);
    });

    it('never posts a held post twice when Reddit is posted and the wait runs out together', async () => {
      const { current, card } = await start(writer(() => null));
      await PublishDelivery.updateMany({ heldFor: 'reddit' }, { $set: { holdUntil: new Date(Date.now() - 1000) } });
      await Promise.all([
        markPosted(current, String((await card('reddit'))._id), String(userId), undefined, deps()),
        runPublishing(await newRun(current._id, false), 'owner', current, deps()),
      ]);
      expect(published).toHaveLength(2);
    });
  });

  it('turns a failed automatic post into a card and switches that channel to manual with a note', async () => {
    const job = await newJob();
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.channels': [{ platform: 'facebook', mode: 'auto' }, { platform: 'bluesky', mode: 'auto' }] } });
    await takeBaseline(job.toObject(), deps());
    failFacebook = new PublishError('needs_permission', 'The Facebook connection is not allowed to post.');
    pages.push('factorio');
    const run = await newRun(job._id, false);
    await runPublishing(run, 'owner', (await Job.findById(job._id).lean())!, deps());
    const facebook = await PublishDelivery.findOne({ platform: 'facebook' }).lean();
    expect(facebook).toMatchObject({ status: 'ready', error: expect.stringContaining('not allowed to post') });
    const view = await publishingView((await Job.findById(job._id).lean())!);
    expect(view?.channels.find((c) => c.platform === 'facebook')?.mode).toBe('manual');
    expect(view?.notes.facebook).toContain('not allowed to post');
    expect(view?.ready.map((d) => d.platform).sort()).toEqual(['facebook']);

    // Once the account is fixed, the card can be posted through the API.
    failFacebook = null;
    const itemRead = vi.spyOn(PublishItem, 'findById').mockImplementationOnce(() => {
      throw Object.assign(new Error('TLS pool reset'), { name: 'MongoNetworkError' });
    });
    const before = published.length;
    expect(await postDeliveryNow(job.toObject(), String(facebook!._id), String(userId), deps())).toEqual({ ok: true });
    expect(itemRead).toHaveBeenCalledTimes(2);
    itemRead.mockRestore();
    expect(published).toHaveLength(before + 1);
    expect(await PublishDelivery.findById(facebook!._id).lean()).toMatchObject({ status: 'posted', postedUrl: expect.stringContaining('facebook.com') });
  });

  it('records a burst of new pages as a site change instead of posting them', async () => {
    const job = await newJob();
    await takeBaseline(job.toObject(), deps());
    pages.push('a', 'b', 'c', 'd', 'e', 'f');
    const run = await newRun(job._id, false);
    await runPublishing(run, 'owner', (await Job.findById(job._id).lean())!, deps());
    expect(published).toEqual([]);
    expect(await PublishItem.countDocuments({ status: 'skipped' })).toBe(6);
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ status: 'needs_review', output: { gaps: [expect.stringContaining('6 new games appeared at once')] } });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('records the existing pages on its first run if the baseline was never taken', async () => {
    const job = await newJob();
    const run = await newRun(job._id, false);
    await runPublishing(run, 'owner', job.toObject(), deps());
    expect(await PublishItem.countDocuments({ status: 'baseline' })).toBe(2);
    expect(published).toEqual([]);
  });

  it('fails clearly without an approved Voice, returning a dry run to the design', async () => {
    await BrandVoice.deleteMany({});
    const job = await newJob();
    const run = await newRun(job._id, true);
    await runPublishing(run, 'owner', job.toObject(), deps());
    expect(await JobRun.findById(run._id).lean()).toMatchObject({ status: 'failed', error: expect.stringContaining('Voice') });
    expect((await Job.findById(job._id).lean())?.status).toBe('proposed');
  });

  it('reviews mailbox social copy even when it does not use the stronger site-post writer', async () => {
    const watchId=new Types.ObjectId();
    await WatchItem.create({organizationId:org,watchId,mailboxId:new Types.ObjectId(),gmailId:'mailbox-review',fromEmail:'offers@example.test',fromName:'Sample Brand',subject:'A weekend update',sentAt:new Date(),flagged:true,summary:'A weekend update'});
    const job=await Job.create({organizationId:org,companyId,createdByUserId:userId,status:'testing',request:'Draft a social update',publishing:{...config,source:{type:'mailbox',watchId:String(watchId),noun:'update'},channels:[{platform:'facebook',mode:'auto'}]},design:{skill:'social_publish'}});
    const review=vi.fn(async()=>null);
    const run=await newRun(job._id,true);
    await runPublishing(run,'owner',job.toObject(),{...deps(),review});
    expect(review).toHaveBeenCalledOnce();
    const result=await JobRun.findById(run._id).lean();
    expect(result?.output.records).toHaveLength(1);
    expect(result?.output.gaps.join(' ')).toContain('review did not complete');
    expect(published).toEqual([]);
  });

  it('carries approved samples and company-scoped editorial feedback, but never treats a draft Voice as approved', async () => {
    await BrandVoice.updateOne({organizationId:org,companyId},{$set:{examples:'Pick a game that respects your time.'}});
    const job = await newJob();
    const delivery = await PublishDelivery.create({organizationId:org,companyId,jobId:job._id,itemId:new Types.ObjectId(),platform:'facebook',mode:'manual',status:'ready',body:'An amazing new release!!!'});
    await editDelivery(job.toObject(),String(delivery._id),{body:'Try this with friends this weekend.'});
    const context = await brandVoiceContext(org,companyId);
    expect(context).toContain('Content and Marketing share responsibility');
    expect(context).toContain('Pick a game that respects your time.');
    expect(context).toContain('Try this with friends this weekend.');
    expect(await brandVoiceContext(org,new Types.ObjectId())).toBe('');
    await BrandVoice.updateOne({organizationId:org,companyId},{$set:{status:'draft'}});
    expect(await brandVoiceContext(org,companyId)).toBe('');
    expect(await brandVoiceContext(org,companyId,true)).toContain('Pick a game that respects your time.');
  });

  it('lets a person mark a card posted once, or skip it', async () => {
    const job = await newJob();
    await takeBaseline(job.toObject(), deps());
    pages.push('factorio');
    await runPublishing(await newRun(job._id, false), 'owner', (await Job.findById(job._id).lean())!, deps());
    const reddit = await PublishDelivery.findOne({ platform: 'reddit' }).lean();
    expect(await markPosted(job, String(reddit!._id), String(userId), 'not a link')).toMatchObject({ ok: false, status: 400 });
    expect(await markPosted(job, String(reddit!._id), String(userId), 'https://www.reddit.com/r/PlayBoundGaming/comments/1')).toEqual({ ok: true });
    expect(await markPosted(job, String(reddit!._id), String(userId))).toMatchObject({ ok: false, status: 409 });
    expect(await skipDelivery(job, String(reddit!._id), String(userId))).toMatchObject({ ok: false, status: 409 });
    expect(await PublishDelivery.findById(reddit!._id).lean()).toMatchObject({ status: 'posted', postedUrl: 'https://www.reddit.com/r/PlayBoundGaming/comments/1' });
  });

  it('returns a post stuck mid-publish to the cards with a warning, never retrying it', async () => {
    const job = await newJob();
    const item = await PublishItem.create({ organizationId: org, jobId: job._id, companyId, key: 'k', status: 'processed' });
    const stuck = await PublishDelivery.create({ organizationId: org, jobId: job._id, companyId, itemId: item._id, platform: 'bluesky', mode: 'auto', status: 'publishing', body: 'x' });
    await PublishDelivery.collection.updateOne({ _id: stuck._id }, { $set: { updatedAt: new Date(Date.now() - 30 * 60_000) } });
    expect(await recoverStuckDeliveries()).toBe(1);
    expect(await PublishDelivery.findById(stuck._id).lean()).toMatchObject({ status: 'uncertain', error: expect.stringContaining('confirmation is missing') });
    expect(await postDeliveryNow(job, String(stuck._id), String(userId))).toMatchObject({ ok: false });
    expect(await markPosted(job, String(stuck._id), String(userId), 'https://bsky.app/profile/example/post/1')).toMatchObject({ ok: true });
  });
});

describe('admin publishing jobs (deals from the inbox into the site admin)', () => {
  const watchId = new Types.ObjectId();
  const mailboxId = new Types.ObjectId();
  const fields = [
    { key: 'casino', label: 'Casino', type: 'text' as const, selector: '#casino', required: true },
    { key: 'offer', label: 'Offer', type: 'textarea' as const, selector: '#offer', required: true },
  ];
  const adminConfig = {
    source: { type: 'mailbox' as const, watchId: String(watchId), noun: 'deal' },
    channels: [{ platform: 'admin' as const, mode: 'auto' as const }],
    examples: {},
    notifyUserIds: [] as string[],
    brief: 'Add the best casino deals from our email to the admin',
    admin: { baseUrl: 'https://fg.club', formUrl: 'https://fg.club/admin/deals/new', listUrl: 'https://fg.club/admin/deals', fields, submit: { selector: 'button', label: 'Save' }, learnedAt: '2026-10-17' },
  };
  const deal = (pay: number, credit: number) => ({ mode: 'pay_vs_credited_value', you_pay: pay, baseline_value: credit, pay_unit: 'USD', credit_unit: 'SC', units_comparable: false, effective_savings_pct: 0, bonus_pct: credit / pay - 1, confidence: 0.9, source: 'regex' });
  let n = 0;
  const email = (from: string, subject: string, pay: number, credit: number) =>
    WatchItem.create({ organizationId: org, watchId, mailboxId, gmailId: `g${(n += 1)}`, fromEmail: from, fromName: 'Golden Hearts', subject, sentAt: new Date(Date.now() - (100 - n) * 60_000), flagged: true, summary: subject, bestDeal: deal(pay, credit) });
  let saved: Record<string, unknown>[];
  let signedIn: boolean;
  const browser: AdminBrowser = {
    inspect: async () => ({ url: '', title: '', loggedIn: signedIn, fields, submit: { selector: 'button', label: 'Save' }, links: [], headings: [] }),
    fill: async (_s, input) => {
      if (!signedIn) return { url: input.url, title: '', loggedIn: false, submitted: false, missing: [], errors: [], text: '', screenshot: null };
      if (input.submit) saved.push(input.values);
      return { url: 'https://fg.club/admin/deals', title: '', loggedIn: true, submitted: input.submit, missing: [], errors: [], text: '', screenshot: 'jpeg-base64' };
    },
    read: async () => ({ loggedIn: true, text: saved.map((v) => `${v.casino} ${v.offer}`).join('\n') }),
  };
  const adminWrite = async ({ user }: { user: string }) => JSON.stringify({ casino: 'Golden Hearts', offer: /Deal: (.*)/.exec(user)?.[1] ?? 'offer' });
  const adminDeps = (): PublishDeps => ({ ...deps(), write: adminWrite, admin: browser, adminSession: { baseUrl: 'https://fg.club', cookies: [] } });
  const adminJob = () => Job.create({ organizationId: org, companyId, createdByUserId: userId, status: 'testing', request: adminConfig.brief, publishing: adminConfig, design: { skill: 'social_publish' } });

  beforeEach(async () => {
    await BrandVoice.deleteMany({});
    saved = [];
    signedIn = true;
  });

  it('publishes admin records but only enables site sharing above 30% verified value', async () => {
    const ruleFields = [
      ...fields,
      { key: 'status', label: 'Status', type: 'select' as const, selector: '#status', required: true, options: [{ value: 'published', label: 'Published' }] },
      { key: 'facebook', label: 'Facebook', type: 'checkbox' as const, selector: '#facebook', required: false },
      { key: 'bluesky', label: 'Bluesky', type: 'checkbox' as const, selector: '#bluesky', required: false },
    ];
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin.fields': ruleFields, 'publishing.adminFieldRules': [
      { field: 'status', value: 'published' },
      { field: 'facebook', value: true, otherwise: false, whenValueOverPct: 30 },
      { field: 'bluesky', value: true, otherwise: false, whenValueOverPct: 30 },
    ] } });
    const current = (await Job.findById(job._id).lean())!;
    await takeBaseline(current, adminDeps());
    const retail = await email('shop@example.com', 'Final Hours: $48 off Cordless Tire Inflator', 89.99, 119.99);
    await WatchItem.updateOne({ _id: retail._id }, { $set: { 'bestDeal.mode': 'retail_list_vs_sale', 'bestDeal.credit_unit': 'USD' } });
    await email('a@example.com', 'Below thirty', 100, 120);
    await email('b@example.com', 'Exactly thirty', 100, 130);
    await email('c@example.com', 'Above thirty', 100, 140);
    await runPublishing(await newRun(job._id, false), 'owner', current, adminDeps());
    expect(saved).toHaveLength(3);
    expect(saved.map((v) => [v.status, v.facebook, v.bluesky])).toEqual([
      ['published', false, false], ['published', false, false], ['published', true, true],
    ]);
  });

  describe('an email that lists several packages', () => {
    const amountFields = [
      ...fields,
      { key: 'spend', label: 'Spend', type: 'number' as const, selector: '#spend', required: false },
      { key: 'get', label: 'Get', type: 'number' as const, selector: '#get', required: false },
      { key: 'value', label: 'Value', type: 'number' as const, selector: '#value', required: false },
    ];
    const packaged = (from: string, subject: string, offers: ReturnType<typeof deal>[]) => WatchItem.create({ organizationId: org, watchId, mailboxId, gmailId: `g${(n += 1)}`, fromEmail: from, fromName: 'Golden Hearts', subject, sentAt: new Date(Date.now() - (100 - n) * 60_000), flagged: true, summary: subject, bestDeal: offers[0], deals: offers, offers });
    // The model always picks the small package, as it did on the card that started this.
    const wrongPackage = async ({ user }: { user: string }) => JSON.stringify({ casino: 'Golden Hearts', offer: /Deal: (.*)/.exec(user)?.[1] ?? 'offer', spend: 25, get: 30, value: 99 });
    const splitDeps = (): PublishDeps => ({ ...adminDeps(), write: wrongPackage });
    const splitJob = async () => {
      const job = await adminJob();
      await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin.fields': amountFields, 'publishing.adminValueField': 'value' } });
      const current = (await Job.findById(job._id).lean())!;
      await takeBaseline(current, splitDeps());
      return current;
    };

    it('adds one deal per package, each with its own amounts and value, once', async () => {
      const job = await splitJob();
      await packaged('promo@spinfinite.example', 'Winfinite Wednesday', [deal(50, 63), deal(25, 30)]);
      await runPublishing(await newRun(job._id, false), 'owner', job, splitDeps());
      expect(saved.map((v) => [v.spend, v.get, v.value])).toEqual([['25', '30', '20'], ['50', '63', '26']]);
      await runPublishing(await newRun(job._id, false), 'owner', job, splitDeps());
      expect(saved).toHaveLength(2);
    });

    it('shares only the best package, while every package goes on the site', async () => {
      const job = await splitJob();
      await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin.fields': [...amountFields, { key: 'facebook', label: 'Facebook', type: 'checkbox' as const, selector: '#facebook', required: false }], 'publishing.adminFieldRules': [{ field: 'facebook', value: true, otherwise: false, whenValueOverPct: 30 }] } });
      await packaged('promo@share.example', 'Both over thirty', [deal(50, 80), deal(25, 35)]);
      await runPublishing(await newRun(job._id, false), 'owner', (await Job.findById(job._id).lean())!, splitDeps());
      expect(saved.map((v) => [v.spend, v.facebook])).toEqual([['25', false], ['50', true]]);
    });

    it('gives a social job only the best package', async () => {
      await BrandVoice.create({ organizationId: org, companyId, status: 'approved', persona: 'Plain and friendly.', updatedByUserId: userId });
      const social = await newJob();
      await Job.updateOne({ _id: social._id }, { $set: { publishing: { source: adminConfig.source, channels: [{ platform: 'bluesky', mode: 'manual' }], minimumSocialValuePct: 10 } } });
      const current = (await Job.findById(social._id).lean())!;
      await takeBaseline(current, deps());
      const item = await packaged('promo@social.example', 'Two packages', [deal(50, 80), deal(25, 35)]);
      await runPublishing(await newRun(social._id, false), 'owner', current, deps());
      const items = await PublishItem.find({ jobId: social._id, status: 'processed' }).lean();
      expect(items.map((row) => row.key)).toEqual([String(item._id)]);
      expect(await PublishDelivery.countDocuments({ jobId: social._id, platform: 'bluesky' })).toBe(1);
    });

    it('keeps an email scanned before packages were recorded as one deal', async () => {
      const job = await splitJob();
      await WatchItem.create({ organizationId: org, watchId, mailboxId, gmailId: `g${(n += 1)}`, fromEmail: 'old@spinfinite.example', fromName: 'Golden Hearts', subject: 'Older email', sentAt: new Date(), flagged: true, summary: 'Older email', bestDeal: deal(50, 63), deals: [deal(50, 63), deal(25, 30)] });
      await runPublishing(await newRun(job._id, false), 'owner', job, splitDeps());
      expect(saved.map((v) => [v.spend, v.get])).toEqual([['50', '63']]);
    });

    it('does not mistake several packages for a flood of new items', async () => {
      const job = await splitJob();
      await packaged('a@one.example', 'One', [deal(50, 63), deal(25, 30), deal(100, 130)]);
      await packaged('b@two.example', 'Two', [deal(50, 70), deal(25, 32), deal(100, 140)]);
      await runPublishing(await newRun(job._id, false), 'owner', job, splitDeps());
      expect(saved).toHaveLength(6);
    });

    it('queues every package when an email is added by hand', async () => {
      const job = await splitJob();
      await Job.updateOne({ _id: job._id }, { $set: { status: 'active' } });
      await Job.updateMany({ _id: { $ne: job._id }, 'publishing.source.watchId': String(watchId) }, { $set: { status: 'paused' } });
      const item = await packaged('c@three.example', 'Three', [deal(50, 63), deal(25, 30)]);
      await queueExistingAdminItem({ organizationId: org, userId, role: 'admin' } as never, String(item._id), splitDeps());
      const cards = await PublishDelivery.find({ jobId: job._id, platform: 'admin', status: 'ready' }).lean();
      expect(cards.map((card) => [card.values?.spend, card.values?.get]).sort()).toEqual([['25', '30'], ['50', '63']]);
    });
  });

  it('says why a review card has no values, and fills it in again on request', async () => {
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.channels': [{ platform: 'admin', mode: 'manual' }] } });
    const current = (await Job.findById(job._id).lean())!;
    await takeBaseline(current, adminDeps());
    await email('promo@example.com', 'Limited-Time Steal: 60 FREE SC for $40', 40, 60);
    await runPublishing(await newRun(job._id, false), 'owner', current, { ...adminDeps(), write: async () => null });
    const card = await PublishDelivery.findOne({ jobId: job._id, platform: 'admin' }).lean();
    expect(card).toMatchObject({ status: 'ready', error: expect.stringContaining('could not fill in the form values') });
    expect(Object.keys(card?.values ?? {})).toEqual([]);
    expect(card?.body).toContain('Limited-Time Steal');
    expect((await publishingView((await Job.findById(job._id).lean())!))?.ready[0]).toMatchObject({ fields: [], error: expect.stringContaining('Fill it in again') });
    expect(saved).toEqual([]);

    expect(await refillAdminDelivery(job.toObject(), String(card!._id), adminDeps())).toEqual({ ok: true });
    const refilled = await PublishDelivery.findById(card!._id).lean();
    expect(refilled?.values).toMatchObject({ casino: 'Golden Hearts' });
    expect(refilled?.error).toBeUndefined();
    expect(saved).toEqual([]);
    expect(await refillAdminDelivery(job.toObject(), String(card!._id), { ...adminDeps(), write: async () => null })).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('could not fill in') });
  });

  it('saves reviewed admin values and posts those edits without regenerating them', async () => {
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin.fields': [...fields, { key: 'title', label: 'Title', type: 'text', selector: '#title', required: true }, { key: 'slug', label: 'Slug', type: 'text', selector: '#slug', required: true }], 'publishing.adminFieldRules': [{ field: 'offer', value: 'Generated offer' }] } });
    const mail = await email('offers@example.com', 'Editable deal', 20, 25);
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: String(mail._id), status: 'processed' });
    const card = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'admin', mode: 'manual', status: 'ready', body: 'Deal', values: { casino: 'Original casino', offer: 'Original offer' }, screenshot: 'old-preview' });
    expect(await editDelivery(job, String(card._id), { values: { title: 'Corrected title', slug: 'ignored-manual-slug', offer: 'Corrected terms' } })).toEqual({ ok: true });
    expect(await PublishDelivery.findById(card._id).select('+screenshot').lean()).toMatchObject({ valuesReviewed: true, values: { casino: 'Original casino', offer: 'Corrected terms' } });
    expect((await PublishDelivery.findById(card._id).select('+screenshot').lean())?.screenshot).toBeUndefined();
    const view = await publishingView((await Job.findById(job._id).lean())!);
    expect(view?.ready[0].editableFields?.map(field => field.key)).toEqual(['offer', 'title']);
    expect(await postDeliveryNow(job.toObject(), String(card._id), String(userId), adminDeps())).toEqual({ ok: true });
    expect(saved).toEqual([{ title: 'Corrected title', slug: 'corrected-title', casino: 'Original casino', offer: 'Corrected terms' }]);
    expect(await editDelivery(job, String(card._id), { values: { casino: 'Late edit', offer: 'Too late' } })).toMatchObject({ ok: false, status: 409 });
  });

  it('rejects unknown admin fields, missing required values and another job’s card', async () => {
    const job = await adminJob();
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: 'validated-review', status: 'processed' });
    const card = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'admin', mode: 'manual', status: 'ready', body: 'Deal', values: { casino: 'Original', offer: 'Original' } });
    expect(await editDelivery(job, String(card._id), { values: { casino: 'Casino', offer: 'Offer', secret: 'not a form field' } })).toMatchObject({ ok: false, status: 400 });
    expect(await editDelivery(job, String(card._id), { values: { casino: 'Different casino', offer: 'Offer' } })).toMatchObject({ ok: false, status: 400, error: expect.stringContaining('Casino cannot') });
    expect(await editDelivery(job, String(card._id), { values: { casino: 'Casino' } })).toMatchObject({ ok: false, status: 400 });
    expect(await editDelivery({ _id: new Types.ObjectId(), organizationId: org }, String(card._id), { values: { casino: 'Casino', offer: 'Offer' } })).toMatchObject({ ok: false, status: 409 });
    expect((await PublishDelivery.findById(card._id).lean())?.values).toEqual({ casino: 'Original', offer: 'Original' });
  });

  it('blocks already queued gameplay rewards before admin submission or social confirmation', async () => {
    const mail = await email('offers@example.com', 'Your Share of 5,000 SC in Prize Drops Awaits!', 0.2, 1);
    await WatchItem.updateOne({ _id: mail._id }, { $set: { text: 'Daily challenge: 20 spins at 0.20 SC+ earns 1 SC. Every 1 SC played earns 10 XP. Reach Tier 5 for a RAFFLE ENTRY.' } });
    const job = await adminJob();
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: String(mail._id), status: 'processed' });
    const card = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'admin', mode: 'manual', status: 'ready', body: 'Incorrect 400% deal' });
    expect(await postDeliveryNow(job.toObject(), String(card._id), String(userId), adminDeps())).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('gameplay reward') });
    await PublishDelivery.updateOne({ _id: card._id }, { $set: { platform: 'reddit' } });
    expect(await markPosted(job, String(card._id), String(userId))).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('gameplay reward') });
    expect(saved).toHaveLength(0);
    expect(await takeBaseline(job.toObject(), adminDeps())).toBe(0);
  });

  it('blocks a previously queued recipient-only offer before any admin or social delivery', async () => {
    const mail = await email('offers@example.com', 'Personal offer', 5.99, 10);
    await WatchItem.updateOne({ _id: mail._id }, { $set: { text: 'Exclusive offer for: player@example.com' } });
    const job = await adminJob();
    const item = await PublishItem.create({ organizationId: org, companyId, jobId: job._id, key: String(mail._id), status: 'processed' });
    const card = await PublishDelivery.create({ organizationId: org, companyId, jobId: job._id, itemId: item._id, platform: 'admin', mode: 'manual', status: 'ready', body: 'Old queued deal' });
    expect(await postDeliveryNow(job.toObject(), String(card._id), String(userId), adminDeps())).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('restricted') });
    expect(await markPosted(job, String(card._id), String(userId))).toMatchObject({ ok: false, status: 409 });
    expect(saved).toHaveLength(0);
    expect(await takeBaseline(job.toObject(), adminDeps())).toBe(0);
  });

  it('limits Reddit deals across jobs and employees, rotates casinos, and queues blocked cards', async () => {
    const job = await newJob();
    const secondJob = await newJob();
    const publishing = { source: adminConfig.source, channels: [{ platform: 'reddit', mode: 'manual' }], minimumSocialValuePct: 30, redditDealPolicy: { timezone: 'America/Chicago' } };
    await Job.updateMany({ _id: { $in: [job._id, secondJob._id] } }, { $set: { publishing } });
    const card = async (casino: string, jobId = job._id) => {
      const mail = await email(`offers@${casino}.com`, casino, 20, 30);
      const item = await PublishItem.create({ organizationId: org, companyId, jobId, key: String(mail._id), status: 'processed' });
      return PublishDelivery.create({ organizationId: org, companyId, jobId, itemId: item._id, platform: 'reddit', mode: 'manual', status: 'ready', body: casino });
    };
    const a = await card('casino-a');
    const b = await card('casino-b', secondJob._id);
    // Simultaneous confirmations cannot both consume today's slot.
    const results = await Promise.all([markPosted(job, String(a._id), String(userId)), markPosted(secondJob, String(b._id), String(new Types.ObjectId()))]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({ status: 409, error: expect.stringContaining('already been posted') });
    const posted = (await PublishDelivery.findOne({ status: 'posted' }))!;
    const otherJob = posted.jobId.equals(job._id) ? secondJob : job;
    expect((await publishingView((await Job.findById(otherJob._id).lean())!))?.ready).toHaveLength(0);
    // Daily limits follow Chicago midnight, including when UTC has already changed dates.
    await PublishDelivery.updateOne({ _id: posted._id }, { $set: { postedAt: new Date('2026-10-21T23:00:00Z') } });
    const otherCard = posted._id.equals(a._id) ? b : a;
    expect(await redditDealBlock(otherCard.toObject(), 'America/Chicago', new Date('2026-10-22T00:30:00Z'))).toContain('already been posted');
    expect(await redditDealBlock(otherCard.toObject(), 'America/Chicago', new Date('2026-10-22T05:01:00Z'))).toBeNull();
    await PublishDelivery.updateOne({ _id: posted._id }, { $set: { postedAt: new Date(Date.now() - 3 * 86_400_000) } });
    const firstCasino = posted.body;
    const repeat = await card(firstCasino);
    expect(await markPosted(job, String(repeat._id), String(userId))).toMatchObject({ ok: false, error: expect.stringContaining('last two') });
    const other = posted._id.equals(a._id) ? b : a;
    expect(await markPosted(otherJob, String(other._id), String(userId))).toEqual({ ok: true });
    await PublishDelivery.updateOne({ _id: other._id }, { $set: { postedAt: new Date(Date.now() - 2 * 86_400_000) } });
    expect(await markPosted(job, String(repeat._id), String(userId))).toMatchObject({ ok: false, error: expect.stringContaining('last two') });
    const c = await card('casino-c');
    expect(await markPosted(job, String(c._id), String(userId))).toEqual({ ok: true });
    await PublishDelivery.updateOne({ _id: c._id }, { $set: { postedAt: new Date(Date.now() - 86_400_000) } });
    expect(await markPosted(job, String(repeat._id), String(userId))).toEqual({ ok: true });
  });

  it('waits for admin submission and links mailbox social drafts to the public record', async () => {
    await BrandVoice.create({ organizationId: org, companyId, persona: 'Helpful.', status: 'approved', updatedByUserId: userId });
    const item = await email('a@example.com', 'New deal', 50, 75);
    const admin = await adminJob();
    await Job.updateOne({ _id: admin._id }, { $set: { status: 'ready' } });
    await queueExistingAdminItem({ userId: String(userId), organizationId: org, employeeId: null, role: 'Administrator' }, String(item._id), adminDeps());
    const card = await PublishDelivery.findOne({ jobId: admin._id, platform: 'admin' });
    await PublishDelivery.updateOne({ _id: card!._id }, { $set: { 'values.slug': 'new-deal' } });
    const social = await newJob();
    await Job.updateOne({ _id: social._id }, { $set: { publishing: { source: adminConfig.source, channels: [{ platform: 'reddit', mode: 'manual' }], socialLinkTemplate: 'https://fg.club/deals/{slug}' } } });
    const current = (await Job.findById(social._id).lean())!;
    expect(await takeBaseline(current, deps())).toBe(0);
    await PublishDelivery.updateOne({ _id: card!._id }, { $set: { status: 'posted' } });
    await runPublishing(await newRun(social._id, false), 'owner', current, deps());
    const draft = await PublishDelivery.findOne({ jobId: social._id, platform: 'reddit' }).lean();
    expect(draft?.link).toBe('https://fg.club/deals/new-deal');
    expect(draft?.body).toContain('https://fg.club/deals/new-deal');
    expect(draft?.body).not.toContain('https://offer');
  });

  describe('a signature concept', () => {
    const values = { company: 'Bright Leaf', website: 'https://brightleaf.example', social: 'https://bsky.app/profile/brightleaf.example', post: '@brightleaf.example How did the launch go?', screenshot: 'https://x.public.blob.vercel-storage.com/a.jpg', prospect_domain: 'brightleaf.example' };

    it('waits on a card, can be edited, and posts as a picture linking to its landing page', async () => {
      const job = await newJob();
      await queueSignaturePost(job, values);
      await queueSignaturePost(job, values);
      expect(sendEmail).not.toHaveBeenCalled();
      const current = (await Job.findById(job._id).lean())!;
      const view = await publishingView(current);
      expect(view?.ready).toHaveLength(1);
      const card = view!.ready[0]!;
      expect(card).toMatchObject({ platform: 'bluesky', status: 'ready', assets: [{ kind: 'image', url: values.screenshot }] });
      expect(card.link).toMatch(/^https:\/\/tailnote\.io\/signature-example\/[a-f0-9]{32}$/);
      const edited = '@brightleaf.example Edited: how did the launch go?';
      expect(await editDelivery(current, card.id, { body: edited })).toMatchObject({ ok: true });
      expect(await editorialContext(org, companyId)).toContain(edited);
      expect(await editorialContext(org, new Types.ObjectId())).toBe('');
      const posted: PostInput[] = [];
      const result = await postDeliveryNow(current, card.id, String(userId), { ...deps(), publish: { bluesky: async (_c: string, input: PostInput) => { posted.push(input); return { url: 'https://bsky.app/p/1' }; } } });
      expect(result).toMatchObject({ ok: true });
      expect(posted[0]).toMatchObject({ text: edited, link: card.link, imageUrl: values.screenshot, imageRequired: true, taggedPost: true });
    });

    it('shows its public page only until the post is skipped, and only its name and picture', async () => {
      const job = await newJob();
      await queueSignaturePost(job, { ...values, prospect_domain: 'other.example' });
      const item = (await PublishItem.findOne({ jobId: job._id, key: 'signature:other.example' }).lean())!;
      expect(await publicSignatureConcept(item.publicToken!)).toEqual({ company: 'Bright Leaf', imageUrl: values.screenshot });
      expect(await publicSignatureConcept('not-a-token')).toBeNull();
      await PublishDelivery.updateOne({ itemId: item._id }, { $set: { status: 'skipped' } });
      expect(await publicSignatureConcept(item.publicToken!)).toBeNull();
    });
  });

  it('applies the configured next-day expiry when retrying an old card without an end date', async () => {
    const item = await email('a@example.com', 'Missing expiry', 20, 25);
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { status: 'ready' } });
    await queueExistingAdminItem({ userId: String(userId), organizationId: org, employeeId: null, role: 'Administrator' }, String(item._id), adminDeps());
    const card = await PublishDelivery.findOne({ jobId: job._id, platform: 'admin' });
    await PublishDelivery.updateOne({ _id: card!._id }, { $set: { 'values.start_date': '2099-12-31' } });
    const dates = [{ key: 'start_date', label: 'Start date', type: 'date', selector: '#start_date', required: true }, { key: 'end_date', label: 'End date', type: 'date', selector: '#end_date', required: true }];
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.admin.fields': [...fields, ...dates], 'publishing.adminDefaultEndDays': 1 } });
    expect(await postDeliveryNow(job.toObject(), String(card!._id), String(userId), adminDeps())).toEqual({ ok: true });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ start_date: '2099-12-31', end_date: '2100-01-01' });
  });

  it('filters social value strictly above 30% without filtering admin intake', async () => {
    await email('a@example.com', 'Low', 100, 120);
    await email('a@example.com', 'Exactly thirty', 100, 130);
    await email('a@example.com', 'Above thirty', 100, 131);
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { 'publishing.minimumSocialValuePct': 30 } });
    expect(await takeBaseline((await Job.findById(job._id).lean())!, adminDeps())).toBe(3);
    await PublishItem.deleteMany({});
    await Job.updateOne({ _id: job._id }, { $set: { publishing: { source: adminConfig.source, channels: [{ platform: 'bluesky', mode: 'manual' }], minimumSocialValuePct: 30 } } });
    expect(await takeBaseline((await Job.findById(job._id).lean())!, deps())).toBe(1);
    expect(await PublishItem.findOne().lean()).toMatchObject({ title: 'Above thirty' });
  });

  it('queues an existing baselined email once for admin review without saving externally', async () => {
    const item = await email('a@example.com', 'Existing offer', 20, 40);
    const job = await adminJob();
    await Job.updateOne({ _id: job._id }, { $set: { status: 'ready' } });
    await takeBaseline((await Job.findById(job._id).lean())!, adminDeps());
    const viewer = { userId: String(userId), organizationId: org, employeeId: null, role: 'Administrator' as const };
    expect(await queueExistingAdminItem(viewer, String(item._id), adminDeps())).toMatchObject({ status: 'ready' });
    expect(await queueExistingAdminItem(viewer, String(item._id), adminDeps())).toMatchObject({ status: 'ready' });
    expect(await PublishDelivery.countDocuments({ jobId: job._id, platform: 'admin' })).toBe(1);
    expect(saved).toEqual([]);
    expect((await PublishDelivery.findOne().lean())?.mode).toBe('manual');
  });

  it('fills the real form on a dry run without saving, and works without a Voice', async () => {
    await email('promo@mail.goldenhearts.com', 'Double your first buy', 20, 40);
    const job = await adminJob();
    const run = await newRun(job._id, true);
    await runPublishing(run, 'owner', job.toObject(), adminDeps());
    const done = await JobRun.findById(run._id).lean();
    expect(done?.status).toBe('needs_review');
    const output = done?.output as { records: { values: Record<string, unknown> }[]; summary: string };
    expect(output.records[0]!.values).toMatchObject({ platform: 'Admin', mode: 'Adds it automatically', screenshot: 'jpeg-base64', post_copy: 'Casino: Golden Hearts\nOffer: $20 → 40 SC (~100% bonus)' });
    expect(output.summary).toContain('filled but not saved');
    expect(saved).toEqual([]);
  });

  it('adds each new deal once, confirms it on the list page, and skips the same deal sent again', async () => {
    await email('promo@mail.goldenhearts.com', 'Old deal', 10, 15);
    const job = await adminJob();
    await takeBaseline(job.toObject(), adminDeps());
    await email('promo@mail.goldenhearts.com', 'Double your first buy', 20, 40);
    await email('news@goldenhearts.com', 'Reminder: double your first buy', 20, 40);
    const run = await newRun(job._id, false);
    await runPublishing(run, 'owner', (await Job.findById(job._id).lean())!, adminDeps());
    expect(saved).toEqual([{ casino: 'Golden Hearts', offer: '$20 → 40 SC (~100% bonus)' }]);
    expect(await PublishDelivery.findOne({ platform: 'admin' }).lean()).toMatchObject({ status: 'posted', postedUrl: 'https://fg.club/admin/deals' });
    expect(await PublishDelivery.findOne({ platform: 'admin' }).lean()).not.toHaveProperty('error');
    expect(await PublishItem.findOne({ title: 'Reminder: double your first buy' }).lean()).toMatchObject({ status: 'skipped', skipReason: 'The same deal as an earlier email.' });
    expect((await JobRun.findById(run._id).lean())?.output).toMatchObject({ summary: expect.stringContaining('1 repeat of earlier deals skipped') });
  });

  it('turns a deal into a ready-to-add card when the admin session expired, and switches the job to manual', async () => {
    const job = await adminJob();
    await takeBaseline(job.toObject(), adminDeps());
    await email('promo@goldenhearts.com', 'Weekend reload', 50, 75);
    signedIn = false;
    await runPublishing(await newRun(job._id, false), 'owner', (await Job.findById(job._id).lean())!, { ...adminDeps(), adminSession: null });
    const card = await PublishDelivery.findOne({ platform: 'admin' }).lean();
    expect(card).toMatchObject({ status: 'ready', values: { casino: 'Golden Hearts' }, error: expect.stringContaining('Reconnect it in Company') });
    const view = await publishingView((await Job.findById(job._id).lean())!);
    expect(view?.channels).toEqual([{ platform: 'admin', mode: 'manual' }]);
    expect(view?.ready[0]?.fields).toEqual([{ label: 'Casino', value: 'Golden Hearts' }, { label: 'Offer', value: '$50 → 75 SC (~50% bonus)' }]);
    expect(view?.admin).toMatchObject({ formUrl: 'https://fg.club/admin/deals/new' });
  });
});
