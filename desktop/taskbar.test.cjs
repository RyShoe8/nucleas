const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function fixture({compatFails=true,recording=false}={}) {
  const handlers = new Map();
  const theme = new EventEmitter();
  theme.shouldUseDarkColorsForSystemIntegratedUI = true;
  let controller, failed = false, menuWindow, tool, creative;
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.webContents = new EventEmitter();
      this.webContents.mainFrame = { url: pathToFileURL(path.join(__dirname, 'renderer/taskbar.html')).href };
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = () => {};
    }
    setIgnoreMouseEvents(value) { this.ignoresMouse = value; }
    isDestroyed() { return Boolean(this.destroyed); }
    destroy() { this.destroyed = true; }
    loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; if (file.endsWith('tools-menu.html')) menuWindow = this; return Promise.resolve(); }
    setAlwaysOnTop() {}
    show() { this.visible = true; }
    focus() {}
  }
  class Controller extends EventEmitter {
    constructor(factory) { super(); controller = this; this.factory = factory; }
    start() { this.window = this.factory(); }
    stop() { this.window?.destroy(); }
    recreate() { this.window.destroy(); this.window = this.factory(); }
  }
  const exports = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'taskbar.cjs'), 'utf8'), {
    __dirname, module: exports, setTimeout, clearTimeout,
    require: name => {
      if (name === 'electron') return { BrowserWindow: Window, nativeTheme: theme, screen: { getCursorScreenPoint: () => ({ x: 900, y: 1060 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1032 } }) }, Menu: { buildFromTemplate: () => ({ popup() {} }) }, ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: key => handlers.delete(key) } };
      if (name === 'deskband11lib/electron') return { ElectronTaskbarWindowController: Controller, createTaskbarWindowOptions: value => value };
      if (name === './taskbar-compat.cjs') return { CompatibleTaskbarController: class extends Controller { start(){ if(compatFails)throw Error('Unavailable test shell');super.start();this.emit('attached',{mode:'taskbar'}); } } };
      if (name === './renderer/creative-tools.json') return require('../src/lib/creative/tools.json');
      if (name === 'deskband11lib') return { STRETCH: Number.MAX_VALUE, TaskbarContentPlacement: { BeforeNotificationArea: 2 }, isVerticalTaskbarEdge: () => false };
      return require(name);
    },
  });
  const bar = exports.exports.createTaskbar({ native:true, windows: new Map(), recording: () => recording, openOffice() {}, openAsk() {}, openTool: id => { tool = id; }, openCreativeTool: (moduleId,payload) => { creative = {moduleId,payload}; }, submit() {}, onFailure: () => { failed = true; } });
  const event = () => ({ sender: controller.window.webContents, senderFrame: controller.window.webContents.mainFrame });
  const menuEvent = () => ({ sender: menuWindow.webContents, senderFrame: menuWindow.webContents.mainFrame });
  // Mirrors the old native-menu shape so tests read naturally: [{ label, click() }].
  const menu = () => handlers.get('tools-menu:items')(menuEvent()).items.map(item => item.separator ? { type: 'separator' } : { label: item.label, click: () => handlers.get('tools-menu:choose')(menuEvent(), item.index) });
  return { handlers, theme, bar, event, menuEvent, get controller(){return controller;}, get menuWindow(){return menuWindow;}, get menu(){return menu();}, get tool(){return tool;}, get creative(){return creative;}, failed: () => failed };
}
test('capture tools work without any app window and reject foreign senders', () => {
  const f = fixture();
  assert.throws(() => f.handlers.get('taskbar:tools')({ sender: {}, senderFrame: {} }), /Not allowed/);
  f.handlers.get('taskbar:tools')(f.event());
  assert.deepEqual(f.menu.filter(item=>item.label).map(item => item.label).join(','), 'Screenshot,Record screen,Recent captures,Video Studio,Motion Graphics,Audio Studio,Animation Studio');
  f.menu[1].click(); assert.equal(f.tool, 'recording'); assert.equal(f.menuWindow.destroyed, true);
  f.handlers.get('taskbar:tools')(f.event()); // Reopens: the earlier close was a choice, not a blur from this click.
  f.menu[2].click(); assert.equal(f.tool, 'recent');
  f.bar.stop();
});
test('tools list stays open until a choice, Esc or a click elsewhere, and only its own window can drive it', () => {
  const f = fixture();
  f.handlers.get('taskbar:tools')(f.event());
  const win = f.menuWindow;
  assert.ok(win.options.y + win.options.height <= 1032, 'opens upward above a bottom taskbar');
  win.emit('ready-to-show'); assert.equal(win.visible, true);
  assert.throws(() => f.handlers.get('tools-menu:items')(f.event()), /Not allowed/);
  assert.throws(() => f.handlers.get('tools-menu:choose')(f.menuEvent(), 3), /Unknown tool/);
  assert.equal(win.destroyed, undefined);
  win.emit('blur'); assert.equal(win.destroyed, true);
  f.handlers.get('taskbar:tools')(f.event()); // The same click that blurred it toggles it closed.
  assert.equal(f.menuWindow, win);
  f.bar.stop();
});
test('opens creative programs directly from the taskbar without an office window',()=>{
  const f=fixture();for(const tool of require('../src/lib/creative/tools.json')){
    f.handlers.get('taskbar:tools')(f.event());
    f.menu.find(item=>item.label===tool.title).click();
    assert.deepEqual(f.creative,{moduleId:tool.moduleId,payload:tool.payload});
  }
  f.bar.stop();
});
test('taskbar IPC refuses other windows, subframes and navigated pages', () => {
  const f = fixture();
  const state = f.handlers.get('taskbar:state');
  assert.equal(state(f.event()).draft, '');
  assert.throws(() => state({ sender: {}, senderFrame: {} }), /Not allowed/);
  assert.throws(() => state({ ...f.event(), senderFrame: { ...f.event().senderFrame } }), /Not allowed/);
  f.event().senderFrame.url = 'https://nucleas.app/os/desktop';
  assert.throws(() => state(f.event()), /Not allowed/);
  f.bar.stop();
  assert.equal(f.handlers.size, 0);
  assert.equal(f.theme.listenerCount('updated'), 0);
});
test('exposes an active capture and returns to its controls', () => {
  const f = fixture({ recording: true });
  assert.equal(f.handlers.get('taskbar:state')(f.event()).recording, true);
  f.handlers.get('taskbar:tools')(f.event());
  assert.match(f.menu[1].label, /Recording.*controls/);
  f.menu[1].click(); assert.equal(f.tool, 'recording');
  f.bar.stop();
});
test('taskbar recreation retains draft and rejects the previous renderer', () => {
  const f = fixture();
  const old = f.event();
  f.handlers.get('taskbar:draft')(old, 'Review our companies');
  f.controller.recreate();
  assert.equal(f.handlers.get('taskbar:state')(f.event()).draft, 'Review our companies');
  assert.throws(() => f.handlers.get('taskbar:state')(old), /Not allowed/);
  f.controller.emit('attachFailed');
  assert.equal(f.failed(), true);
  assert.equal(f.bar.active, false);
  assert.equal(f.handlers.size, 0);
  f.bar.stop(); // Idempotent on quit or toggle after failure.
});

