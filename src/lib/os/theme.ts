/** Workspace appearance. Light is the default; the choice is kept per browser and applies before the first paint. */
export type OsTheme = 'light' | 'dark';
export const THEME_KEY = 'nucleas-theme';

export function currentTheme(): OsTheme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function setTheme(theme: OsTheme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode: applies for this page only */ }
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new CustomEvent('nucleas:theme', { detail: theme }));
}
