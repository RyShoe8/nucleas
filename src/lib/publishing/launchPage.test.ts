import { describe, expect, it } from 'vitest';
import { charCount, composePost, finishLaunch, manualPostText } from './compose';
import { launchDetails, readLaunchPage } from './launchPage';

const game = 'https://playbound.club/games/racer';
const html = `<main><p>Native online multiplayer</p>
  <section id="playbound-enhancements"><ul>
  <li><h3>Cloud saves</h3><p>Windows only</p><p>Restore your saves.</p></li>
  <li><h3>Controller profile</h3><p>Use a gamepad.</p></li></ul></section>
  <a href="/games/racer/editions/classic">Classic ↗</a>
  <a href="/games/racer/editions/classic">Details</a>
  <a href="https://example.org/games/racer/editions/other">Other</a>
  <a href="/games/other/editions/unrelated">Unrelated</a>
  <a href="/games/racer?tab=editions">Editions</a></main>`;
const details = launchDetails(html, game);

describe('game launch content', () => {
  it('reads all advertised editions including ones only visible in the edition chooser', async () => {
    const { launch } = await readLaunchPage(game, async url => new Response(url === game ? html :
      '<div><div><a href="/games/racer/editions/hd">HD</a></div><p class="max-w-prose">New tracks.</p></div>'));
    expect(launch.additions.map(a => a.name)).toEqual(['Cloud saves', 'Controller profile']);
    expect(launch.editions).toEqual([
      { name: 'Classic', url: game + '/editions/classic', detail: '' },
      { name: 'HD', url: game + '/editions/hd', detail: 'New tracks.' },
    ]);
    for (const platform of ['facebook', 'reddit', 'bluesky'] as const) {
      const post = finishLaunch(platform, { title: null, body: 'Try the jump. '.repeat(500) }, game, launch);
      expect(post.body).toContain('Cloud saves (Windows only)');
      expect(post.body).toContain(game + '/editions/classic');
      expect(post.body).toContain(game + '/editions/hd');
      expect(manualPostText(platform, post.body, game)).toBe(post.body);
      if (platform === 'bluesky') expect(charCount(post.body)).toBeLessThanOrEqual(300);
      else expect(post.body).toContain('Controller profile');
    }
  });
  it('keeps known links and flags incomplete verification if the edition tab fails', async () => {
    const { launch } = await readLaunchPage(game, async url => url === game ? new Response(html) : new Response('', { status: 500 }));
    expect(launch.incomplete).toBe(true);
    expect(launch.editions).toEqual(details.editions);
  });
  it('uses the edition chooser when the complete URL list will not fit on Bluesky', () => {
    const editions = Array.from({ length: 8 }, (_, i) => ({ name: 'Version ' + i, url: game + '/editions/v' + i, detail: '' }));
    const draft = finishLaunch('bluesky', { title: null, body: 'Try the jump. '.repeat(30) }, game, { ...details, editions });
    expect(draft.body).toContain('Version 7');
    expect(draft.body).toContain(game + '?tab=editions');
    expect(charCount(draft.body)).toBeLessThanOrEqual(300);
  });
  it('adds the edition synopsis when a writer omits the edition', () => {
    const editions = [{ name: 'HD', url: game + '/editions/hd', detail: 'New tracks.' }];
    const draft = finishLaunch('reddit', { title: 'Racer', body: 'Try the jump.' }, game, { ...details, editions });
    expect(draft.body).toContain('HD — New tracks.');
    expect(draft.body).toContain(game + '/editions/hd');
  });
  it('keeps longer Facebook launch stories intact', async () => {
    const body = 'Brake before the hairpin. '.repeat(90).trim();
    const post = await composePost({ platform: 'facebook', companyName: 'PlayBound', noun: 'game', brief: '', example: '', persona: '', link: game, launch: details, facts: { title: 'Racer' } }, async ({system}) => {
      expect(system).toContain('250–400 words');
      return JSON.stringify({ body });
    });
    expect(post?.body).toBe(body);
  });
});
