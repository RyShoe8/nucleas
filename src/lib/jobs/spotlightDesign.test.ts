import { describe, expect, it } from 'vitest';
import { blueskyHandle, chooseCtaType, chooseLayout, cleanPostReply, fallbackPost, spotlightPostProblem } from './spotlightDesign';

describe('what Nucleas makes for a spotlight', () => {
  it('chooses a CTA block from the destination, keeping a valid one', () => {
    expect(chooseCtaType({ cta_url: 'https://calendly.com/finn/intro' })).toBe('book_a_call');
    expect(chooseCtaType({ cta_url: 'https://tkfy.co/out/adventure-calls/itch-issue-000-a01.html' })).toBe('list');
    expect(chooseCtaType({ cta_type: 'book_a_call', cta_url: 'https://x.com/shop' })).toBe('book_a_call');
    expect(chooseCtaType({ cta_type: 'nonsense', cta_url: 'https://x.com/shop' })).toBe('list');
  });
  it('chooses a layout from the brand', () => {
    expect(chooseLayout({ company: 'Stray Fawn Studio', team_size: 10 })).toBe('portfolio');
    expect(chooseLayout({ company: 'Buttondown', team_size: 1 })).toBe('creator');
    expect(chooseLayout({ company: 'Pirsch Analytics', team_size: 6 })).toBe('modern_professional');
    expect(chooseLayout({ preset: 'creator', company: 'Big Studio' })).toBe('creator');
  });
  it('checks a post the same way the concept check does', () => {
    expect(blueskyHandle('https://bsky.app/profile/tkfy.bsky.social')).toBe('tkfy.bsky.social');
    const ok = 'Congrats on Issue 000, @tkfy.bsky.social! We made you a signature concept, unprompted. What is next?';
    expect(spotlightPostProblem(ok, 'tkfy.bsky.social')).toBeNull();
    expect(spotlightPostProblem('Congrats! See https://tailnote.io', 'tkfy.bsky.social')).toMatch(/link/);
    expect(spotlightPostProblem('Congrats @someone', 'tkfy.bsky.social')).toMatch(/tag/);
    expect(spotlightPostProblem(`@tkfy.bsky.social ${'a'.repeat(300)}`, 'tkfy.bsky.social')).toMatch(/300/);
    expect(spotlightPostProblem('@tkfy.bsky.social hi [company]', 'tkfy.bsky.social')).toMatch(/placeholder/);
  });
  it('always has a valid stand-in post', () => {
    for (const company of ['TKFY', 'A'.repeat(200)]) {
      expect(spotlightPostProblem(fallbackPost({ company }, 'tkfy.bsky.social'), 'tkfy.bsky.social')).toBeNull();
    }
  });
  it('strips wrappers models put around a post', () => {
    expect(cleanPostReply('Post: "Hello @a.b"')).toBe('Hello @a.b');
    expect(cleanPostReply('```\nHello @a.b\n```')).toBe('Hello @a.b');
  });
});
