const { BrowserWindow, ipcMain, screen, Menu } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { minimizedWindows, restoreWindow } = require('./taskbar-state.cjs');
const { displayKey, fit, orientation } = require('./floating-layout.cjs');
const tools = require('./renderer/creative-tools.json');
const spaces = require('./renderer/team-spaces.json');
const file = path.join(__dirname, 'renderer/floating.html'), url = pathToFileURL(file).href;
const panelFile = path.join(__dirname, 'renderer/bar-panel.html'), panelUrl = pathToFileURL(panelFile).href;

function createFloatingBar({ windows, preferences, save, openOffice, openAsk, openComms, openAttention, attention,
  openNotification, openVoice, toggleWake, wakeState, openTool, openCreativeTool, recording, voice = () => 'idle', onStatus, onFailure }) {
  let stopped = false, panel, panelTimer, drag, panelKind, ready = false, suppressed = false, notificationId, notificationUser;
  let arrangement = displayKey(screen.getAllDisplays());
  let stored = preferences.positions?.[arrangement] || {};
  let vertical = Boolean(stored.vertical);
  const webPreferences = { preload: path.join(__dirname, 'floating-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: true, spellcheck: false };
  const win = new BrowserWindow({ ...fit(stored, vertical, minimizedWindows(windows).length, screen.getDisplayNearestPoint({ x: stored.x || 0, y: stored.y || 0 }).workArea), frame: false, transparent: true, resizable: false, skipTaskbar: true, show: false, alwaysOnTop: preferences.alwaysOnTop !== false, title: 'Nucleas quick bar', webPreferences });
  function secure(target) {
    target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    target.webContents.on('will-navigate', event => event.preventDefault());
    target.webContents.on('will-attach-webview', event => event.preventDefault());
  }
  secure(win);
  function raiseBar() {
    if (stopped || suppressed || !ready || preferences.alwaysOnTop === false || win.isDestroyed() || !win.isVisible()) return;
    // Reorder within the Windows topmost group without activating the bar.
    if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'pop-up-menu');
    win.moveTop();
    if (panel && !panel.isDestroyed() && panel.isVisible()) panel.moveTop();
  }
  function suppress(value) {
    if (stopped || win.isDestroyed()) return;
    const wasSuppressed = suppressed;
    suppressed = value;
    if (value) { closePanel(); win.hide(); return; }
    if (ready && wasSuppressed) win.showInactive();
    raiseBar();
  }
  const snapshot = () => ({ vertical, windows: minimizedWindows(windows), attention: attention(), recording: recording(), wake: wakeState(), voice: voice() });
  function layout(position = win.getBounds()) {
    if (stopped || win.isDestroyed()) return;
    const area = screen.getDisplayNearestPoint({ x: position.x, y: position.y }).workArea;
    const next = fit(position, vertical, minimizedWindows(windows).length, area), current = win.getBounds();
    if (['x', 'y', 'width', 'height'].some(key => next[key] !== current[key])) win.setBounds(next);
  }
  function remember() {
    if (stopped || win.isDestroyed()) return;
    const { x, y } = win.getBounds();
    preferences.positions = { ...preferences.positions, [arrangement]: { x, y, vertical } };
    // Keep a bounded set of dock/monitor arrangements.
    const keys = Object.keys(preferences.positions); if (keys.length > 12) delete preferences.positions[keys[0]];
    save();
  }
  function broadcast() { if (!stopped && !win.isDestroyed()) { const current = attention(); if (panelKind === 'notification' && (current.userId !== notificationUser || current.ids && !current.ids.includes(notificationId))) closePanel(); layout(); if (ready) win.webContents.send('bar:state', snapshot()); } }
  function closePanel() { clearTimeout(panelTimer); if (panel && !panel.isDestroyed()) panel.destroy(); panel = undefined; panelKind = undefined; }
  function showPanel(value, kind = 'hint') {
    if (stopped || suppressed || win.isDestroyed() || !win.isVisible()) return;
    if (panelKind === 'notification' && kind === 'hint') return;
    closePanel(); panelKind = kind;
    const anchor = win.getBounds(), area = screen.getDisplayMatching(anchor).workArea;
      const width = Math.min(340, area.width);
      const rows = !value.title && !value.id ? value.text.split(' · ').slice(1) : [];
      const height = Math.min(rows.length ? 68 + rows.reduce((n, row) => n + 26 * Math.ceil(row.length / 38), 0) : 130, area.height);
    const x = Math.max(area.x, Math.min(anchor.x, area.x + area.width - width));
    const y = anchor.y - height - 8 >= area.y ? anchor.y - height - 8 : Math.min(area.y + area.height - height, anchor.y + anchor.height + 8);
      const current = new BrowserWindow({ x, y, width, height, frame: false, transparent: true, resizable: false, skipTaskbar: true, show: false, alwaysOnTop: true, backgroundColor: '#00000000', webPreferences });
    panel = current; secure(current);
    current.once('ready-to-show', () => { if (!current.isDestroyed()) { current.webContents.send('bar:state', value); current.showInactive(); } });
    void current.loadFile(panelFile).catch(closePanel);
    panelTimer = setTimeout(closePanel, kind === 'notification' ? 9000 : 12000);
  }
  const valid = (event, target, targetUrl) => target && !target.isDestroyed() && event.sender === target.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === targetUrl;
  const handlers = {
    'bar:state': () => snapshot(),
    'bar:hint': value => { if (!value) { if (panelKind !== 'notification') closePanel(); return; } if (typeof value.text === 'string') showPanel({ text: value.text.slice(0, 500), title: value.error ? 'Nucleas' : '' }); },
    'bar:drag': phase => {
      if (['start', 'rotate'].includes(phase)) { closePanel(); drag = { cursor: screen.getCursorScreenPoint(), bounds: win.getBounds(), vertical, rotate: phase === 'rotate' }; }
      else if (phase === 'move' && drag) {
        const point = screen.getCursorScreenPoint(), dx = point.x - drag.cursor.x, dy = point.y - drag.cursor.y;
        if (drag.rotate) vertical = orientation(drag.vertical, dx, dy);
        layout({ x: drag.bounds.x + dx, y: drag.bounds.y + dy }); broadcast();
      } else if (phase === 'end') { drag = undefined; remember(); }
    },
    'bar:action': (name, value) => {
      closePanel();
      switch (name) {
        case 'rotate': drag = undefined; vertical = !vertical; layout(); remember(); broadcast(); return;
        case 'office': return openOffice();
        case 'ask': return openAsk();
        case 'comms': return openComms();
        case 'attention': return openAttention(win.getBounds());
        case 'notification': return openNotification(value);
        case 'voice': return openVoice();
        case 'wake': return toggleWake();
        case 'restore': if (!restoreWindow(windows, value)) throw Error('This window has already closed.'); return;
        case 'close': { const target = windows.get(value); if (target && !target.isDestroyed() && target.isMinimized()) target.close(); return; }
        case 'tools': {
          const bounds = win.getContentBounds();
          const cursor = screen.getCursorScreenPoint();
          const point = value && Number.isFinite(value.x) && Number.isFinite(value.y)
            ? value : { x: cursor.x - bounds.x, y: cursor.y - bounds.y };
          // Keep the anchor local even with malformed/stale IPC, scrolling, or a display change.
          const x = Math.round(Math.max(0, Math.min(point.x, bounds.width)));
          const y = Math.round(Math.max(0, Math.min(point.y, bounds.height)));
          Menu.buildFromTemplate([
            ...spaces.map(space => ({ label: space.label, click: () => openCreativeTool(space.module, space.payload) })),
            { type: 'separator' },
            { label: 'Needs you', click: () => openCreativeTool('work', { view: 'review' }) },
            { label: 'Work', click: () => openCreativeTool('work') },
            { label: 'Meetings', click: () => openCreativeTool('comms', { view: 'meetings' }) },
            { label: 'Companies', click: () => openCreativeTool('company') },
            { type: 'separator' },
            { label: 'Screenshot', click: () => openTool('screenshot') },
            { label: 'Google Ad Manager', click: () => openTool('gam') },
            { label: recording() ? 'Recording · open controls' : 'Record screen', click: () => openTool('recording') },
            { label: 'Recent captures', click: () => openTool('recent') }, { type: 'separator' },
            ...tools.map(tool => ({ label: tool.title, click: () => openCreativeTool(tool.moduleId, tool.payload) })),
          ]).popup({ window: win, x, y }); return;
        }
        default: throw Error('Unknown bar action.');
      }
    },
  };
  for (const [channel, fn] of Object.entries(handlers)) ipcMain.handle(channel, (event, ...args) => {
    const panelAllowed = valid(event, panel, panelUrl) && (channel === 'bar:hint' && args[0] === null || channel === 'bar:action' && args[0] === 'notification');
    if (!valid(event, win, url) && !panelAllowed) throw Error('Not allowed');
    return fn(...args);
  });
  function displaysChanged() {
    remember(); arrangement = displayKey(screen.getAllDisplays()); stored = preferences.positions?.[arrangement];
    if (stored) { vertical = Boolean(stored.vertical); layout(stored); } else layout();
    closePanel(); broadcast(); raiseBar();
  }
  for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(name, displaysChanged);
  win.once('ready-to-show', () => { ready = true; if (!suppressed) { win.showInactive(); raiseBar(); } broadcast(); onStatus({ mode: 'floating', detail: 'Floating desktop bar is ready.' }); });
  win.webContents.on('render-process-gone', () => { stop(); onFailure('The floating bar stopped. Reopen it from the tray.'); });
  void win.loadFile(file).catch(error => { stop(); onFailure(error.message); });
  function stop() {
    if (stopped) return; remember(); stopped = true; closePanel();
    for (const name of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(name, displaysChanged);
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
    if (!win.isDestroyed()) win.destroy();
  }
  return { stop, broadcast, raiseBar, suppress, clearNotice: closePanel, show: () => { layout(); win.showInactive(); raiseBar(); }, notify: (items, sound) => {
    if (sound && items.length && !stopped && !suppressed && ready && !win.isDestroyed()) win.webContents.send('bar:chime');
    if (preferences.quietNotifications) return; notificationId = items[0]?.id; notificationUser = attention().userId; if (items.length) showPanel({ id: items[0].id, title: items[0].companyName, text: `${items[0].title}${items.length > 1 ? ` · ${items.length - 1} more requests` : ''}` }, 'notification'); }, message: text => showPanel({ title: 'Voice', text }), get active() { return !stopped; } };
}
module.exports = { createFloatingBar };
