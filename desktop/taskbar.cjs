const { BrowserWindow, ipcMain, Menu, nativeTheme, screen } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { minimizedWindows, restoreWindow, MAX_QUESTION_LENGTH } = require('./taskbar-state.cjs');
const creativeTools = require('./renderer/creative-tools.json');
const file = path.join(__dirname, 'renderer/taskbar.html');
const url = pathToFileURL(file).href;
const menuFile = path.join(__dirname, 'renderer/tools-menu.html');
const menuUrl = pathToFileURL(menuFile).href;
const MENU_WIDTH = 240;

/** Owns only the local taskbar surface. No provider credentials, web content or general-purpose IPC. */
function createTaskbar({ windows, openOffice, openAsk, submit, onFailure, onStatus=()=>{}, native=true, attention = () => ({ count: 0 }), openAttention = () => {}, openVoice = () => {}, openTool = () => {}, openCreativeTool = () => {}, recording = () => false }) {
  let controller, draft = '', attached = false, vertical = false, stopping = false, compatibility=!native, attachTimer;
  let toolsMenu, toolsEntries = [], toolsClosedAt = 0;
  const snapshot = () => ({ windows: minimizedWindows(windows), draft, vertical, attention: attention(), recording: recording(), dark: nativeTheme.shouldUseDarkColorsForSystemIntegratedUI });
  const senderAllowed = event => {
    const win = controller?.window;
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === url);
  };
  const menuSenderAllowed = event => Boolean(toolsMenu && !toolsMenu.isDestroyed() && event.sender === toolsMenu.webContents && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === menuUrl);
  const closeToolsMenu = () => {
    const win = toolsMenu; toolsMenu = undefined;
    if (win && !win.isDestroyed()) win.destroy();
  };
  // The Tools list is our own small window instead of a native popup menu. Native menus owned by the
  // taskbar surface were dismissed whenever Explorer or the layout probe touched that surface, so the
  // list vanished while the pointer moved up it. This one stays open until a choice, Esc or a click elsewhere.
  const openToolsMenu = () => {
    if (toolsMenu) { closeToolsMenu(); return; }
    // Clicking Tools while the list is open first blurs (closes) it; don't reopen on that same click.
    if (Date.now() - toolsClosedAt < 300) return;
    toolsEntries = [
      { label: 'Screenshot', click: () => openTool('screenshot') },
      { label: recording() ? '● Recording — open controls' : 'Record screen', click: () => openTool('recording') },
      { label: 'Recent captures', click: () => openTool('recent') },
      { type: 'separator' },
      ...creativeTools.map(tool => ({ label: tool.title, click: () => openCreativeTool(tool.moduleId, tool.payload) })),
    ];
    const height = 12 + toolsEntries.reduce((sum, entry) => sum + (entry.type === 'separator' ? 9 : 34), 0);
    const cursor = screen.getCursorScreenPoint(), area = screen.getDisplayNearestPoint(cursor).workArea;
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
    const x = clamp(cursor.x - Math.round(MENU_WIDTH / 2), area.x + 4, area.x + area.width - MENU_WIDTH - 4);
    // Bottom taskbar: open upward from it. Top taskbar: open downward. Side or floating bar: open above the pointer.
    const y = cursor.y >= area.y + area.height ? area.y + area.height - height - 4
      : cursor.y < area.y ? area.y + 4
      : clamp(cursor.y - height - 8, area.y + 4, area.y + area.height - height - 4);
    const win = new BrowserWindow({
      x, y, width: MENU_WIDTH, height, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Nucleas tools', backgroundColor: nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? '#14231f' : '#f2faf5',
      webPreferences: { preload: path.join(__dirname, 'tools-menu-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    toolsMenu = win;
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('blur', () => { if (toolsMenu === win) { toolsClosedAt = Date.now(); closeToolsMenu(); } });
    win.once('ready-to-show', () => { if (toolsMenu === win) { win.show(); win.focus(); } });
    void win.loadFile(menuFile).catch(() => { if (toolsMenu === win) closeToolsMenu(); });
  };
  const menuChannels = {
    'tools-menu:items': () => ({ dark: nativeTheme.shouldUseDarkColorsForSystemIntegratedUI, items: toolsEntries.map((entry, index) => entry.type === 'separator' ? { separator: true } : { label: entry.label, index }) }),
    'tools-menu:choose': index => {
      const entry = Number.isInteger(index) ? toolsEntries[index] : undefined;
      if (!entry?.click) throw new Error('Unknown tool');
      closeToolsMenu(); entry.click();
    },
    'tools-menu:close': closeToolsMenu,
  };
  const broadcast = () => {
    const win = controller?.window;
    if (win && !win.isDestroyed()) win.webContents.send('taskbar:state', snapshot());
  };
  const channels = {
    'taskbar:state': snapshot,
    'taskbar:office': openOffice,
    'taskbar:open-ask': openAsk,
    'taskbar:attention': openAttention,
    'taskbar:voice': openVoice,
    'taskbar:tools': openToolsMenu,
    'taskbar:ask': text => { submit(text); draft = ''; },
    'taskbar:draft': value => { if (typeof value === 'string' && value.length <= MAX_QUESTION_LENGTH) draft = value; },
    'taskbar:restore': key => { if (!restoreWindow(windows, key)) throw new Error('This window has closed. Open it from Office.'); },
    'taskbar:overflow': () => {
      const entries = minimizedWindows(windows);
      if (entries.length) Menu.buildFromTemplate(entries.map(entry => ({ label: entry.title, click: () => restoreWindow(windows, entry.key) }))).popup({ window: controller.window });
    },
  };
  for (const [channel, action] of Object.entries(channels)) ipcMain.handle(channel, (event, value) => {
    if (!senderAllowed(event)) throw new Error('Not allowed');
    return action(value);
  });
  for (const [channel, action] of Object.entries(menuChannels)) ipcMain.handle(channel, (event, value) => {
    if (!menuSenderAllowed(event)) throw new Error('Not allowed');
    return action(value);
  });
  nativeTheme.on('updated', broadcast);
  function stop() {
    if (stopping) return;
    stopping = true;
    clearTimeout(attachTimer);
    nativeTheme.removeListener('updated', broadcast);
    closeToolsMenu();
    for (const channel of [...Object.keys(channels), ...Object.keys(menuChannels)]) ipcMain.removeHandler(channel);
    const win = controller?.window;
    try { controller?.stop(); }
    catch { if (win && !win.isDestroyed()) win.destroy(); }
    finally { controller = undefined; }
  }
  function fail(error) {
    if (stopping) return;
    clearTimeout(attachTimer);
    const reason=String(error?.errorMessage??error?.message??'Windows could not attach the taskbar toolbar.').slice(0,250);
    if(!compatibility){compatibility=true;controller?.stop();onStatus({mode:'connecting',detail:'Trying compatible taskbar mode…'});start();return;}
    stop(); onFailure(reason);
  }
  function start(){try {
    const { ElectronTaskbarWindowController, createTaskbarWindowOptions } = require('deskband11lib/electron');
    const { STRETCH, TaskbarContentPlacement, isVerticalTaskbarEdge } = require('deskband11lib');
    const Controller=compatibility?require('./taskbar-compat.cjs').CompatibleTaskbarController:ElectronTaskbarWindowController;
    controller = new Controller(() => {
      attached = false;
      const win = new BrowserWindow(createTaskbarWindowOptions({
        // An opaque surface keeps Windows hit-testing the entire control, including its padding.
        width: 600, height: 48, transparent: false, focusable: true, backgroundColor: '#14231f', title: 'Nucleas taskbar',
        webPreferences: { preload: path.join(__dirname, 'taskbar-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: true },
      }));
      win.setIgnoreMouseEvents(false);
      win.webContents.on('preload-error', (_event, _path, error) => fail(error));
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', event => event.preventDefault());
      win.webContents.on('will-attach-webview', event => event.preventDefault());
      win.webContents.on('render-process-gone', fail);
      win.webContents.on('did-finish-load', broadcast);
      void win.loadFile(file).catch(fail);
      return win;
    }, {
      preferredWidth: STRETCH, preferredHeight: 48, placement: TaskbarContentPlacement.BeforeNotificationArea,
      trackTaskbarButtons: true, trackNotificationArea: true,
      animateLayoutChanges: false, highRefreshRateMode: false,
      layoutRefreshInterval: 500, eventPollInterval: 250,
    });
    controller.on('attached', event => { controller.window?.setIgnoreMouseEvents(false); clearTimeout(attachTimer);attached = true;onStatus({mode:event?.mode??'taskbar',detail:event?.mode==='edge'?'Quick bar beside the taskbar — no safe space inside it.':'Nucleas is in your taskbar.'});broadcast(); });
    controller.on('taskbarEdgeChanged', event => { vertical = event.taskbarEdge==='vertical'||(typeof event.taskbarEdge!=='string'&&isVerticalTaskbarEdge(event.taskbarEdge)); broadcast(); });
    controller.on('attachFailed', fail);
    controller.on('layoutError', fail);
    controller.start();
    if(!compatibility)attachTimer=setTimeout(()=>{if(!attached)fail();},12000);
  } catch(error) { fail(error); }}
  start();
  return { stop, broadcast, get active() { return !stopping; }, get attached() { return attached && !stopping; } };
}
module.exports = { createTaskbar };
