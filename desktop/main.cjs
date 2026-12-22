const { listWindows, controlWindow } = require('./window-controls.cjs');
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut, shell, dialog, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { MEETINGS_KEY, ORIGIN, trustedRemote, externalUrl, appPage, desktopLink, moduleRequest, visibleBounds } = require('./policy.cjs');
const catalog = require('./renderer/catalog.json');
const { signIn, authFor, authFile, authUrl } = require('./auth.cjs');
const { installDisplayCapture } = require('./capture.cjs');
const { installPermissions } = require('./permissions.cjs');
const { startupUpdate } = require('./startup-update.cjs');
const { createQuestionQueue, restoreWindow } = require('./taskbar-state.cjs');
const {repairShortcutIcons}=require('./shortcut-icons.cjs');
const appIcon=path.join(__dirname,'renderer/icon.png');
const shortcutIcon=app.isPackaged?path.join(process.resourcesPath,'assets/nucleas-v2.ico'):path.join(__dirname,'renderer/icon.ico');
const { createFloatingBar } = require('./floating-bar.cjs');
const { createWakeWord } = require('./wake-word.cjs');
const { watchFullscreen } = require('./screen-state.cjs');
let wakeWord, fullscreenObserver, fullscreen = false;
const { startAttention } = require('./attention.cjs');
const { installWindowLifecycle } = require('./window-lifecycle.cjs');
const taskbarSupported = true;
const questions = createQuestionQueue();
const captureWindows = new Set();
let taskbar, attention, taskbarError = false;
let taskbarStatus={mode:'connecting',detail:'Starting the floating bar…'};
const targets = new Map();
const launcherFile = path.join(__dirname, 'renderer/index.html');
const launcherUrl = pathToFileURL(launcherFile).href;
let launcher, tray, quitting = false, compact = false;
let desktopAuth, authRefreshTimer;
let starting = app.isPackaged, startupWindow;
let update = { phase: 'idle', text: 'Checking for updates…' };
const windows = new Map();
let lastAskKey;
let saved = {};
let devicePermissions;
const settingsPath = () => path.join(app.getPath('userData'), 'windows.json');
const bounds = value => visibleBounds(value, screen.getAllDisplays().map(d => d.workArea));
let persistTimer;
function persist() { clearTimeout(persistTimer); persistTimer = setTimeout(flushBounds, 350); }
function flushBounds() { clearTimeout(persistTimer); persistTimer = undefined; try { fs.writeFileSync(settingsPath(), JSON.stringify(saved)); } catch { /* Read-only profiles still run. */ } }
function state() { return { version: app.getVersion(), update, compact, taskbar:{...taskbarStatus,enabled:saved.floatingBarEnabled!==false,supported:taskbarSupported},apps: catalog.filter(m => !m.hidden), windows: [...windows].filter(([key]) => key !== VOICE_KEY).map(([key, w]) => ({ key, title: w.getTitle() })) }; }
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
function openApps() { return [...windows.keys()].filter(key => key !== OFFICE_KEY && key !== VOICE_KEY).length; }
function officeSender(event) { const main = office(); return Boolean(main && event.sender === main.webContents && event.senderFrame === event.sender.mainFrame && trustedRemote(event.senderFrame.url)); }
function status(phase, text) { if (update.phase === phase && update.text === text) return; update = { phase, text }; broadcast(); }
function localSender(event) { return event.sender === launcher?.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === launcherUrl; }
function moduleSender(event) { return localSender(event) || ([...windows.values()].some(w => w.webContents === event.sender) && event.senderFrame === event.sender.mainFrame && trustedRemote(event.senderFrame.url)); }
function askSender(event, key = 'assistant:{}') {
  const ask = windows.get(key);
  return Boolean(ask && event.sender === ask.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === targets.get(ask));
}
function submitTaskbarQuestion(text) {
  // Opening first rejects the request without losing the input if the window limit has been reached.
  openModule({ moduleId: 'assistant' });
  questions.enqueue(text);
  const ask = windows.get('assistant:{}');
  if (ask && !ask.isDestroyed()) ask.webContents.send('ask:available');
}
function startVoice() {
  wakeWord?.pauseForRequest();
  openModule({ moduleId: 'assistant' });
  const ask = windows.get('assistant:{}');
  if (!ask) return;
  // Main-process pending delivery survives sign-in and React mounting.
  pendingVoice = 'assistant:{}';voiceOwner=ask;
  ask.webContents.send('voice:start');
}
// Right-click listens in the focused module or a visible Ask window;
// otherwise a hidden Ask page does the listening and only appears if a command needs a confirmation.
const VOICE_KEY = 'assistant:{"voice":"background"}';
let voiceOwner, pendingVoice = false, voicePhase = 'idle', voiceStartTimer;
function setVoicePhase(phase) { if (voicePhase !== phase) { voicePhase = phase; taskbar?.broadcast(); } }
function listenInBackground() {
  if (starting) return startVoice();
  if (voiceOwner && !voiceOwner.isDestroyed() && voicePhase!=='idle') return;
  wakeWord?.pauseForRequest();
  const shown = windows.get('assistant:{}');
  const focus = BrowserWindow.getFocusedWindow?.();
  const focused = [...windows].find(([,w])=>w===focus && w.isVisible() && !w.isMinimized())?.[0];
  const key = focused ?? (shown && !shown.isDestroyed() && shown.isVisible() && !shown.isMinimized() ? 'assistant:{}' : VOICE_KEY);
  if (!windows.get(key)) openModule({ moduleId: 'assistant', payload: { voice: 'background' } }, { background: true });
  const win = windows.get(key);
  if (!win) return;
  pendingVoice = key; voiceOwner = win;
  win.webContents.send('voice:start');
  setVoicePhase('starting');
  clearTimeout(voiceStartTimer);
  voiceStartTimer = setTimeout(() => {
    if (voicePhase !== 'starting') return;
    pendingVoice=false; voiceOwner=undefined;
    setVoicePhase('idle');
    taskbar?.message('Voice did not start. Open Ask Nucleas to check that you are signed in.');
  }, 20000);
}
async function setupFormAssistant() {
  const folder = path.join(app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..'), 'browser-extension');
  if (!fs.existsSync(path.join(folder, 'manifest.json'))) {
    dialog.showErrorBox('Nucleas Form Assistant', 'Extension files are missing. Update or reinstall Nucleas.');
    return;
  }
  const { response } = await dialog.showMessageBox({
    title: 'Nucleas Form Assistant',
    message: 'Enable form filling in your browser',
    detail: [
      'Use the Chrome Web Store when available. For Edge or manual installation:',
      '1. Open chrome://extensions or edge://extensions in the profile you use for listings.',
      '2. Enable Developer mode and choose Load unpacked.',
      '3. Paste the folder path copied below and select the folder.',
      'If you already loaded this folder, use Reload instead. Disable any separate ZIP copy first.',
    ].join('\n\n'),
    buttons: ['Open Chrome Web Store', 'Copy folder path', 'Cancel'], cancelId: 2,
  });
  if (response === 0) await shell.openExternal('https://chromewebstore.google.com/detail/ioaicilhhglgjpjffpceconeclcikhif');
  if (response === 1) require('electron').clipboard.writeText(folder);
}

/** The same Needs you list the website shows. */
function showNeedsYou() { return openModule({ moduleId: 'work', payload: { view: 'review' } }); }

function trayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Nucleas', click: showLauncher }, { label: 'Ask Nucleas', click: () => openModule({ moduleId: 'assistant' }) },
    { label: 'Needs you & email summaries', click: showNeedsYou },
    { type: 'separator' },
    { label: 'Show floating bar', type: 'checkbox', enabled: taskbarSupported, checked: taskbarSupported && saved.floatingBarEnabled !== false, click: item => {
      saved.floatingBarEnabled = item.checked; persist(); configureTaskbar(); trayMenu();
    } },
    { label: 'Keep bar above windows', type: 'checkbox', checked: saved.floatingBar?.alwaysOnTop !== false, click: item => { (saved.floatingBar ??= {}).alwaysOnTop = item.checked; persist(); configureTaskbar(); trayMenu(); } },
    { label: 'Quiet notification previews', type: 'checkbox', checked: !!saved.floatingBar?.quietNotifications, click: item => { (saved.floatingBar ??= {}).quietNotifications = item.checked; taskbar?.clearNotice(); persist(); trayMenu(); } },
    {label:taskbarStatus.detail,enabled:false},
    ...(taskbarError ? [{ label: 'Floating bar unavailable · retry', click: () => { configureTaskbar(); trayMenu(); } }] : []),
    { label: 'Quit when I close the Office', type: 'checkbox', checked: saved.quitOnClose === true, click: item => { saved.quitOnClose = item.checked; persist(); trayMenu(); } },
    { label: 'Check for updates', click: checkUpdates },
    { label: 'Set up browser extension…', click: setupFormAssistant },
    { label: 'Forget microphone approval', enabled: saved.devicePermissions?.microphoneApproved === true, click: () => devicePermissions?.forgetMicrophone() },
    { label: 'Quit Nucleas', click: () => { quitting = true; app.quit(); } },
  ]));
}
function configureTaskbar() {
  taskbar?.stop(); taskbar = undefined; taskbarError = false;
  // Without the bar, minimized windows must be findable in the Windows taskbar again.
  for (const w of windows.values()) if (!w.isDestroyed()) w.setSkipTaskbar(false);
  taskbarStatus={mode:saved.floatingBarEnabled===false?'disabled':'connecting',detail:saved.floatingBarEnabled===false?'Floating bar is turned off.':'Starting the floating bar…'};
  if (starting || quitting || testRun || !taskbarSupported || saved.floatingBarEnabled === false) return;
  taskbar = createFloatingBar({
    preferences: saved.floatingBar ??= {}, save: persist,
    openComms: () => {
      const existing = [...windows.keys()].find(key => key.startsWith('comms:') && key !== MEETINGS_KEY);
      if (existing && restoreWindow(windows, existing)) return;
      return openModule({ moduleId: 'comms' });
    },
    openNotification: id => attention?.open(id),
    toggleWake: () => wakeWord?.toggle(), wakeState: () => wakeWord?.snapshot() ?? { enabled: false, armed: false },
    windows, openOffice: showLauncher, openAsk: () => {
      const key = lastAskKey && windows.has(lastAskKey) ? lastAskKey : [...windows.keys()].reverse().find(key => key.startsWith('assistant:') && key !== VOICE_KEY);
      if (key && restoreWindow(windows, key)) return;
      return openModule({ moduleId: 'assistant' });
    }, submit: submitTaskbarQuestion,
    attention: () => attention?.snapshot() ?? { count: 0 }, openAttention: showNeedsYou,
    recording: () => captureWindows.size > 0,
    openTool: tool => { const capture = [...captureWindows].find(w => !w.isDestroyed()); if (tool === 'recording' && capture) { capture.restore(); capture.show(); capture.focus(); return; } return openModule({ moduleId: 'tools', payload: { tool } }); },
    openCreativeTool: (moduleId, payload) => openModule({ moduleId, payload }),
    openVoice: listenInBackground, voice: () => voicePhase,
    onFailure: reason => { taskbarError = true;taskbarStatus={mode:'error',detail:reason};trayMenu();broadcast(); },
    onStatus: value=>{taskbarStatus=value;trayMenu();broadcast();},
  });
  taskbar.suppress(fullscreen);
}
function secureWindow(win, local = false) {
  win.setIcon(appIcon);
  if(process.platform==='win32')win.setAppDetails({appId:'app.nucleas.desktop',appIconPath:shortcutIcon,relaunchDisplayName:'Nucleas'});
  win.webContents.setWindowOpenHandler(({ url }) => {
    const destination = desktopLink(url, catalog);
    if (destination) { openModule(destination); return { action: 'deny' }; }
    if (!local && trustedRemote(url) && new URL(url).pathname === '/api/os/work/resources/file') {
      win.webContents.downloadURL(url);
      return { action: 'deny' };
    }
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
        openModule({ moduleId: 'company' });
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
function openModule(raw, { background = false } = {}) {
  if (starting) { showLauncher(); return; }
  const value = moduleRequest(raw, catalog);
  if (!value) throw new Error('Unknown app or invalid context.');
  const existing = windows.get(value.key);
  const target = new URL('/os/desktop', ORIGIN);
  target.searchParams.set('module', value.moduleId);
  target.searchParams.set('payload', JSON.stringify(value.payload));
  if (existing) {
    // Restore the registered surface if a legacy desktop window navigated away.
    try { const shown = new URL(existing.webContents.getURL()); if (shown.pathname === '/os/desktop' && desktopLink(shown.href, catalog)?.key !== value.key) void existing.loadURL(target.href); } catch { /* still loading */ }
    if (existing.isMinimized()) existing.restore(); existing.show(); existing.focus(); return;
  }
  if (windows.size >= 30) throw new Error('Close an app window before opening another.');
  const definition = catalog.find(m => m.id === value.moduleId);
  const isOffice = value.key === OFFICE_KEY;
  const win = new BrowserWindow({ ...bounds(saved[value.key] || { width: value.moduleId === 'assistant' ? 720 : isOffice ? 1180 : 1120, height: isOffice ? 820 : 780 }), minWidth: 400, minHeight: 300, show: false,
    title: definition.title, backgroundColor: '#14242a', autoHideMenuBar: true, backgroundMaterial: 'mica',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#203b3b', symbolColor: '#b8ccc4', height: 47 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), partition: 'persist:nucleas', sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  windows.set(value.key, win);
  if (value.moduleId === 'assistant' && value.key !== VOICE_KEY) win.on('focus', () => { lastAskKey = value.key; });
  targets.set(win, target.href);
  if (!isOffice) {
    // App windows (Company, Work, Ask…) float above every program until closed or minimized.
    win.setAlwaysOnTop(true, 'floating');
  }
  secureWindow(win);
  win.on('focus', () => taskbar?.raiseBar());
  installWindowLifecycle(win);
  // The background voice page is never shown unless a spoken command needs a confirmation.
  if (!background) win.once('ready-to-show', () => win.show());
  win.on('close', event => {
    saved[value.key] = win.getNormalBounds(); persist();
    // Closing frees the renderer. The tray, taskbar and any app can open Office again.
    if (isOffice) officeHiddenAt = Date.now();
    // Close keeps Nucleas in the tray so jobs and Needs you keep running, unless the person chose Quit on close.
    if (isOffice && saved.quitOnClose === true && !quitting) { quitting = true; setImmediate(() => app.quit()); }
  });
  const voiceWindowId = win.webContents.id;
  win.on('closed', () => { if (voiceOwner===win){voiceOwner=undefined;pendingVoice=false;clearTimeout(voiceStartTimer);setVoicePhase('idle');} wakeWord?.state(voiceWindowId, false); wakeWord?.state(`speech:${voiceWindowId}`, false); captureWindows.delete(win); windows.delete(value.key); targets.delete(win); broadcast(); });
  // A crashed/reloaded renderer has lost its MediaRecorder. Never leave a phantom recording indicator.
  const clearCapture = () => { if (captureWindows.delete(win)) taskbar?.broadcast(); };
  win.webContents.on('render-process-gone', clearCapture);
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) clearCapture(); });
  // Keep the taskbar event-driven: never enumerate every window on the computer.
  for (const event of ['minimize', 'restore', 'show', 'hide']) win.on(event, broadcast);
  // Minimize to the floating bar: while the bar is showing, a minimized window lives there instead of the Windows taskbar.
  win.on('minimize', () => { if (taskbar && !win.isDestroyed()) win.setSkipTaskbar(true); });
  win.on('restore', () => { if (!win.isDestroyed()) win.setSkipTaskbar(false); });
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
    // Windows can leave the owner behind other windows when its native Save dialog closes.
    profile.on('will-download', (_event, item, contents) => {
      if (!contents || contents.isDestroyed()) return;
      const owner = BrowserWindow.fromWebContents(contents);
      if (!owner || owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) return;
      let minimized = false, restored = false;
      const onMinimize = () => { minimized = true; };
      owner.once('minimize', onMinimize);
      const recover = () => {
        restored = true;
        if (minimized || quitting || owner.isDestroyed() || owner.isMinimized()) return;
        const current = BrowserWindow.getFocusedWindow();
        if (!owner.isVisible()) owner.showInactive();
        if (current && current !== owner) return;
        if (!owner.isFocused()) owner.moveTop();
      };
      item.once('updated', recover);
      item.once('done', () => {
        owner.removeListener('minimize', onMinimize);
        if (!owner.isDestroyed() && (!restored || !owner.isVisible())) recover();
      });
    });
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
    devicePermissions = installPermissions({ profile, preferences: saved.devicePermissions ??= {}, save: flushBounds,
      parentFor: contents => BrowserWindow.fromWebContents(contents), changed: trayMenu,
      prompt: (parent, options) => dialog.showMessageBox(...(parent?.isVisible() ? [parent] : []), options),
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
    // The wake word just listens, like right-clicking Ask on the bar: nothing opens unless the command needs it.
    wakeWord = createWakeWord({ changed: () => taskbar?.broadcast(), activate: () => listenInBackground(), message: text => taskbar?.message(text) });
    const revealBar = () => { if (!taskbar?.active) { saved.floatingBarEnabled = true; configureTaskbar(); } taskbar?.show(); };
    if (!globalShortcut.register('Super+N', revealBar)) globalShortcut.register('Control+Alt+N', revealBar);
    require('./gam.cjs').installGam({app,ipcMain,dialog,allowed:event=>moduleSender(event)&&trustedRemote(event.senderFrame.url)&&process.env.NUCLEAS_OPERATOR_DISABLED!=='1'});
    require('./operator.cjs').installOperator({ipcMain,BrowserWindow,Menu,app,
      allowed:event=>moduleSender(event)&&trustedRemote(event.senderFrame.url)&&process.env.NUCLEAS_OPERATOR_DISABLED!=='1'});
    require('./speech.cjs').installSpeech({app,ipcMain,allowed:event=>moduleSender(event)&&trustedRemote(event.senderFrame.url)});
    ipcMain.handle('voice:pending', event => {
      const key = moduleSender(event) && [...windows].find(([,w])=>w.webContents===event.sender)?.[0];
      if (!key) throw Error('Not allowed');
      const value = pendingVoice === key; if (value) pendingVoice = false; return value;
    });
    ipcMain.handle('voice:speech', (event, active) => { if (!moduleSender(event) || typeof active !== 'boolean') throw Error('Not allowed'); wakeWord?.state(`speech:${event.sender.id}`, active); });
    ipcMain.handle('voice:activity', (event, active, phase) => {
      if (!moduleSender(event) || typeof active !== 'boolean') throw Error('Not allowed');
      wakeWord?.state(event.sender.id, active);
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || (voiceOwner && voiceOwner!==win && !voiceOwner.isDestroyed())) return;
      const next = !active ? 'idle' : ['listening', 'processing', 'confirming'].includes(phase) ? phase : 'listening';
      if (next === 'idle' && voicePhase === 'starting') return;
      clearTimeout(voiceStartTimer);
      voiceOwner = active ? win : undefined;
      setVoicePhase(next);
      if(active)voiceStartTimer=setTimeout(()=>{voiceOwner=undefined;setVoicePhase('idle');},120000);
      // A spoken command waiting on a yes/no needs its dialog on screen.
      if (next === 'confirming' && !win.isVisible()) win.show();
    });
    ipcMain.handle('voice:message', (event, text) => {
      if (!moduleSender(event) || typeof text !== 'string') throw Error('Not allowed');
      const win = BrowserWindow.fromWebContents(event.sender);
      // Only the hidden voice page reports here; a visible Ask window shows its own result.
      if (!win || win.isVisible() || !text.trim()) return;
      if (voicePhase === 'starting') { clearTimeout(voiceStartTimer); setVoicePhase('idle'); }
      taskbar?.message(text.trim().slice(0, 500));
    });
    ipcMain.handle('capture:state', (event, active) => { if (!moduleSender(event) || typeof active !== 'boolean') throw new Error('Not allowed'); const win = BrowserWindow.fromWebContents(event.sender); if (!win) return; if (active) captureWindows.add(win); else captureWindows.delete(win); taskbar?.broadcast(); });
    ipcMain.handle('launcher:show', event => { if (!moduleSender(event)) throw new Error('Not allowed'); showLauncher(); });
    ipcMain.handle('attention:changed', (event, change) => {
      const valid = change && ((typeof change.itemId === 'string' && change.itemId.length > 0 && change.itemId.length <= 300) || (typeof change.jobId === 'string' && /^[a-f\d]{24}$/i.test(change.jobId) && typeof change.dismissed === 'boolean'));
      if (!moduleSender(event) || !valid) throw Error('Not allowed');
      attention?.changed(change);
    });
    ipcMain.handle('windows:list', event => { if (!moduleSender(event)) throw Error('Not allowed'); return listWindows(windows); });
    ipcMain.handle('windows:control', (event, id, action) => { if (!moduleSender(event)) throw Error('Not allowed'); return controlWindow(windows, id, action); });
    ipcMain.handle('directory:open', async (event, url) => {
      if (!moduleSender(event) || !trustedRemote(event.senderFrame.url) || typeof url !== 'string' ||
          !externalUrl(url) || new URL(url).protocol !== 'https:' || trustedRemote(url)) throw Error('Invalid directory address.');
      // Manual fallback only. No app cookies, desktop bridge, permissions or popups.
      const destination = new URL(url);
      const parent = BrowserWindow.fromWebContents(event.sender);
      const win = new BrowserWindow({ parent, show:false, width:1040, height:780, autoHideMenuBar:true,
        title:destination.origin, webPreferences:{partition:'listing-' + require('node:crypto').randomUUID(),
          sandbox:true, contextIsolation:true, nodeIntegration:false, webSecurity:true} });
      win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
      win.webContents.session.setPermissionCheckHandler(()=>false);
      win.webContents.session.on('will-download',e=>e.preventDefault());
      win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      win.on('page-title-updated', e=>e.preventDefault());
      const restrict = (e,target) => { if (!externalUrl(target) || new URL(target).origin !== destination.origin) e.preventDefault(); };
      win.webContents.on('will-navigate',restrict);
      win.webContents.on('will-redirect',restrict);
      try { await win.loadURL(destination.href); if (!win.isDestroyed()) win.show(); }
      catch { if (!win.isDestroyed()) win.destroy(); throw Error('The directory could not load in Nucleas.'); }
    });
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
      'taskbar:enable': () => {saved.floatingBarEnabled=true;persist();configureTaskbar();trayMenu();broadcast();},
      // Voice starts from the main window and runs in Ask: open or focus it, then tell it to listen once its page is ready.
      'voice:start': startVoice,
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
    if (!quitting && !testRun) fullscreenObserver = watchFullscreen(app, value => { fullscreen = value; taskbar?.suppress(value); });
    if (!quitting && !testRun) attention = startAttention({ profile, catalog, openModule, changed: () => taskbar?.broadcast(), notify: (items, sound) => { if (sound && !taskbar?.active) shell.beep(); taskbar?.notify(items, sound); } });
  });
  app.on('before-quit', () => { quitting = true; clearInterval(authRefreshTimer); desktopAuth?.stop(); wakeWord?.stop(); fullscreenObserver?.stop(); taskbar?.stop(); attention?.stop(); });
  app.on('will-quit', () => { if (persistTimer) flushBounds(); globalShortcut.unregisterAll(); });
  app.on('window-all-closed', () => {});
}
