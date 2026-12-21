const { ORIGIN, moduleRequest } = require('./policy.cjs');
const { startLiveChanges } = require('./live-changes.cjs');

/** One small authenticated poll per minute for the badge and notification previews. The list itself is the shared
 *  Needs you screen in the Work window, the same one the website shows. */
function startAttention({ profile, catalog, openModule, changed, notify }) {
  // Session cookies rotate regularly. Clearing visible data must not re-announce the
  // same request after reauthentication. Keep bounded, user-isolated IDs only.
  const announced = new Map();
  let current = { items: [], error: '', userId: null }, timer, stopped = false, polling = false, refreshPending = false, generation = 0, controller;
  async function refresh() {
    if (stopped) return;
    if (polling) { refreshPending = true; return; }
    polling = true;
    const version = generation;
    controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await profile.fetch(`${ORIGIN}/api/os/attention`, { cache: 'no-store', signal: controller.signal, redirect: 'error' });
      if (version !== generation || stopped) return;
      if (response.status === 401 || response.status === 403) { current = { items: [], error: 'Sign in to see your review requests.', userId: null }; changed(); return; }
      if (!response.ok) throw new Error('Notifications could not refresh.');
      const data = await response.json();
      if (version !== generation || stopped) return;
      if (!Array.isArray(data.items) || typeof data.userId !== 'string') throw new Error('Notifications could not refresh.');
      let before = announced.get(data.userId);
      const initial = !before;
      if (!before) { before = new Set(); announced.set(data.userId, before); }
      if (announced.size > 8) announced.delete(announced.keys().next().value);
      const items = data.items.filter(i => typeof i.id === 'string' && typeof i.title === 'string' && typeof i.companyName === 'string' && moduleRequest({ moduleId: i.moduleId, payload: i.payload }, catalog));
      current = { items, soundEnabled: data.soundEnabled !== false, error: '', userId: data.userId };
      changed();
      const fresh = items.filter(i => !before.has(i.id));
      for (const item of items) before.add(item.id);
      while (before.size > 2000) before.delete(before.values().next().value);
      if (fresh.length) notify(fresh, !initial && current.soundEnabled);
    } catch { if (!stopped && version === generation) { current = { ...current, error: 'Offline · showing the last review requests. Reconnect to refresh.' }; changed(); } }
    finally { clearTimeout(timeout); polling = false; if (!stopped) { clearTimeout(timer); timer = setTimeout(refresh, refreshPending ? 250 : version === generation ? 60_000 : 1500); refreshPending = false; } }
  }
  const cookieChanged = (_event, cookie) => {
    if (cookie.name !== 'session' || !['nucleas.app', '.nucleas.app'].includes(cookie.domain)) return;
    generation++; controller?.abort(); current = { items: [], error: '', userId: null }; changed();
    live.restart();
    clearTimeout(timer); timer = setTimeout(refresh, 1500);
  };
  profile.cookies.on('changed', cookieChanged);
  const live = startLiveChanges({ profile, changed: () => { clearTimeout(timer); void refresh(); } });
  void refresh();
  return { open(id) {
    const item = current.items.find(i => i.id === id);
    if (!item) throw Error('This request is no longer waiting.');
    openModule({ moduleId: item.moduleId, payload: item.payload });
  }, changed(change) {
    // The authenticated window has saved its dismissal. Remove it without waiting for the polling interval.
    generation++; controller?.abort();
    if (change.itemId) current = { ...current, items: current.items.filter(item => item.id !== change.itemId) };
    else if (change.dismissed) current = { ...current, items: current.items.filter(item => item.payload?.jobId !== change.jobId) };
    changed(); clearTimeout(timer); void refresh();
  }, snapshot: () => ({ count: current.items.length, error: current.error, userId: current.userId, ids: current.items.map(item => item.id) }), stop() { stopped = true; generation++; live.stop(); controller?.abort(); clearTimeout(timer); profile.cookies.removeListener('changed', cookieChanged); } };
}
module.exports = { startAttention };
