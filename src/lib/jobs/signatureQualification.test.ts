import { describe, it, expect, vi } from 'vitest';
const worker = vi.hoisted(() => ({ navigate: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/ai/tools/browserClient', () => ({ browserNavigate: worker.navigate, browserFetch: worker.fetch }));
import { feedEntries, withoutColorGaps, withoutFalseFutureGaps, withoutFilledGaps, conceptProblem, dateOnPage, looksLikeLogo, officialPublishingHosts, prospectQualification, publishingHostsIn, qualifySignatureProspect, quoteOnPage, settledRole, teamEvidenceProblem, tidyPost } from './signatureQualification';
describe('signature prospect qualification', () => {
  const candidate = {
    website: 'https://smallcompany.com', social: 'https://bsky.app/profile/smallcompany.com', team_size: 10, logo: 'https://smallcompany.com/logo.png',
    team_source: 'https://smallcompany.com/team', team_quote: 'We are a company of ten people.',
    growth_source: 'https://smallcompany.com/news', growth_quote: 'We launched our new product this month.', growth_date: '2026-11-01',
  };
  it('rejects large companies and unsupported social networks', () => {
    expect(prospectQualification.safeParse(candidate).success).toBe(true);
    expect(prospectQualification.safeParse({ ...candidate, team_size: 100 }).success).toBe(false);
    expect(prospectQualification.safeParse({ ...candidate, social: 'https://twitter.com/company' }).success).toBe(false);
    expect(prospectQualification.safeParse({ ...candidate, social: 'https://www.facebook.com/company' }).success).toBe(false);
  });
  it('accepts a one-person company, stated in a founder\'s own short words', () => {
    expect(prospectQualification.safeParse({ ...candidate, team_size: 1, team_quote: 'I run this solo.' }).success).toBe(true);
    expect(prospectQualification.safeParse({ ...candidate, team_size: 0 }).success).toBe(false);
    expect(prospectQualification.safeParse({ ...candidate, team_quote: 'Solo.' }).success).toBe(false);
  });
  it('rejects a post with a link, and allows a tagged handle', async () => {
    for (const post of ['@smallcompany Love this. Try tailnote.io', '@smallcompany See https://example.com', '@smallcompany See www.example.com']) {
      await expect(qualifySignatureProspect({ ...candidate, post }, [], [], true)).rejects.toThrow('Leave every link out');
    }
    const handled = await qualifySignatureProspect({ ...candidate, post: '@smallcompany.com How did the launch go? cc @tailnote.io' }, [], [], true).catch((error: Error) => error);
    expect(String(handled)).not.toContain('Leave every link out');
  });
  it.each([
    ['I run this solo.'], ['A small team of 12 building newsletters.'], ['Our team page lists Ana, Ben and Cy.'],
    ['Trusted by 5,000 customers and 300 newsletters.'], ['We are a 25-person company.'],
  ])('accepts small-company evidence without an exact count: %s', (quote) => {
    expect(teamEvidenceProblem(quote)).toBeNull();
  });
  it.each([['We are a team of 40.', 40], ['Over 1,200 employees worldwide.', 1200], ['A 60-person company.', 60]])('refuses a quote that says too many: %s', (quote, size) => {
    expect(teamEvidenceProblem(quote)).toContain(String(size));
  });
  it('finds a hosted blog by its own address, including one that is only embedded', () => {
    const html = '<iframe src="https://gilarpgs.substack.com/embed"></iframe><a href="https://www.substack.com/">x</a><img src="https://cdn.substack.com/a.png"><a href="https://techcrunch.com/story">news</a>';
    expect([...publishingHostsIn(html)]).toEqual(['gilarpgs.substack.com']);
  });

  it('treats an unreadable homepage as proving nothing', async () => {
    worker.fetch.mockRejectedValueOnce(new Error('blocked'));
    expect(await officialPublishingHosts('https://smallcompany.com/')).toEqual(new Set());
  });

  describe('growth evidence on a hosted blog', () => {
    const blog = 'https://smallco.substack.com/p/launch';
    const values = { ...candidate, first_name: 'Ana', last_name: 'Lee', role: 'Founder', email: 'ana@smallcompany.com', post: '@smallcompany.com How did the launch go?', growth_source: blog, growth_date: new Date().toISOString().slice(0, 10), person_source: 'https://smallcompany.com/team', contact_source: 'https://smallcompany.com/team', cta_url: 'https://smallcompany.com/buy' };
    const sources = [candidate.team_source, blog, 'https://smallcompany.com/buy'];
    const opened = () => worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: `${candidate.team_quote} ${candidate.growth_quote} ${values.growth_date} Ana Lee, Founder ana@smallcompany.com` }));

    it('counts when the homepage points to that exact blog', async () => {
      opened();
      worker.fetch.mockResolvedValueOnce({ body: '<iframe src="https://smallco.substack.com/embed"></iframe>' });
      await expect(qualifySignatureProspect(values, sources, [], false)).resolves.toContain('Opened primary source');
    });

    it('does not count when the homepage points elsewhere, and leaves the news out instead of failing', async () => {
      opened();
      worker.fetch.mockResolvedValueOnce({ body: '<a href="https://other.substack.com/">a friend</a>' });
      const gaps: string[] = [];
      const record: Record<string, unknown> = { ...values };
      await expect(qualifySignatureProspect(record, [...sources], [], false, gaps)).resolves.toContain('Opened primary source');
      expect(record.growth_source).toBeUndefined();
      expect(gaps.join(' ')).toContain('Recent news');
    });

    it('passes a blog showcase without a feed, and notes the gap instead of failing', async () => {
      opened();
      worker.fetch.mockResolvedValueOnce({ body: '<iframe src="https://smallco.substack.com/embed"></iframe>' });
      const gaps: string[] = [];
      const record = { ...values, post: '@smallcompany.com We made a signature that features your latest blog post. How did the launch go?' };
      await expect(qualifySignatureProspect(record, [...sources], [], true, gaps)).resolves.toContain('Opened primary source');
      expect(gaps).toHaveLength(1);
      expect(gaps[0]).toContain('Official blog feed: none verified');
      expect(gaps[0]).toContain('edit that line');
    });

    it('drops a feed that is not a feed, and keeps the record', async () => {
      opened();
      worker.fetch.mockResolvedValueOnce({ body: '<iframe src="https://smallco.substack.com/embed"></iframe>' }).mockResolvedValueOnce({ status: 200, body: '<html>Not found</html>' });
      const gaps: string[] = [];
      const record: Record<string, unknown> = { ...values, feed: 'https://smallcompany.com/feed.xml' };
      await expect(qualifySignatureProspect(record, [...sources], [], true, gaps)).resolves.toContain('Opened primary source');
      expect(record.feed).toBe('');
      expect(gaps[0]).toContain('not an RSS or Atom feed');
    });

    it('never counts news coverage', async () => {
      opened();
      worker.fetch.mockResolvedValueOnce({ body: '<a href="https://techcrunch.com/story">press</a>' });
      const record: Record<string, unknown> = { ...values, growth_source: 'https://techcrunch.com/story' };
      await expect(qualifySignatureProspect(record, [...sources], [], false)).resolves.toContain('Opened primary source');
      expect(record.growth_source).toBeUndefined();
    });
  });

  describe('telling a logo from any other image', () => {
    it.each([
      ['https://buttondown.com/_next/static/media/hero-illustration-desktop-left.1av51urbta5tf.svg', 'Buttondown'],
      ['https://philreichert.org/blob/index-twitter.jpg', 'Phil Reichert'],
      ['https://gilarpgs.com/cdn/shop/files/UNDERGROWTH_copy.png?v=1', 'Gila RPGs'],
      ['not a url', 'Gila RPGs'],
    ])('refuses %s', (url, company) => { expect(looksLikeLogo(url, company)).toBe(false); });
    it.each([
      ['https://gilarpgs.com/cdn/shop/files/GilaLogo_Primary_900px.png?v=1', 'Gila RPGs'],
      ['https://transistor.fm/transistor-mark.svg', 'Transistor'],
      ['https://pandiongames.com/cdn/shop/files/Pandion_Games_e1e55b44.png', 'Pandion Games'],
      ['https://site.com/assets/wordmark.svg', 'Acme'],
    ])('accepts %s', (url, company) => { expect(looksLikeLogo(url, company)).toBe(true); });
  });

  describe('finding a date on a page', () => {
    it.each(['Posted October 24, 2026', 'Oct 24th, 2026', '24 October 2026', 'Oct. 24 2026', 'on 10/24/2026', 'published 2026-10-24T09:00'])('finds it in: %s', (text) => {
      expect(dateOnPage(text, '2026-10-24')).toBe(true);
    });
    it('does not accept a different date, or a bad one', () => {
      expect(dateOnPage('Posted October 25, 2026', '2026-10-24')).toBe(false);
      expect(dateOnPage('October 24, 2025', '2026-10-24')).toBe(false);
      expect(dateOnPage('October 2, 2026', '2026-10-24')).toBe(false);
      expect(dateOnPage('anything', 'soon')).toBe(false);
    });
  });

  it('replaces dashes in a post', () => {
    expect(tidyPost('We made you a concept—not requested — featuring your article.')).toBe('We made you a concept, not requested, featuring your article.');
    expect(tidyPost('A well-made co-op game.')).toBe('A well-made co-op game.');
  });

  it('refuses an image that is not the logo, before opening any pages', async () => {
    await expect(qualifySignatureProspect({ ...candidate, company: 'Small Company', logo: 'https://smallcompany.com/hero-illustration.svg' }, [], [], true)).rejects.toThrow('does not look like');
  });

  describe('finding a quote on a page', () => {
    it('ignores quote marks, dashes, case and spacing', () => {
      expect(quoteOnPage('We’re a team of 11 — “bootstrapped”  and independent.', "we're a team of 11 - \"bootstrapped\" and independent")).toBe(true);
    });
    it('reads a quote copied from a page shown as markdown', () => {
      const page = "Here's our team: Jon Buda, Co-founder, President Justin Jackson, Co-founder, CEO Helen Ryles, Customer Success";
      const quote = "Here's our team: - **Jon Buda**, Co-founder, President - **Justin Jackson**, Co-founder, CEO - [Helen Ryles](https://transistor.fm/helen/), Customer Success";
      expect(quoteOnPage(page, quote)).toBe(true);
    });
    it('still requires the same words in the same order', () => {
      expect(quoteOnPage('We are a team of 11 people.', 'We are a team of 12 people.')).toBe(false);
      expect(quoteOnPage('Launched our new product.', 'Our new product launched.')).toBe(false);
    });
    it('matches whole words only', () => {
      expect(quoteOnPage('a team of 110 people', 'team of 11')).toBe(false);
    });
    it('never matches an empty quote', () => {
      expect(quoteOnPage('anything', '— —')).toBe(false);
    });
  });

  it('leaves out team evidence its page does not show, and says so, instead of failing', async () => {
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: 'markdown', plainText: `${candidate.growth_quote} ${new Date().toISOString().slice(0, 10)}` }));
    const values: Record<string, unknown> = { ...candidate, post: '@smallcompany.com How did the launch go?', growth_date: new Date().toISOString().slice(0, 10), cta_url: 'https://smallcompany.com/buy' };
    const gaps: string[] = [];
    await expect(qualifySignatureProspect(values, [candidate.team_source, candidate.growth_source, 'https://smallcompany.com/buy'], [], false, gaps)).resolves.toContain('Opened primary source');
    expect(values.team_quote).toBeUndefined();
    expect(values.growth_quote).toBe(candidate.growth_quote);
    expect(gaps.join(' ')).toContain('Team size');
  });

  it('makes the signature for the company when no person or email is found, with the homepage as its CTA', async () => {
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: 'We make cozy games.' }));
    const values: Record<string, unknown> = { website: candidate.website, social: candidate.social, logo: candidate.logo, company: 'Kaleidoscube', first_name: 'unknown', email: 'N/A', cta_url: 'unknown' };
    const gaps: string[] = [];
    const compose = vi.fn(async (record: Record<string, unknown>) => { expect(record.homepage_text).toContain('cozy games'); record.post = '@smallcompany.com Love the cozy games!'; });
    await expect(qualifySignatureProspect(values, [], [], false, gaps, compose)).resolves.toContain('Opened primary source');
    expect(values).toMatchObject({ first_name: 'Kaleidoscube', last_name: 'Team', cta_url: candidate.website, cta_label: 'Visit Kaleidoscube' });
    expect(values.email).toBeUndefined();
    expect(values.homepage_text).toBeUndefined();
    expect(gaps.join(' ')).toContain('Named person');
  });

  it('checks quotes against the whole page, not the shortened copy', async () => {
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: 'shortened', plainText: `${candidate.team_quote} ${candidate.growth_quote} ${new Date().toISOString().slice(0, 10)} Ana Lee, Founder ana@smallcompany.com` }));
    const values = { ...candidate, first_name: 'Ana', last_name: 'Lee', role: 'Founder', email: 'ana@smallcompany.com', post: '@smallcompany.com How did the launch go?', growth_date: new Date().toISOString().slice(0, 10), person_source: candidate.team_source, contact_source: candidate.team_source, cta_url: 'https://smallcompany.com/buy' };
    await expect(qualifySignatureProspect(values, [candidate.team_source, candidate.growth_source, 'https://smallcompany.com/buy'], [], false)).resolves.toContain('Opened primary source');
  });

  it('qualifies a prospect research left without a post, and lets Nucleas write it only after the evidence holds', async () => {
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: 'shortened', plainText: `${candidate.team_quote} ${candidate.growth_quote} ${new Date().toISOString().slice(0, 10)} Ana Lee, Founder ana@smallcompany.com` }));
    const values: Record<string, unknown> = { ...candidate, first_name: 'Ana', last_name: 'Lee', email: 'ana@smallcompany.com', growth_date: new Date().toISOString().slice(0, 10), person_source: candidate.team_source, contact_source: candidate.team_source, cta_url: 'https://smallcompany.com/buy' };
    const compose = vi.fn(async (record: Record<string, unknown>) => { record.post = '@smallcompany.com How did the launch go?'; });
    await expect(qualifySignatureProspect(values, [candidate.team_source, candidate.growth_source, 'https://smallcompany.com/buy'], [], false, [], compose)).resolves.toContain('Opened primary source');
    expect(compose).toHaveBeenCalledOnce();
    expect(values.post).toContain('@smallcompany.com');
    // A prospect whose evidence fails is never drafted for.
    compose.mockClear();
    await expect(qualifySignatureProspect({ ...values, post: '', social: 'https://bsky.app/profile/other.com' }, [candidate.team_source, candidate.growth_source, 'https://smallcompany.com/buy'], [], false, [], compose)).rejects.toThrow('homepage must link');
    expect(compose).not.toHaveBeenCalled();
  });

  it('leaves out a current date invented for an undated announcement even when its quote exists', async () => {
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: `${candidate.team_quote} ${candidate.growth_quote} Ana Lee, Founder ana@smallcompany.com` }));
    const values: Record<string, unknown> = { ...candidate, post: '@smallcompany.com Hi', growth_date: new Date().toISOString().slice(0, 10), person_source: candidate.team_source, contact_source: candidate.team_source, cta_url: 'https://smallcompany.com/buy' };
    const gaps: string[] = [];
    await expect(qualifySignatureProspect(values, [candidate.team_source, candidate.growth_source, 'https://smallcompany.com/buy'], [], false, gaps)).resolves.toContain('Opened primary source');
    expect(values.growth_date).toBeUndefined();
    expect(gaps.join(' ')).toContain('Recent news');
  });

  describe('the final checks on a record', () => {
    const page = { links: ['https://bsky.app/profile/co.com/'], whole: 'Justin Duke runs Buttondown. Write to support@co.com' };
    const pages = { home: page, person: page, contact: page };
    const record = { first_name: 'Justin', last_name: 'Duke', role: 'runs Buttondown', email: 'support@co.com', social: 'https://bsky.app/profile/co.com', post: 'Nice launch @co.com, how did it go?', person_source: 'https://co.com/brand', contact_source: 'https://co.com/support' };

    it('passes a record the pages support', () => {
      expect(conceptProblem(record, pages)).toBeNull();
    });
    it('names the role and page when a role is reworded', () => {
      expect(conceptProblem({ ...record, role: 'CEO' }, pages)).toBe('The role "CEO" is not on https://co.com/brand. It appears in the signature, so use the words the page itself uses for this person\'s role.');
    });
    it('matches a name or role however the page punctuates it', () => {
      expect(conceptProblem({ ...record, role: 'Runs, Buttondown' }, pages)).toBeNull();
    });
    it('does not match part of a word', () => {
      expect(conceptProblem({ ...record, last_name: 'Duk' }, pages)).toContain('is not on');
    });
    it.each([
      ['email', { email: 'ceo@co.com' }, 'is not listed on'],
      ['social link', { social: 'https://bsky.app/profile/other.com', post: '@other.com hi' }, 'homepage must link'],
      ['tag', { post: 'Nice launch, how did it go?' }, 'must tag the verified company profile: @co.com'],
      ['length', { post: `@co.com ${'x'.repeat(300)}` }, 'over 300'],
    ])('names the problem with the %s', (_name, change, message) => {
      expect(conceptProblem({ ...record, ...change }, pages)).toContain(message);
    });
  });

  it('treats unknown and N/A as empty, never as a bad address', async () => {
    await expect(qualifySignatureProspect({ ...candidate, website: 'unknown' }, [], [], true)).rejects.toThrow('Research omitted required fields: website.');
  });

  it('refuses a post with a bracketed placeholder', async () => {
    await expect(qualifySignatureProspect({ ...candidate, post: '@smallcompany.com Nice launch. [Unsolicited Concept: Signature]' }, [], [], true)).rejects.toThrow('bracketed');
  });

  it('rejects owned companies and missing evidence before opening any pages', async () => {
    await expect(qualifySignatureProspect(candidate, [], ['smallcompany.com'], true)).rejects.toThrow('Owned properties');
    await expect(qualifySignatureProspect({ ...candidate, social: undefined }, [], [], true)).rejects.toThrow('omitted required fields: social');
  });

  it('adds an evidence page the record names but forgot to cite, instead of failing', async () => {
    const full = { ...candidate, person_source: 'https://smallcompany.com/team', contact_source: 'https://smallcompany.com/contact', cta_url: 'https://smallcompany.com/register', feed: 'https://smallcompany.com/feed.xml' };
    const sources = ['https://smallcompany.com/team/', 'https://smallcompany.com/news', 'https://smallcompany.com/contact', 'https://smallcompany.com/feed.xml'];
    worker.navigate.mockImplementation(async (url: string) => ({ url, links: [candidate.social], text: 'page' }));
    await qualifySignatureProspect({ ...full, post: '@smallcompany.com hi' }, sources, [], true).catch(() => null);
    expect(sources).toEqual(expect.arrayContaining(['https://smallcompany.com/team/', 'https://smallcompany.com/news', 'https://smallcompany.com/contact', 'https://smallcompany.com/register']));
  });
});

