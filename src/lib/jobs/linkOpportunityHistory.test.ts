import { expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { listLinkOpportunities, linksToSite, verifyLinkOpportunity } from './linkOpportunities';

it('counts any page linking between the submitted and target domains, including their subdomains', () => {
  const check = (url: string, link: string) => linksToSite({ url, links: [link] }, 'https://submit.directory.co.uk/add', 'https://frugalgambler.club/');
  expect(check('https://www.directory.co.uk/other', 'https://www.frugalgambler.club/reviews?ref=listing')).toBe(true);
  expect(check('https://other.co.uk/', 'https://frugalgambler.club/')).toBe(false);
  expect(check('https://directory.co.uk/', 'https://fakefrugalgambler.club/')).toBe(false);
  expect(check('https://directory.co.uk/', 'https://other.org/?url=https://frugalgambler.club/')).toBe(false);
  expect(check('https://directory.co.uk/', 'https://frugalgambler.club.other.org/')).toBe(false);
  expect(linksToSite({ url: 'https://other.github.io/', links: ['https://playbound.club'] }, 'https://one.github.io/', 'https://playbound.club')).toBe(false);
});

const db = vi.hoisted(() => ({ rows: vi.fn(), update:vi.fn(), runs: vi.fn(), get: vi.fn(), search: vi.fn(), fetch: vi.fn(), browse: vi.fn() }));
vi.mock('@/lib/models/LinkOpportunity', () => ({ LinkOpportunity: { updateOne:db.update,find: db.rows, findById: db.get } }));
vi.mock('@/lib/ai/tools/webSearch', () => ({ webSearch: db.search }));
vi.mock('@/lib/ai/tools/webFetch', () => ({ webFetch: db.fetch }));
vi.mock('@/lib/ai/tools/browserClient', () => ({ browserNavigate: db.browse }));
vi.mock('./directoryTracking', () => ({ recordDirectoryOutcome: vi.fn() }));
vi.mock('@/lib/models/Job', () => ({ JobRun: { find: db.runs } }));

it.each([true,false])('only reconciles uncertain sends with a verified link (found=%s)',async found=>{
  const id=new Types.ObjectId(), timestamp=new Date();
  const row={_id:id,updatedAt:timestamp,status:'approved',submission:{state:'uncertain'},opportunityUrl:'https://directory.org/add',targetUrl:'https://company.org/'};
  db.get.mockResolvedValueOnce(row);
  db.search.mockResolvedValueOnce({hits:[{url:'https://directory.org/listing'}]});
  db.fetch.mockResolvedValueOnce({url:'https://directory.org/listing',links:found?[row.targetUrl]:[]});
  db.update.mockResolvedValueOnce({modifiedCount:1});
  expect(await verifyLinkOpportunity(String(id))).toBe(found?'found':'unavailable');
  const [filter,update]=db.update.mock.calls.at(-1)!;
  expect(filter).toMatchObject({_id:id,status:'approved','submission.state':'uncertain',updatedAt:timestamp});
  expect(update.$set.status).toBe(found?'live':undefined);
  expect(update.$set['submission.receipt']).toBeUndefined();
  expect(update.$push.history.verification).toBe(found?'found':'unavailable');
});

it('finds a public listing for a receipt without a URL, follows moves, and preserves live status during outages', async () => {
  const id = String(new Types.ObjectId());
  const row = { opportunityUrl: 'https://directory.org/add', targetUrl: 'https://frugalgambler.club/reviews',
    status: 'submitted', submittedAt: new Date(), history: [], save: vi.fn() };
  db.get.mockResolvedValue(row);
  db.browse.mockRejectedValue(new Error('Offline'));
  for (const url of ['https://directory.org/profile', 'https://users.directory.org/community']) {
    db.search.mockResolvedValue({ hits: [{ url: 'https://unrelated.org' }, { url }] });
    db.fetch.mockImplementation(async (path: string) => ({ url: path, links: path === url ? ['https://frugalgambler.club/'] : [] }));
    expect(await verifyLinkOpportunity(id)).toBe('found');
    expect(row).toMatchObject({ status: 'live', liveLinkUrl: url });
  }
  db.fetch.mockRejectedValue(new Error('Offline'));
  db.search.mockResolvedValue({ hits: [] });
  expect(await verifyLinkOpportunity(id)).toBe('unavailable');
  expect(row.status).toBe('live');
  expect(row.history.at(-1)).toMatchObject({ verification: 'unavailable' });
});

it('uses original run times for recent and older cards even after submission', async () => {
  const job = new Types.ObjectId(), recent = new Types.ObjectId(), old = new Types.ObjectId(), absent = new Types.ObjectId();
  const rows = [recent, old, old, absent].map(runId => ({
    _id: new Types.ObjectId(), runId, status: 'submitted', submittedAt: new Date(), updatedAt: new Date(),
  }));
  db.rows.mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => rows }) }) });
  const earlier = new Date('2026-11-24T17:25:00Z'), later = new Date('2026-12-01T20:35:00Z');
  db.runs.mockReturnValue({ select: () => ({ lean: async () => [{ _id: old, startedAt: earlier }] }) });
  const cards = await listLinkOpportunities(job, undefined, [{ _id: recent, startedAt: later }]);
  expect(db.runs).toHaveBeenCalledExactlyOnceWith({ jobId: job, _id: { $in: [String(old), String(absent)] } });
  expect(cards.map(c => c.runStartedAt)).toEqual([later.toISOString(), earlier.toISOString(), earlier.toISOString(), undefined]);
});
