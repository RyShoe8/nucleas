import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/publishing/fetchPublic', () => ({ fetchPublic: vi.fn() }));

import { evidenceProblems, judgePrompt, placementSupportingUrls, omittedCandidateSources, quotedPassages, verifyOpportunity, type Judge, type PageReading, type ReadPage, submissionLinks } from './opportunityPages';

const URL1 = 'https://directory.example/submit/';
const PAGE: PageReading = { url: URL1, finalUrl: URL1, title: 'Submit your site', description: 'Add your resource to our free directory.', text: 'Submit your site for free. Our directory lists helpful tools for budget gamers and accepts suggestions through the form below.' };
const GOOD_EVIDENCE = 'The page says "Submit your site for free" and lists tools for budget gamers, which matches the audience.';
const company = { name: 'Frugal Gambler', description: 'Bonus tracking for sweepstakes casino players' };

const reads = (answers: Record<string, Awaited<ReturnType<ReadPage>>>): ReadPage => async (url) => answers[url] ?? { ok: false, status: null, reason: 'The page could not be reached.' };
const pass: Judge = async () => ({ verdict: 'pass', reason: 'A free directory with a submission form.' });

it('recovers same-site policy hints from a no-record reply without trusting unrelated domains', () => {
  expect(omittedCandidateSources('https://www.directory.example/', 'Rejected https://directory.example/submit/ (paid). Another site https://other.example/', ['See https://www.directory.example/pricing.']))
    .toEqual(['https://directory.example/submit/', 'https://www.directory.example/pricing']);
});

it('checks an omitted candidate against live policy evidence before declaring it ineligible', async () => {
  const pricing = 'https://directory.example/pricing';
  const judge: Judge = async input => input.supporting?.some(page => page.text.includes('$20'))
    ? { verdict: 'fail', reason: 'Publishing costs $20; no free tier.' }
    : { verdict: 'unverified', reason: 'No price verified.' };
  const read = reads({ [URL1]: { ok: true, page: PAGE }, [pricing]: { ok: true, page: { ...PAGE, url: pricing, finalUrl: pricing, text: 'Publishing a listing costs $20.' } } });
  const input = { url: URL1, evidence: '', claimedType: 'Directory', company, supportingUrls: [pricing] };
  expect((await verifyOpportunity(input, { read, judge })).hard.some(problem => problem.includes('Independent page check failed'))).toBe(true);
  expect((await verifyOpportunity({ ...input, supportingUrls: [] }, { read, judge })).hard.some(problem => problem.includes('Independent page check failed'))).toBe(false);
});

describe('evidence quotes', () => {
  const mismatch = { url: URL1, evidence: 'The site says "Invented quotation that does not appear on this site".', claimedType: 'Directory', company };
  const read = reads({ [URL1]: { ok: true, page: PAGE } });
  it('uses a reviewer-selected passage from the verified page instead of the invented quote', async () => {
    const out = await verifyOpportunity(mismatch, { read, judge: async input => {
      const index = input.passages!.findIndex(p => p.includes('budget gamers'));
      expect(judgePrompt(input).user).toContain(input.passages![index]);
      return { verdict: 'pass', reason: 'The directory accepts suggestions for tools that serve budget gamers.', passage: index + 1 };
    } });
    expect(out.hard).toEqual([]);
    expect(out.repairedEvidence).not.toContain('Invented');
    expect(evidenceProblems(out.repairedEvidence!, PAGE)).toEqual([]);
  });
  it('never substitutes a random passage or promotes an incomplete review', async () => {
    const out = await verifyOpportunity(mismatch, { read, judge: async () => ({ verdict: 'pass', reason: 'Submission verified by reviewer.', passage: 99 }) });
    expect(out.evidenceUnresolved).toBe(true);
    expect(out.repairedEvidence).toBeUndefined();
    const interrupted = await verifyOpportunity(mismatch, { read, judge: async () => null });
    expect(interrupted.evidenceUnresolved).toBeUndefined();
    expect(interrupted.soft[0]).toContain('did not complete');
  });
  it('finds long quoted passages, straight or curly', () => {
    expect(quotedPassages('He said "short" and "Submit your site for free, it only takes a minute." then “Another long passage copied from the page text”.')).toEqual(['Submit your site for free, it only takes a minute.', 'Another long passage copied from the page text']);
  });

  it('requires a quote, and that a quote really appears on the page (spacing, case and curly quotes ignored)', () => {
    expect(evidenceProblems('It looks relevant and useful for the audience.', PAGE)[0]).toMatch(/quotes nothing/);
    expect(evidenceProblems('The page says "We are the best casino directory in the world today" so it fits.', PAGE)[0]).toMatch(/None of the passages/);
    expect(evidenceProblems(GOOD_EVIDENCE, PAGE)).toEqual([]);
    expect(evidenceProblems('It says "SUBMIT   your site for  free" clearly.'.replace('your site for  free', 'your site for free'), PAGE)).toEqual([]);
  });
});

