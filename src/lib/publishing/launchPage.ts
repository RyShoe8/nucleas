import { DomUtils, parseDocument } from 'htmlparser2';
import { fetchPublicText } from './fetchPublic';
import { extractPageFacts } from './pageFacts';
import type { FetchLike } from '@/lib/utils/fetchLike';

export interface LaunchDetails {
  additions: { name: string; qualifier: string; detail: string }[];
  editions: { name: string; url: string; detail: string }[];
  incomplete?: boolean;
}

/** Only the launcher's own list establishes attribution. Native game features do not. */
export function launchDetails(html: string, gameUrl: string) {
  const root = parseDocument(html).children;
  const game = new URL(gameUrl);
  const { findOne, getElementsByTagName: tags, innerText } = DomUtils;
  const text = (node: Parameters<typeof innerText>[0]) => innerText(node).replace(/\s+/g, ' ').trim();
  const section = findOne(el => el.attribs.id === 'playbound-enhancements', root);
  const additions = tags('li', section?.children ?? []).flatMap(li => {
    const heading = tags('h3', li.children)[0];
    if (!heading || !text(heading)) return [];
    const notes = tags('p', li.children).map(text);
    return [{ name: text(heading), detail: notes.pop() ?? '', qualifier: notes.join(' ') }];
  });
  const editions = new Map<string, LaunchDetails['editions'][number]>();
  let hasTab = false;
  for (const anchor of tags('a', root)) {
    const href = anchor.attribs.href;
    if (!href || !URL.canParse(href, game)) continue;
    const url = new URL(href, game);
    if (url.origin !== game.origin || url.username || url.password) continue;
    if (url.pathname === game.pathname && url.searchParams.get('tab') === 'editions') hasTab = true;
    if (!url.pathname.startsWith(game.pathname + '/editions/') || !/\/editions\/[\w-]+\/?$/.test(url.pathname)) continue;
    const name = text(anchor).replace(/\s*↗$/, '');
    if (!name || /^(details|view edition|learn more)$/i.test(name)) continue;
    const link = game.origin + url.pathname.replace(/\/$/, '');
    // Edition cards carry a synopsis beside the title. Comparison rows only have the name.
    const card = anchor.parent?.parent;
    const summary = card && findOne(el => el.name === 'p' && /\bmax-w-prose\b/.test(el.attribs.class ?? ''), card.children);
    if (!editions.has(link) || summary) editions.set(link, { name, url: link, detail: summary ? text(summary) : '' });
  }
  return { additions, editions: [...editions.values()], hasTab };
}

export async function readLaunchPage(gameUrl: string, fetcher?: FetchLike) {
  const read = async (url: string) => {
    const page = await fetchPublicText(url, { accept: 'text/html,application/xhtml+xml', maxBytes: 3_000_000, timeoutMs: 30_000, fetcher });
    const actual = new URL(page.url);
    const expected = new URL(gameUrl);
    if (actual.origin !== expected.origin || actual.pathname !== expected.pathname) throw Error('Game page redirected');
    return page.text;
  };
  const html = await read(gameUrl);
  const image = extractPageFacts(html, gameUrl).image;
  const { additions, editions, hasTab } = launchDetails(html, gameUrl);
  if (!hasTab) return { image, launch: { additions, editions } };
  const tab = await read(gameUrl + '?tab=editions').catch(() => null);
  const all = new Map(editions.map(item => [item.url, item]));
  if (tab) for (const item of launchDetails(tab, gameUrl).editions) {
    if (item.detail || !all.has(item.url)) all.set(item.url, item);
  }
  return { image, launch: { additions, editions: [...all.values()], incomplete: !tab || !all.size } };
}
