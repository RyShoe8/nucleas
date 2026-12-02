import { afterEach, describe, expect, it, vi } from 'vitest';
import { openPlayboundGame, playboundLinks, POOL_GAME_SLUG } from './playbound';

function fakeBrowser() {
  const listeners = new Map<string, () => void>();
  const anchor = { href: '', style: {} as Record<string, string>, click: vi.fn(), remove: vi.fn() };
  const win = {
    open: vi.fn(),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const doc = {
    visibilityState: 'visible',
    createElement: () => anchor,
    body: { appendChild: vi.fn() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  return { win, anchor, listeners };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('PlayBound handoff', () => {
  it('builds the launcher deep link and the PlayBound launch page for poolsim', () => {
    expect(playboundLinks(POOL_GAME_SLUG)).toEqual({
      deepLink: 'playbound://play/poolsim',
      launchPage: 'https://playbound.club/launch?game=poolsim&action=play',
    });
    expect(() => playboundLinks('../x')).toThrow();
  });

  it('opens the launch page in the browser from the desktop app', async () => {
    const { win, anchor } = fakeBrowser();
    await expect(openPlayboundGame('poolsim', { desktop: true })).resolves.toBe('browser');
    expect(win.open).toHaveBeenCalledWith('https://playbound.club/launch?game=poolsim&action=play', '_blank', 'noopener,noreferrer');
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it('reports launched when the launcher takes focus', async () => {
    vi.useFakeTimers();
    const { anchor, listeners } = fakeBrowser();
    const result = openPlayboundGame('poolsim', { desktop: false });
    expect(anchor.href).toBe('playbound://play/poolsim');
    expect(anchor.click).toHaveBeenCalled();
    listeners.get('blur')!();
    vi.advanceTimersByTime(2000);
    await expect(result).resolves.toBe('launched');
  });

  it('reports missing when nothing takes focus', async () => {
    vi.useFakeTimers();
    fakeBrowser();
    const result = openPlayboundGame('poolsim', { desktop: false });
    vi.advanceTimersByTime(2000);
    await expect(result).resolves.toBe('missing');
  });
});
