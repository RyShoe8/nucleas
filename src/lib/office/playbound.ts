/**
 * Hand a game off to the PlayBound desktop launcher (Ryan's separate app, playbound.club).
 *
 * The launcher registers the playbound:// protocol, and playbound://play/<slug> opens it on
 * that game (offering an install if the game itself is missing). A browser cannot ask whether
 * a protocol is registered, so the usual heuristic applies: fire the link and treat the tab
 * losing focus as the launcher taking over. If it never does, PlayBound is probably not
 * installed, and its own launch page (playbound.club/launch) offers the download and retries.
 *
 * The Nucleas desktop app only lets http(s) links out to the system, so there we open that
 * launch page in the person's browser, which does the same handoff or offers the install.
 */
export const POOL_GAME_SLUG = 'poolsim';
export const PLAYBOUND_HANDOFF_MS = 2000;

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function playboundLinks(slug: string) {
  if (!SLUG.test(slug)) throw new Error(`Invalid PlayBound game: ${slug}`);
  return {
    deepLink: `playbound://play/${slug}`,
    launchPage: `https://playbound.club/launch?game=${slug}&action=play`,
  };
}

export type PlayboundHandoff = 'launched' | 'browser' | 'missing';

/**
 * Call synchronously from a click: browsers drop protocol launches and popups that are not
 * tied to a user gesture. Resolves 'missing' when the launcher never took focus.
 */
export function openPlayboundGame(slug: string, opts: { desktop: boolean; timeoutMs?: number }): Promise<PlayboundHandoff> {
  const { deepLink, launchPage } = playboundLinks(slug);
  if (opts.desktop) {
    window.open(launchPage, '_blank', 'noopener,noreferrer');
    return Promise.resolve('browser');
  }
  return new Promise(resolve => {
    let handedOff = false;
    const onBlur = () => { handedOff = true; };
    const onVisibility = () => { if (document.visibilityState === 'hidden') handedOff = true; };
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    window.setTimeout(() => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      resolve(handedOff ? 'launched' : 'missing');
    }, opts.timeoutMs ?? PLAYBOUND_HANDOFF_MS);
    const a = document.createElement('a');
    a.href = deepLink;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
}