test('failed native attachment falls back with the same draft and secure IPC',()=>{
  const f=fixture({compatFails:false}),old=f.event();
  f.handlers.get('taskbar:draft')(old,'Show my office');
  f.controller.emit('attachFailed');
  assert.equal(f.failed(),false);assert.equal(f.bar.attached,true);
  assert.equal(f.handlers.get('taskbar:state')(f.event()).draft,'Show my office');
  assert.throws(()=>f.handlers.get('taskbar:state')(old),/Not allowed/);
  f.bar.stop();assert.equal(f.handlers.size,0);assert.equal(f.theme.listenerCount('updated'),0);
});


test('taskbar has an opaque, focusable mouse surface after attach and recreation', () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    const win = f.controller.window;
    assert.equal(win.options.transparent, false);
    assert.equal(win.options.focusable, true);
    assert.equal(win.ignoresMouse, false);
    win.ignoresMouse = true;
    f.controller.emit('attached', { mode: 'taskbar' });
    assert.equal(win.ignoresMouse, false);
    if (i === 0) f.controller.recreate();
  }
  f.bar.stop();
});

test('a broken native preload switches to compatibility mode instead of leaving dead buttons', () => {
  const f = fixture({ compatFails: false });
  const old = f.controller.window;
  old.webContents.emit('preload-error', {}, 'preload.cjs', Error('Test bridge failure'));
  assert.notEqual(f.controller.window, old);
  assert.equal(f.controller.window.ignoresMouse, false);
  assert.equal(f.bar.attached, true);
  f.bar.stop();
});
