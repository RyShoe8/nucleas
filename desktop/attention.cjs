const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ORIGIN, moduleRequest } = require('./policy.cjs');
const { startLiveChanges } = require('./live-changes.cjs');
const file = path.join(__dirname, 'renderer/attention.html'), url = pathToFileURL(file).href;
const INTERVALS = [0, 30, 60, 120, 180, 360, 720, 1440];

/** One small authenticated poll per minute for the desktop, independent of all app windows. */
function startAttention({ profile, catalog, openModule, changed, notify, windows }) {
  // Session cookies rotate regularly. Clearing visible data must not re-announce the
  // same request after reauthentication. Keep bounded, user-isolated IDs only.
  const announced = new Map();
  let current = { items: [], intervalMinutes: 0, error: '', userId: null }, popup, timer, toastTimer, stopped = false, polling = false, refreshPending = false, generation = 0, controller, interactive = false;
  const safe = event => popup && !popup.isDestroyed() && event.sender === popup.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === url;
  const publish = () => { changed(); if (popup && !popup.isDestroyed()) popup.webContents.send('attention:state', current); };
  const close = () => { clearTimeout(toastTimer); if (popup && !popup.isDestroyed()) popup.destroy(); popup = undefined; };
  function show(passive = false, anchor) {
    if (stopped) return;
    clearTimeout(toastTimer);
    const area = anchor ? screen.getDisplayMatching(anchor).workArea : screen.getPrimaryDisplay().workArea;
    const width = Math.min(420, area.width), height = Math.min(passive ? 250 : 520, area.height);
    const x = Math.max(area.x, Math.min(anchor?.x ?? area.x + area.width - width - 8, area.x + area.width - width));
    const desiredY = anchor ? (anchor.y - height - 8 >= area.y ? anchor.y - height - 8 : anchor.y + anchor.height + 8) : area.y + area.height - height - 8;
    const y = Math.max(area.y, Math.min(desiredY, area.y + area.height - height));
    if (popup && !popup.isDestroyed()) { if (!passive) { if (!interactive) popup.setBounds({x,y,width,height}); interactive = true; if (popup.isMinimized()) popup.restore(); popup.show(); popup.focus(); } publish(); return; }
    interactive = !passive;
    popup = new BrowserWindow({ x, y, width, height, show: false, frame: false, resizable: true, minWidth: 320, minHeight: 220, minimizable: true, maximizable: true, closable: true, skipTaskbar: true, alwaysOnTop: false, backgroundColor: '#14242a',
      webPreferences: { preload: path.join(__dirname, 'attention-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const win = popup;
    windows?.set('attention:main', win);
    for (const event of ['minimize', 'restore', 'show']) win.on(event, changed);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => { if (win.isDestroyed()) return; if (!interactive) { win.showInactive(); toastTimer = setTimeout(() => { if (!interactive) close(); }, 9000); } else { win.show(); win.focus(); } });
    win.on('focus', () => { clearTimeout(toastTimer); });
    win.on('blur', () => { if (!interactive) close(); });
    win.on('closed', () => { if (popup === win) popup = undefined; if (windows?.get('attention:main') === win) windows.delete('attention:main'); changed(); });
    void win.loadFile(file);
  }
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
      if (response.status === 401 || response.status === 403) { current = { items: [], intervalMinutes: 0, error: 'Sign in to see your review requests.', userId: null }; close(); publish(); return; }
      if (!response.ok) throw new Error('Notifications could not refresh.');
      const data = await response.json();
      if (version !== generation || stopped) return;
      if (!Array.isArray(data.items) || typeof data.userId !== 'string') throw new Error('Notifications could not refresh.');
      let before = announced.get(data.userId);
      const initial = !before;
      if (!before) { before = new Set(); announced.set(data.userId, before); }
      if (announced.size > 8) announced.delete(announced.keys().next().value);
      const items = data.items.filter(i => typeof i.id === 'string' && typeof i.title === 'string' && typeof i.companyName === 'string' && moduleRequest({ moduleId: i.moduleId, payload: i.payload }, catalog));
      current = { items, soundEnabled: data.soundEnabled !== false, intervalMinutes: INTERVALS.includes(data.intervalMinutes) ? data.intervalMinutes : 0, error: '', userId: data.userId };
      publish();
      const fresh = items.filter(i => !before.has(i.id));
      for (const item of items) before.add(item.id);
      while (before.size > 2000) before.delete(before.values().next().value);
      if (fresh.length) { if (notify) notify(fresh, !initial && current.soundEnabled); else show(true); }
    } catch { if (!stopped && version === generation) { current = { ...current, error: 'Offline · showing the last review requests. Reconnect to refresh.' }; publish(); } }
    finally { clearTimeout(timeout); polling = false; if (!stopped) { clearTimeout(timer); timer = setTimeout(refresh, refreshPending ? 250 : version === generation ? 60_000 : 1500); refreshPending = false; } }
  }
  const handlers = {
    'attention:state': () => current,
    'attention:fix': message => { const error = typeof message === 'string' ? message.slice(0,1800) : current.error; if(error) openModule({moduleId:'assistant',payload:{fixMessage:error.slice(0,1800),fixScreen:JSON.stringify({moduleId:'attention',title:'Needs You',path:'desktop'}),askId:String(Date.now())}}); },
    'attention:close': close,
    'attention:minimize': () => { interactive = true; clearTimeout(toastTimer); popup.minimize(); },
    'attention:maximize': () => { interactive = true; clearTimeout(toastTimer); if (popup.isMaximized()) popup.unmaximize(); else popup.maximize(); },
    'attention:open': id => { const item = current.items.find(i => i.id === id); if (!item) throw Error('This request is no longer waiting.'); openModule({ moduleId: item.moduleId, payload: item.payload }); close(); },
    'attention:snooze': async value => {
      if (!value || ![1, 3, 7].includes(value.days) || !current.items.some(i => i.id === value.itemId)) throw Error('Choose a waiting item and 1, 3 or 7 days.');
      const version = generation;
      const response = await profile.fetch(`${ORIGIN}/api/os/attention`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: value.itemId, days: value.days }), signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (!response.ok || version !== generation) throw Error('Could not snooze this request.');
      generation++; controller?.abort();
      current = { ...current, items: current.items.filter(i => i.id !== value.itemId) }; publish();
    },
    'attention:answer': async value => {
      const item = value && current.items.find(i => i.id === value.itemId);
      if (!item || !item.answer || !value.response || typeof value.response !== 'object') throw Error('This request is no longer waiting.');
      const version = generation;
      const response = await profile.fetch(`${ORIGIN}/api/os/attention/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: value.itemId, response: value.response }), signal: AbortSignal.timeout(20_000), redirect: 'error' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(typeof data.error === 'string' ? data.error.slice(0, 300) : 'Could not send your answer.');
      if (version === generation) { generation++; controller?.abort(); }
      current = { ...current, items: current.items.filter(i => i.id !== value.itemId) }; publish();
      return { message: typeof data.message === 'string' ? data.message.slice(0, 300) : 'Sent.' };
    },
    'attention:sound': async enabled => {
      if (typeof enabled !== 'boolean' || !current.userId) throw Error('Sign in and choose a sound preference.');
      const version = generation;
      const response = await profile.fetch(ORIGIN+'/api/os/attention', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({soundEnabled:enabled}), signal: AbortSignal.timeout(20000), redirect: 'error' });
      if (!response.ok || version !== generation) throw Error('Could not save notification sound.');
      generation++; controller?.abort();
      current = {...current,soundEnabled:enabled}; publish();
    },
    'attention:interval': async minutes => {
      if (!INTERVALS.includes(minutes)) throw Error('Choose an available interval.');
      const version = generation;
      const response = await profile.fetch(`${ORIGIN}/api/os/attention`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intervalMinutes: minutes }), signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (!response.ok || version !== generation) throw Error('Could not save email settings.');
      current = { ...current, intervalMinutes: minutes }; publish();
    },
  };
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, (event, value) => { if (!safe(event)) throw Error('Not allowed'); return handler(value); });
  const cookieChanged = (_event, cookie) => {
    if (cookie.name !== 'session' || !['nucleas.app', '.nucleas.app'].includes(cookie.domain)) return;
    generation++; controller?.abort(); current = { items: [], intervalMinutes: 0, error: '', userId: null }; close(); publish();
    live.restart();
    clearTimeout(timer); timer = setTimeout(refresh, 1500);
  };
  profile.cookies.on('changed', cookieChanged);
  const live = startLiveChanges({ profile, changed: () => { clearTimeout(timer); void refresh(); } });
  void refresh();
  return { show, open: id => handlers['attention:open'](id), changed(change) {
    // The authenticated window has saved its dismissal. Remove it without waiting for the polling interval.
    generation++; controller?.abort();
    if (change.itemId) current = { ...current, items: current.items.filter(item => item.id !== change.itemId) };
    else if (change.dismissed) current = { ...current, items: current.items.filter(item => item.payload?.jobId !== change.jobId) };
    publish(); clearTimeout(timer); void refresh();
  }, snapshot: () => ({ count: current.items.length, error: current.error, userId: current.userId, ids: current.items.map(item => item.id) }), stop() { stopped = true; generation++; live.stop(); controller?.abort(); clearTimeout(timer); close(); profile.cookies.removeListener('changed', cookieChanged); for (const key of Object.keys(handlers)) ipcMain.removeHandler(key); } };
}
module.exports = { startAttention, INTERVALS };