describe('what Nucleas settles itself', () => {
  it('drops a note saying colors are missing once they are filled', () => {
    const gaps = ['Officially stated brand hex colors were not found; both color fields are intentionally empty.', 'The feed has no autodiscovery tag.'];
    expect(withoutColorGaps(gaps, true)).toEqual(['The feed has no autodiscovery tag.']);
    expect(withoutColorGaps(gaps, false)).toEqual(gaps);
  });

  it('drops a stale "could not find" entry once the record fills that field', () => {
    const values = { primary_color: '#1f2961', secondary_color: '#7778ec', cta_label: 'register', cta_url: 'https://plausible.io/register', team_size: 11, team_quote: 'Today Plausible is a team of 11.', phone: '' };
    const gaps = ['primary_color; secondary_color; cta_text; cta_url; team_size (exact headcount count - listed as core team of 11); team_quote', 'phone', 'The feed has no autodiscovery tag.'];
    expect(withoutFilledGaps(gaps, values)).toEqual(['phone', 'The feed has no autodiscovery tag.']);
  });

  it('drops a model\'s claim that a past date is in the future', () => {
    const gaps = ['Growth date: The provided growth date is 2026-11-21, which is in the future relative to the current date.', 'Logo URL: sourced from search.', 'Launch on 2027-03-01 is in the future.'];
    expect(withoutFalseFutureGaps(gaps, '2026-12-11')).toEqual(['Logo URL: sourced from search.', 'Launch on 2027-03-01 is in the future.']);
  });

  it('counts the articles in a feed, and knows a page is not one', () => {
    expect(feedEntries('<rss><channel><item></item><item></item></channel></rss>')).toBe(2);
    expect(feedEntries('<feed xmlns="x"><entry></entry></feed>')).toBe(1);
    expect(feedEntries('<rss><channel></channel></rss>')).toBe(0);
    expect(feedEntries('<html><body>Our blog</body></html>')).toBeNull();
  });
  it('settles a role in the page\'s own words, or leaves it blank', () => {
    const brand = 'Brand assets. Buttondown is run by Justin Duke, alongside a small remote team. Download the logo.';
    expect(settledRole(brand, 'Justin', 'Duke', 'runs Buttondown')).toBe('');
    expect(settledRole('Meet Jane Roe, co-founder and CEO of Acme. Bob is our designer.', 'Jane', 'Roe', 'Chief')).toBe('Co-founder and CEO');
    expect(settledRole('Founder Jane Roe started Acme in 2020.', 'Jane', 'Roe', '')).toBe('Founder');
    expect(settledRole('Jane Roe, Head of Design', 'Jane', 'Roe', 'head of design')).toBe('head of design');
    expect(settledRole('Jane Roe writes here. Sam is the owner.', 'Jane', 'Roe', 'Boss')).toBe('');
    const pages = { home: { links: ['https://bsky.app/profile/co.com'], whole: '' }, person: { whole: brand }, contact: { whole: 'hi@co.com' } };
    const record = { first_name: 'Justin', last_name: 'Duke', role: '', email: 'hi@co.com', social: 'https://bsky.app/profile/co.com', post: 'Hello @co.com', person_source: 'https://co.com/brand' };
    expect(conceptProblem(record, pages)).toBeNull();
  });
});

describe('finding a logo on the homepage', () => {
  it('prefers a logo image over large icons, and skips favicons', async () => {
    const { logoCandidates } = await import('./signatureQualification');
    const html = '<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/touch.png"><img src="/img/hero-banner.jpg"><img class="site-logo" src="/img/kc.svg">';
    expect(logoCandidates(html, 'https://kaleidoscube.com/', 'kaleidoscube GmbH')).toEqual(['https://kaleidoscube.com/img/kc.svg', 'https://kaleidoscube.com/touch.png']);
  });
});
