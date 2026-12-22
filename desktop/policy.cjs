const ORIGIN = 'https://nucleas.app';
function trustedRemote(raw) { try { return new URL(raw).origin === ORIGIN; } catch { return false; } }
function externalUrl(raw) { try { const u = new URL(raw); return ['https:', 'http:', 'mailto:'].includes(u.protocol) && !u.username && !u.password; } catch { return false; } }
/** A Nucleas page that can open in its own app window. Routes and sign-in are not pages: they go to the browser. */
function appPage(raw) {
  if (!trustedRemote(raw)) return false;
  const { pathname } = new URL(raw);
  return pathname !== '/' && pathname !== '/login' && !pathname.startsWith('/api/') && !pathname.startsWith('/desktop/');
}
/** Meetings are a place in Comms, but keep their own window so reading mail never disturbs a call. */
const MEETINGS_KEY = 'comms:{"view":"meetings"}';
function moduleRequest(value, catalog) {
  if (!value || typeof value !== 'object' || !catalog.some(m => m.id === value.moduleId)) return null;
  const payload = value.payload ?? {};
  if (!payload || Array.isArray(payload) || typeof payload !== 'object' || Object.keys(payload).length > 30) return null;
  if (Object.entries(payload).some(([key, v]) => key.length > 80 || typeof v !== 'string' || v.length > 2000)) return null;
  const sorted = Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b)));
  // A job has one window, whichever screen or notification opened it.
  const job = sorted.jobId && !sorted.create && (['job', 'work'].includes(value.moduleId) || (value.moduleId === 'desk' && ['desk', 'work', undefined].includes(sorted.deskTool)));
  if (job) return { moduleId: value.moduleId, payload: sorted, key: `job:${[sorted.jobId, sorted.runId, sorted.opportunityId, sorted.deliveryId].map(id => id ?? '').join(':')}` };
  return { moduleId: value.moduleId, payload: sorted, key: value.moduleId === 'meeting' || (value.moduleId === 'comms' && sorted.view === 'meetings') ? MEETINGS_KEY : `${value.moduleId}:${JSON.stringify(sorted)}` };
}
/** Resolve links from messages and work receipts through the same catalog as the floating bar. */
function desktopLink(raw, catalog) {
  if (!trustedRemote(raw)) return null;
  const url = new URL(raw);
  if (url.pathname === '/' || url.pathname === '/os') return moduleRequest({ moduleId: 'office' }, catalog);
  if (url.pathname !== '/os/desktop') return null;
  try {
    return moduleRequest({ moduleId: url.searchParams.get('module') || 'assistant', payload: JSON.parse(url.searchParams.get('payload') || '{}') }, catalog);
  } catch { return null; }
}
function visibleBounds(bounds, displays) {
  if (!bounds || ![bounds.width, bounds.height].every(Number.isFinite) || bounds.width < 100 || bounds.height < 60) bounds = null;
  else bounds = { ...bounds, x: Number.isFinite(bounds.x) ? bounds.x : undefined, y: Number.isFinite(bounds.y) ? bounds.y : undefined };
  const display = displays.find(d => bounds && bounds.x + bounds.width > d.x && bounds.x < d.x + d.width && bounds.y + bounds.height > d.y && bounds.y < d.y + d.height) || displays[0];
  const width = Math.min(bounds?.width || 440, display.width), height = Math.min(bounds?.height || 600, display.height);
  return { width, height, x: Math.max(display.x, Math.min(bounds?.x ?? display.x + display.width - width - 32, display.x + display.width - width)), y: Math.max(display.y, Math.min(bounds?.y ?? display.y + 48, display.y + display.height - height)) };
}
module.exports = { MEETINGS_KEY, ORIGIN, desktopLink, trustedRemote, externalUrl, appPage, moduleRequest, visibleBounds };
