const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut, shell, dialog, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ORIGIN, trustedRemote, externalUrl, appPage, moduleRequest, visibleBounds } = require('./policy.cjs');
const catalog = require('./renderer/catalog.json');
const { signIn, authFor, authFile, authUrl } = require('./auth.cjs');
const { installDisplayCapture } = require('./capture.cjs');
const { startupUpdate } = require('./startup-update.cjs');
const { supportsTaskbar, supportsNativeTaskbar, createQuestionQueue } = require('./taskbar-state.cjs');
const {repairShortcutIcons}=require('./shortcut-icons.cjs');
const appIcon=path.join(__dirname,'renderer/icon.png');
const shortcutIcon=app.isPackaged?path.join(process.resourcesPath,'assets/nucleas-v2.ico'):path.join(__dirname,'renderer/icon.ico');
const { createTaskbar } = require('./taskbar.cjs');
const { startAttention } = require('./attention.cjs');
const { installWindowLifecycle } = require('./window-lifecycle.cjs');
const taskbarSupported = supportsTaskbar(process.platform, require('node:os').release(), process.arch);
const questions = createQuestionQueue();
const captureWindows = new Set();
let taskbar, attention, taskbarError = false;
let taskbarStatus={mode:'connecting',detail:'Starting the taskbar…'};
const targets = new Map();
const launcherFile = path.join(__dirname, 'renderer/index.html');
const launcherUrl = pathToFileURL(launcherFile).href;
let launcher, tray, quitting = false, compact = false;
let desktopAuth, authRefreshTimer;
let starting = app.isPackaged, startupWindow;
let update = { phase: 'idle', text: 'Checking for updates…' };
const windows = new Map();
let saved = {};
const settingsPath = () => path.join(app.getPath('userData'), 'windows.json');
const bounds = value => visibleBounds(value, screen.getAllDisplays().map(d => d.workArea));
let persistTimer;
function persist() { clearTimeout(persistTimer); persistTimer = setTimeout(flushBounds, 350); }
function flushBounds() { clearTimeout(persistTimer); persistTimer = undefined; try { fs.writeFileSync(settingsPath(), JSON.stringify(saved)); } catch { /* Read-only profiles still run. */ } }
function state() { return { version: app.getVersion(), update, compact, taskbar:{...taskbarStatus,enabled:taskbarOn(),supported:taskbarSupported},apps: catalog.filter(m => !m.hidden), windows: [...windows].map(([key, w]) => ({ key, title: w.getTitle() })) }; }
function broadcast() {
  if (launcher && !launcher.isDestroyed()) launcher.webContents.send('launcher:state', state());
  const main = office();
  if (main && !main.isDestroyed()) main.webContents.send('launcher:state', state());
  taskbar?.broadcast();
}
// The main Nucleas window is the Office app: the whole business at a glance, with Ask, voice and every app.
const OFFICE_KEY = 'office:{}';
const OFFICE_RELOAD_AFTER_MS = 10 * 60 * 1000;
let officeHiddenAt = Date.now();
const testRun = !app.isPackaged && (process.argv.includes('--smoke-test') || process.argv.includes('--resource-test'));
function office() { return windows.get(OFFICE_KEY); }
/** App windows a person opened, not counting the Office, which stays open in the background. */
function openApps() { return [...windows.keys()].filter(key => key !== OFFICE_KEY).length; }
function officeSender(event) { const main = office(); return Boolean(main && event.sender === main.webContents && event.senderFrame === event.sender.mainFrame && trustedRemote(event.senderFrame.url)); }
function status(phase, text) { if (update.phase === phase && update.text === text) return; update = { phase, text }; broadcast(); }
function localSender(event) { return event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === launcherUrl; }
function moduleSender(event) { return localSender(event) || ([...windows.values()].some(w => w.webContents === event.sender) && event.senderFrame === event.sender.mainFrame && trustedRemote(event.senderFrame.url)); }
function askSender(event) {
  const ask = windows.get('assistant:{}');
  return Boolean(ask && event.sender === ask.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === targets.get(ask));
}
function submitTaskbarQuestion(text) {
  // Opening first rejects the request without losing the input if the window limit has been reached.
  openModule({ moduleId: 'assistant' });
  questions.enqueue(text);
  const ask = windows.get('assistant:{}');
  if (ask && !ask.isDestroyed()) ask.webContents.send('ask:available');
}
function trayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Nucleas', click: showLauncher }, { label: 'Ask Nucleas', click: () => openModule({ moduleId: 'assistant' }) },
    { label: 'Needs you & email summaries', click: () => attention?.show() },
    { type: 'separator' },
    { label: taskbarSupported ? 'Show Nucleas in the taskbar (experimental)' : 'Taskbar bar requires Windows', type: 'checkbox', enabled: taskbarSupported, checked: taskbarSupported && taskbarOn(), click: item => {
      saved.taskbarBar = item.checked; persist(); configureTaskbar(); trayMenu();
    } },
    {label:taskbarStatus.detail,enabled:false},
    ...(taskbarError ? [{ label: 'Taskbar unavailable · retry', click: () => { configureTaskbar(); trayMenu(); } }] : []),
    { label: 'Check for updates', click: checkUpdates },
    { label: 'Quit Nucleas', click: () => { quitting = true; app.quit(); } },
  ]));
}
// The taskbar bar hooks into Windows Explorer and polls it from the main process. On some PCs that froze Nucleas
// and Explorer together (taskbar, Start, Alt+Tab), so it is opt-in from the tray. The old setting is ignored on purpose:
// everyone starts with it off, including people who had it on.
const taskbarOn = () => saved.taskbarBar === true;
function configureTaskbar() {
  taskbar?.stop(); taskbar = undefined; taskbarError = false;
  taskbarStatus={mode:taskbarOn()?'connecting':'disabled',detail:taskbarOn()?'Starting the taskbar…':'Taskbar bar is off. Turn it on from the tray icon.'};
  if (starting || quitting || testRun || !taskbarSupported || !taskbarOn()) return;
  taskbar = createTaskbar({
    native:supportsNativeTaskbar(process.platform,require('node:os').release(),process.arch),
    windows, openOffice: showLauncher, openAsk: () => openModule({ moduleId: 'assistant' }), submit: submitTaskbarQuestion,
    attention: () => attention?.snapshot() ?? { count: 0 }, openAttention: () => attention?.show(),
    recording: () => captureWindows.size > 0,
    openTool: tool => { const capture = [...captureWindows].find(w => !w.isDestroyed()); if (tool === 'recording' && capture) { capture.restore(); capture.show(); capture.focus(); return; } return openModule({ moduleId: 'tools', payload: { tool } }); },
    openCreativeTool: (moduleId, payload) => openModule({ moduleId, payload }),
    openVoice: () => openModule({ moduleId: 'voice' }),
    onFailure: reason => { taskbarError = true;taskbarStatus={mode:'error',detail:reason};trayMenu();broadcast(); },
    onStatus: value=>{taskbarStatus=value;trayMenu();broadcast();},
  });
}
function secureWindow(win, local = false) {
  win.setIcon(appIcon);
  if(process.platform==='win32')win.setAppDetails({appId:'app.nucleas.desktop',appIconPath:shortcutIcon,relaunchDisplayName:'Nucleas'});
  win.webContents.setWindowOpenHandler(({ url }) => {
    // App windows have no back button, so a full Nucleas page gets its own window, signed in as the same person.
    if (!local && appPage(url)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1120, height: 780, minWidth: 400, minHeight: 300, autoHideMenuBar: true, backgroundColor: '#14242a' } };
    if (externalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // A page an app window opens (a sign-in, a full page) floats like the app window that opened it.
  win.webContents.on('did-create-window', child => { secureWindow(child); if (!win.isDestroyed() && win.isAlwaysOnTop()) child.setAlwaysOnTop(true, 'floating'); });
  win.webContents.on('will-navigate', (event, url) => {
    if (!local && trustedRemote(url) && new URL(url).pathname === '/login') { event.preventDefault(); void win.loadFile(authFile); return; }
    if (local || !trustedRemote(url)) { event.preventDefault(); if (!local && externalUrl(url)) void shell.openExternal(url); }
  });
  win.webContents.on('will-redirect', (event, url, _inPlace, mainFrame) => {
    if (!mainFrame) return;
    if (!local && trustedRemote(url) && new URL(url).pathname === '/login') { event.preventDefault(); void win.loadFile(authFile); return; }
    // A page redirecting off Nucleas (usually to a sign-in) continues in the browser, never silently nowhere.
    if (!local && !trustedRemote(url)) { event.preventDefault(); if (externalUrl(url)) void shell.openExternal(url); }
  });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
}
let probeStarted = false;
function createLauncher() {
    launcher = new BrowserWindow({ ...bounds(saved.launcher), width: 440, height: compact ? 92 : 600, frame: false, transparent: true, resizable: false, alwaysOnTop: false, skipTaskbar: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
    secureWindow(launcher, true);
    const current = launcher;
    let releaseTimer;
    current.on('hide', () => {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        if (!current.isDestroyed() && !current.isVisible()) current.destroy();
      }, 2500);
    });
    current.on('show', () => { clearTimeout(releaseTimer); broadcast(); });
    current.on('closed', () => {
      clearTimeout(releaseTimer);
      if (launcher === current) launcher = null;
    });
    launcher.on('close', event => { if (!quitting) { event.preventDefault(); launcher.hide(); } });
    launcher.on('moved', () => { saved.launcher = launcher.getBounds(); persist(); });
    launcher.once('ready-to-show', async () => {
      if (!app.isPackaged && !probeStarted && process.argv.includes('--resource-test')) {
        probeStarted = true;
        await require('./resource-probe.cjs')(app, launcher, process.argv.includes('--baseline') ? 'baseline' : 'optimized');
        showLauncher();
        await new Promise(resolve => { if (launcher.webContents.isLoading()) launcher.webContents.once('did-finish-load', resolve); else resolve(); });
        if (!(await launcher.webContents.executeJavaScript('Boolean(document.getElementById("ask"))'))) throw new Error('Launcher did not restore');
        quitting = true; app.quit();
      } else if (!app.isPackaged && process.argv.includes('--smoke-test')) {
        await new Promise(resolve => setTimeout(resolve, 700));
        const count = await launcher.webContents.executeJavaScript('document.querySelectorAll(".app").length');
        if (count !== catalog.filter(entry => !entry.hidden && entry.id !== 'assistant').length) throw new Error('Launcher failed to render catalog');
        const capture = await launcher.webContents.capturePage();
        fs.mkdirSync(path.join(__dirname, 'release'), { recursive: true });
        fs.writeFileSync(path.join(__dirname, 'release/launcher-preview.png'), capture.toPNG());
        openModule({ moduleId: 'work' });
        openModule({ moduleId: 'team' });
        openModule({ moduleId: 'work' });
        if (windows.size !== 2) throw new Error('Native windows failed to deduplicate');
        fs.writeFileSync(path.join(__dirname, 'release/smoke-test.json'), JSON.stringify({ apps: count, nativeWindows: windows.size, duplicateFocused: true }));
        quitting = true; app.quit();
      } else showLauncher();
    });
    void launcher.loadFile(launcherFile);
}
function showLauncher() {
  if (starting) { startupWindow?.show(); startupWindow?.focus(); return; }
  if (testRun) { if (!launcher) { createLauncher(); return; } launcher.show(); launcher.focus(); return; }
  const main = office();
  if (main && !main.isDestroyed()) {
    // The Office stays open in the background, so it would keep the version it first loaded forever.
    // Coming back after a while reloads it, which picks up anything deployed since.
    if (!main.isVisible() && Date.now() - officeHiddenAt > OFFICE_RELOAD_AFTER_MS && !main.webContents.isLoading()) main.webContents.reload();
    if (main.isMinimized()) main.restore(); main.show(); main.focus(); return;
  }
  openModule({ moduleId: 'office' });
}
function toggleMain() {
  // Office shortcuts always open/focus it. Only the explicit window controls dismiss it.
  showLauncher();
}
function openModule(raw) {
  if (starting) { showLauncher(); return; }
  const value = moduleRequest(raw, catalog);
  if (!value) throw new Error('Unknown app or invalid context.');
  const existing = windows.get(value.key);
  if (existing) { if (existing.isMinimized()) existing.restore(); existing.show(); existing.focus(); return; }
  if (windows.size >= 30) throw new Error('Close an app window before opening another.');
  const definition = catalog.find(m => m.id === value.moduleId);
  const target = new URL('/os/desktop', ORIGIN);
  target.searchParams.set('module', value.moduleId);
  target.searchParams.set('payload', JSON.stringify(value.payload));
  const isOffice = value.key === OFFICE_KEY;
  const win = new BrowserWindow({ ...bounds(saved[value.key] || { width: value.moduleId === 'assistant' ? 720 : isOffice ? 1180 : 1120, height: isOffice ? 820 : 780 }), minWidth: 400, minHeight: 300, show: false,
    title: definition.title, backgroundColor: '#14242a', autoHideMenuBar: true, backgroundMaterial: 'mica',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#203b3b', symbolColor: '#b8ccc4', height: 47 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), partition: 'persist:nucleas', sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  windows.set(value.key, win);
  targets.set(win, target.href);
  if (!isOffice) {
    // App windows (Company, Work, Ask…) float above every program until closed or minimized.
    win.setAlwaysOnTop(true, 'floating');
    // A frozen page must never sit on top of every other program; let the person get to the rest of their PC.
    win.on('unresponsive', () => { if (!win.isDestroyed()) win.setAlwaysOnTop(false); });
    win.on('responsive', () => { if (!win.isDestroyed()) win.setAlwaysOnTop(true, 'floating'); });
  }
  secureWindow(win);
  installWindowLifecycle(win);
  win.once('ready-to-show', () => win.show());
  win.on('close', event => {
    saved[value.key] = win.getNormalBounds(); persist();
    // Closing frees the renderer. The tray, taskbar and any app can open Office again.
    if (isOffice) officeHiddenAt = Date.now();
  });
  win.on('closed', () => { captureWindows.delete(win); windows.delete(value.key); targets.delete(win); broadcast(); });
  // A crashed/reloaded renderer has lost its MediaRecorder. Never leave a phantom recording indicator.
  const clearCapture = () => { if (captureWindows.delete(win)) taskbar?.broadcast(); };
  win.webContents.on('render-process-gone', clearCapture);
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) clearCapture(); });
  // Keep the taskbar event-driven: never enumerate every window on the computer.
  for (const event of ['minimize', 'restore', 'show', 'hide']) win.on(event, broadcast);
  if (isOffice) win.on('minimize', () => { officeHiddenAt = Date.now(); });
  win.on('page-title-updated', () => setImmediate(broadcast));

  // Login uses the ordinary shared cookie session; return to this app after login.
  win.webContents.on('did-navigate', (_event, url) => {
    if (trustedRemote(url) && new URL(url).pathname === '/login') { void win.loadFile(authFile); return; }
    if (trustedRemote(url) && ['/', '/os'].includes(new URL(url).pathname)) void win.loadURL(target.href);
  });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) status('error', 'An app could not connect. Check your connection and reopen it.');
  });
  // Renew the shared session before a stale access cookie sends this window to login.
  void (async () => { await desktopAuth?.restore(); if (!win.isDestroyed()) await win.loadURL(target.href); })().catch(() => status('error', 'An app could not connect. Check your connection and reopen it.'));
  broadcast();
}
async function checkUpdates() {
  if (starting) return;
  if (!app.isPackaged) { status('development', 'Development build · updates begin with an installed release'); return; }
  if (update.phase === 'ready') { if (openApps() === 0) installUpdate(); return; }
  if (['checking', 'downloading'].includes(update.phase)) return;
  status('checking', 'Checking for updates…');
  try { await autoUpdater.checkForUpdates(); } catch { status('error', 'Update service unavailable · try again'); }
}
function installUpdate() {
  if (update.phase !== 'ready') return;
  status('installing', 'Installing the latest Nucleas…');
  quitting = true;
  flushBounds();
  try { autoUpdater.quitAndInstall(true, true); }
  catch { quitting = false; status('error', 'Update could not install · try again later'); showLauncher(); }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { showLauncher(); void checkUpdates(); });
  app.whenReady().then(async () => {
    app.setAppUserModelId('app.nucleas.desktop');
    repairShortcutIcons(app,shell,shortcutIcon);
    try { const value = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); saved = value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { saved = {}; }
    const profile = session.fromPartition('persist:nucleas');
    if (!testRun) {
      desktopAuth = authFor(profile);
      authRefreshTimer = setInterval(() => { void desktopAuth.restore(true); }, 3600000);
      authRefreshTimer.unref();
      profile.webRequest.onCompleted({ urls: [`${ORIGIN}/api/auth/logout`] }, details => {
        if (details.statusCode >= 200 && details.statusCode < 300) void desktopAuth.forget().then(() => {
          for (const win of windows.values()) if (!win.isDestroyed()) void win.loadFile(authFile).catch(() => {});
        }).catch(() => status('error', 'Could not finish signing out. Please quit and reopen Nucleas.'));
      });
    }
    installDisplayCapture(profile);
    const allowedThisRun = new Set();
    profile.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => trustedRemote(requestingOrigin) && ['media', 'notifications', 'clipboard-sanitized-write'].includes(permission));
    profile.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
      if (!trustedRemote(webContents.getURL()) || !trustedRemote(details.requestingUrl) || !['media', 'notifications', 'clipboard-sanitized-write'].includes(permission)) return callback(false);
      // Asked once per run: voice and recording need this every time, and a dialog each time makes them unusable.
      if (allowedThisRun.has(permission)) return callback(true);
      const choice = await dialog.showMessageBox(BrowserWindow.fromWebContents(webContents), { type: 'question', buttons: ['Not now', 'Allow'], defaultId: 0, cancelId: 0, message: `Allow Nucleas to use ${permission === 'media' ? 'your microphone or camera' : permission}?` });
      if (choice.response === 1) allowedThisRun.add(permission);
      callback(choice.response === 1);
    });
    if (starting) {
      startupWindow = new BrowserWindow({ width: 420, height: 270, frame: false, resizable: false, closable: false, show: false, backgroundColor: '#111a20', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      secureWindow(startupWindow, true);
      startupWindow.once('ready-to-show', () => startupWindow?.show());
      void startupWindow.loadFile(path.join(__dirname, 'renderer/startup.html'));
    } else if (testRun) createLauncher(); else showLauncher();
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'renderer/tray.png')).resize({ width: 20, height: 20,quality:'best' }));
    tray.setToolTip('Nucleas · Alt+Space');
    trayMenu();
    tray.on('click', showLauncher);
    if (!globalShortcut.register('Alt+Space', () => testRun ? (launcher?.isVisible() ? launcher.hide() : showLauncher()) : toggleMain())) status('notice', 'Alt+Space is in use · open Nucleas from the tray');
    ipcMain.handle('capture:state', (event, active) => { if (!moduleSender(event) || typeof active !== 'boolean') throw new Error('Not allowed'); const win = BrowserWindow.fromWebContents(event.sender); if (!win) return; if (active) captureWindows.add(win); else captureWindows.delete(win); taskbar?.broadcast(); });
    ipcMain.handle('launcher:show', event => { if (!moduleSender(event)) throw new Error('Not allowed'); showLauncher(); });
    ipcMain.handle('module:open', (event, value) => { if (!moduleSender(event)) throw new Error('Not allowed'); return openModule(value); });
    ipcMain.handle('ask:pending', event => { if (!askSender(event)) throw new Error('Not allowed'); return questions.peek(); });
    ipcMain.handle('ask:accept', (event, id) => { if (!askSender(event)) throw new Error('Not allowed'); return questions.accept(id); });
    ipcMain.handle('auth:signin', async (event, method = 'google') => {
      const win = [...windows.values()].find(w => w.webContents === event.sender);
      if (!win || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== authUrl || !['google', 'email'].includes(method)) throw new Error('Not allowed');
      await signIn(profile, message => {
        for (const w of windows.values()) if (!w.isDestroyed() && w.webContents.getURL() === authUrl) w.webContents.send('auth:status', message);
      }, () => quitting || ![...windows.values()].some(w => !w.isDestroyed() && w.webContents.getURL() === authUrl), method);
      for (const [w, target] of targets) if (!w.isDestroyed() && w.webContents.getURL() === authUrl) void w.loadURL(target).catch(() => status('error', 'Signed in, but this window could not connect. Please reopen it.'));
      if (!win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    });
    ipcMain.handle('auth:cancel', event => {
      const win = [...windows.values()].find(w => w.webContents === event.sender);
      if (!win || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== authUrl) throw new Error('Not allowed');
      desktopAuth?.stop();
    });
    for (const [channel, handler] of Object.entries({
      'launcher:state': state, 'launcher:hide': () => launcher.hide(),
      'launcher:compact': value => { compact = Boolean(value); launcher.setSize(440, compact ? 92 : 600); launcher.setBounds(bounds(launcher.getBounds())); broadcast(); },
      'update:check': checkUpdates, 'update:install': installUpdate,
      'taskbar:enable': () => {saved.taskbarBar=true;persist();configureTaskbar();trayMenu();broadcast();},
      // Voice starts from the main window and runs in Ask: open or focus it, then tell it to listen once its page is ready.
      'voice:start': () => {
        openModule({ moduleId: 'assistant' });
        const ask = windows.get('assistant:{}');
        if (!ask) return;
        const tell = () => { if (!ask.isDestroyed()) ask.webContents.send('voice:start'); };
        if (ask.webContents.isLoading()) ask.webContents.once('did-finish-load', () => setTimeout(tell, 2500)); else tell();
      },
    })) ipcMain.handle(channel, (event, value) => {
      // The Office may read the app state, check or install updates, and start voice; only the old launcher may hide or resize itself.
      const officeAllowed = ['launcher:state', 'update:check', 'update:install', 'voice:start','taskbar:enable'].includes(channel) && officeSender(event);
      if (!localSender(event) && !officeAllowed) throw new Error('Not allowed');
      return handler(value);
    });
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', () => status('downloading', 'Downloading the latest Nucleas…'));
    autoUpdater.on('download-progress', progress => status('downloading', `Updating · ${Math.round(progress.percent)}%`));
    autoUpdater.on('update-not-available', () => status('current', 'You’re up to date'));
    autoUpdater.on('error', () => {
      const failedInstall = update.phase === 'installing';
      if (failedInstall) quitting = false;
      status('error', 'Update service unavailable · try again');
      if (failedInstall) showLauncher();
    });
    autoUpdater.on('update-downloaded', () => { status('ready', 'Update ready · installs on restart'); if (!starting && openApps() === 0 && !office()?.isVisible()) installUpdate(); });
    if (starting) {
      status('checking', 'Checking for updates…');
      const result = await startupUpdate(autoUpdater);
      starting = false;
      startupWindow?.destroy(); startupWindow = undefined;
      if (quitting) return;
      if (result === 'ready') installUpdate(); else showLauncher();
    } else void checkUpdates();
    configureTaskbar();
    if (!quitting && !testRun) attention = startAttention({ profile, catalog, openModule, changed: () => taskbar?.broadcast() });
  });
  app.on('before-quit', () => { quitting = true; clearInterval(authRefreshTimer); desktopAuth?.stop(); taskbar?.stop(); attention?.stop(); });
  app.on('will-quit', () => { if (persistTimer) flushBounds(); globalShortcut.unregisterAll(); });
  app.on('window-all-closed', () => {});
}