describe('verifying a recommended opportunity', () => {
  it('prioritizes cited submission and pricing pages within the three-page review limit', async () => {
    const root = 'https://directory.example/';
    const submission = root + 'submit', pricing = root + 'pricing';
    const sources = [root + 'about', root + 'news', root + 'contact', submission, pricing];
    const read: ReadPage = async url => ({ ok: true, page: { ...PAGE, url, finalUrl: url } });
    const judge = vi.fn<Judge>(async () => ({ verdict: 'pass', reason: 'Official listing documentation verified.' }));
    await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company,
      supportingUrls: placementSupportingUrls({ submission_url: submission, listing_cost_source: pricing }, sources),
    }, { read, judge });
    expect(judge.mock.calls[0][0].supporting?.map(page => page.url)).toEqual([submission, pricing, root + 'about']);
    expect(placementSupportingUrls({ submission_url: root + 'guessed' }, sources)).not.toContain(root + 'guessed');
  });
  it('passes a real page with real evidence and a passing judge', async () => {
    expect(await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company }, { read: reads({ [URL1]: { ok: true, page: PAGE } }), judge: pass })).toEqual({ hard: [], soft: [] });
  });

  it('rejects an address that does not exist, even when the write-up is convincing', async () => {
    const out = await verifyOpportunity({ url: 'https://casinoverse.com/submit-a-site/', evidence: GOOD_EVIDENCE, claimedType: 'directory', company }, { read: reads({ 'https://casinoverse.com/submit-a-site/': { ok: false, status: 404, reason: 'The page returned HTTP 404.' } }), judge: pass });
    expect(out.hard[0]).toMatch(/does not exist/);
    expect(out.missing).toBe(true);
    expect(out.soft).toEqual([]);
  });

  it('only asks a person to check pages Nucleas could not open, instead of rejecting them', async () => {
    const out = await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company }, { read: reads({ [URL1]: { ok: false, status: 403, reason: 'The page returned HTTP 403.' } }), judge: pass });
    expect(out.hard).toEqual([]);
    expect(out.missing).not.toBe(true);
    expect(out.soft[0]).toMatch(/could not be opened by Nucleas/);
  });

  it('permanently excludes gone pages but not transient server errors or invalid file types', async () => {
    for (const status of [410, 500, null]) {
      const out = await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company }, {
        read: reads({ [URL1]: { ok: false, status, reason: status === null ? 'The address is a file, not a web page.' : `The page returned HTTP ${status}.` } }),
      });
      expect(Boolean(out.missing)).toBe(status === 410);
    }
  });

  it('rejects a site the judge says is not what was claimed, using the homepage as context', async () => {
    const seen: string[] = [];
    const judge: Judge = async (input) => {
      seen.push(input.home?.title ?? 'no home');
      return { verdict: 'fail', reason: 'The site is a casino resort, not a directory.' };
    };
    const out = await verifyOpportunity(
      { url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company },
      { read: reads({ [URL1]: { ok: true, page: PAGE }, 'https://directory.example/': { ok: true, page: { ...PAGE, finalUrl: 'https://directory.example/', title: 'Wind Creek Casino', description: 'Resort and casino' } } }), judge }
    );
    expect(seen).toEqual(['Wind Creek Casino']);
    expect(out.hard).toEqual([expect.stringContaining('casino resort, not a directory')]);
  });

  it('requires completed eligibility review, and still enforces the quote rule', async () => {
    const read = reads({ [URL1]: { ok: true, page: PAGE } });
    expect((await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: '', company }, { read, judge: async () => null })).hard).toEqual([]);
    expect((await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: '', company }, { read, judge: async () => null })).soft[0]).toContain('Eligibility review did not complete');
    expect((await verifyOpportunity({ url: URL1, evidence: 'Looks great.', claimedType: '', company }, { read })).hard[0]).toMatch(/quotes nothing/);
    expect((await verifyOpportunity({ url: ' ', evidence: '', claimedType: '', company }, { read })).hard[0]).toMatch(/no opportunity page address/);
  });

  it('gives the judge the page and a prompt that treats it as untrusted data', () => {
    const prompt = judgePrompt({ company, page: PAGE, home: null, claimedType: 'directory' });
    expect(prompt.system).toMatch(/untrusted data/);
    expect(prompt.system).toMatch(/not pay-to-play|pay-to-play/);
    expect(prompt.user).toContain(PAGE.text);
    expect(prompt.user).toContain('Frugal Gambler');
  });
  it('keeps uncertain eligibility out of permanent exclusions and reads official supporting policy pages', async () => {
    const policy = 'https://directory.example/policy';
    const opened: string[] = [];
    const read: ReadPage = async url => { opened.push(url); return { ok: true, page: { ...PAGE, finalUrl: url, text: url === policy ? 'Free website submissions in our Games category are accepted.' : PAGE.text } }; };
    let supporting: PageReading[] = [];
    const result = await verifyOpportunity({ url: URL1, evidence: GOOD_EVIDENCE, claimedType: 'directory', company, supportingUrls: [policy, 'https://unrelated.example/claims'] }, { read, judge: async input => { supporting = input.supporting ?? []; return { verdict: 'unverified', reason: 'The listing rules need another check.' }; } });
    expect(result.hard).toEqual([]);
    expect(result.soft[0]).toContain('unverified');
    expect(result.missing).not.toBe(true);
    expect(opened).toContain(policy);
    expect(opened).not.toContain('https://unrelated.example/claims');
    expect(supporting[0].text).toContain('Games category');
  });
});

describe('submissionLinks', () => {
  it('finds the way to add a listing on the same site only', () => {
    const html = '<a href="/about">About</a><a class="b" href="/submit-site#form"><span>Submit your site</span></a><a href="https://other.test/submit">Submit a site</a><a href="/add-listing">Go</a><a href="http://dir.test/add">Add your business</a>';
    expect(submissionLinks(html, 'https://dir.test/')).toEqual(['https://dir.test/submit-site', 'https://dir.test/add-listing']);
  });
});
