const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const { fit, orientation, displayKey } = require('./floating-layout.cjs');
const { createWakeWord } = require('./wake-word.cjs');
test('layout fits narrow screens, negative-coordinate monitors and arbitrarily many minimized windows', () => {
  const area = { x: -1600, y: 0, width: 1600, height: 900 };
  const horizontal = fit({ x: 9000, y: 9000 }, false, 60, area);
  assert.equal(horizontal.x, -1600); assert.equal(horizontal.width, 1600); assert.equal(horizontal.y, 848);
  const vertical = fit({ x: -2000, y: -400 }, true, 30, area);
  assert.deepEqual(vertical, { x: -1600, y: 0, width: 52, height: 900 });
  assert.equal(orientation(false, 8, 20), false); assert.equal(orientation(false, 8, 80), true);
  assert.equal(orientation(true, 90, 6), false); assert.equal(orientation(true, 70, 65), true);
  const displays = [{ id: 1, bounds: area, scaleFactor: 1 }, { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.5 }];
  assert.equal(displayKey(displays), displayKey([...displays].reverse()));
  assert.notEqual(displayKey(displays), displayKey([{ ...displays[0], scaleFactor: 2 }, displays[1]]));
});
function fixture() {
  const handlers = new Map(), created = [], actions = [], menus = [], preferences = {};
  let pointer = { x: 100, y: 100 }, attention = { count: 2, userId: 'ryan', ids: ['work:42'] };
  const screen = new EventEmitter();
  const area = { x: 0, y: 0, width: 1200, height: 800 };
  Object.assign(screen, { getAllDisplays: () => [{ id: 1, bounds: area, workArea: area, scaleFactor: 1 }], getDisplayNearestPoint: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }), getCursorScreenPoint: () => pointer });
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = new EventEmitter(); this.webContents.mainFrame = {}; this.webContents.setWindowOpenHandler = () => {}; this.webContents.send = (_channel, data) => { this.last = data; }; created.push(this); }
    isDestroyed() { return !!this.dead; } destroy() { this.dead = true; }
    getBounds() { return this.options; } getContentBounds() { return this.options; } setBounds(value) { Object.assign(this.options, value); }
    moveTop() { this.raises = (this.raises || 0) + 1; }
    isAlwaysOnTop() { return this.options.alwaysOnTop; }
    setAlwaysOnTop(value) { this.options.alwaysOnTop = value; }
    isVisible() { return !!this.visible; } showInactive() { this.visible = true; } hide() { this.visible = false; }
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; queueMicrotask(() => this.emit('ready-to-show')); }
  }
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'floating-bar.cjs'), 'utf8'), { module, __dirname, setTimeout, clearTimeout,
    require: id => id === 'electron' ? { BrowserWindow: Window, screen, ipcMain: { handle: (id, fn) => handlers.set(id, fn), removeHandler: id => handlers.delete(id) }, Menu: { buildFromTemplate: entries => ({ popup: options => { actions.push(entries); menus.push(options); } }) } } : require(id),
  });
  let minimized = true, closed = false;
  const windows = new Map([['test', { isMinimized: () => minimized, isDestroyed: () => closed, getTitle: () => 'PlayBound · Work', close: () => { closed = true; }, restore: () => { minimized = false; }, show() {}, focus() {} }]]);
  const bar = module.exports.createFloatingBar({ windows, preferences, save() {}, attention: () => attention, wakeState: () => ({ enabled: false }), recording: () => false,
    openOffice: () => actions.push('office'), openAsk: () => actions.push('ask'), openComms: () => actions.push('comms'), openAttention: () => actions.push('needs'), openNotification: id => actions.push(id), openVoice: () => actions.push('voice'), toggleWake: () => actions.push('wake'), openTool() {}, openCreativeTool() {}, onStatus() {}, onFailure: assert.fail });
  const event = () => ({ sender: created[0].webContents, senderFrame: created[0].webContents.mainFrame });
  return { bar, handlers, created, actions, menus, preferences, attention: value => { attention = value; }, pointer: value => { pointer = value; }, event, screen, closed: () => closed };
}
test('foreground changes restore the bar without activating it or overriding fullscreen and opt-out', async () => {
  const f = fixture();
  await new Promise(resolve => setImmediate(resolve));
  const win = f.created[0];
  assert.equal(win.raises, 1);
  win.setAlwaysOnTop(false);
  f.bar.suppress(false);
  assert.equal(win.isAlwaysOnTop(), true);
  assert.equal(win.raises, 2);
  f.bar.suppress(true);
  f.bar.raiseBar();
  assert.equal(win.isVisible(), false);
  assert.equal(win.raises, 2);
  f.bar.suppress(false);
  assert.equal(win.isVisible(), true);
  assert.equal(win.raises, 3);
  f.preferences.alwaysOnTop = false;
  f.bar.suppress(false);
  assert.equal(win.raises, 3);
  f.bar.stop();
  f.bar.raiseBar();
  assert.equal(win.raises, 3);
});
test('tooltip panels use transparent corners and size to the gesture instructions', async () => {
  const f = fixture(); await new Promise(resolve => setImmediate(resolve));
  f.handlers.get('bar:hint')(f.event(), { text: 'Office · Click to open your shared office' });
  const small = f.created.at(-1).options;
  assert.equal(small.transparent, true); assert.equal(small.backgroundColor, '#00000000');
  f.handlers.get('bar:hint')(f.event(), { text: 'Ask Nucleas · Click to chat · Right-click to speak · Hold right-click to toggle local wake-word listening' });
  assert.ok(f.created.at(-1).options.height > small.height);
  f.bar.stop();
});
test('Tools menu anchors beside its bubble without adding the desktop position twice', async () => {
  const f = fixture(); await new Promise(resolve => setImmediate(resolve));
  const win = f.created[0];
  for (const bounds of [
    { x: 1100, y: 700, width: 188, height: 44 },
    { x: -1800, y: 200, width: 44, height: 188 },
  ]) {
    win.setBounds(bounds);
    const anchor = bounds.width === 44 ? { x: 6, y: 168 } : { x: 133, y: 42 };
    f.pointer({ x: bounds.x + anchor.x, y: bounds.y + anchor.y });
    f.handlers.get('bar:action')(f.event(), 'tools', anchor);
    assert.equal(f.menus.at(-1).x, anchor.x); assert.equal(f.menus.at(-1).y, anchor.y);
    assert.equal(f.menus.at(-1).window, win);
    f.handlers.get('bar:action')(f.event(), 'tools');
    assert.equal(f.menus.at(-1).x, anchor.x); assert.equal(f.menus.at(-1).y, anchor.y);
    f.handlers.get('bar:action')(f.event(), 'tools', { x: 9999, y: -200 });
    assert.equal(f.menus.at(-1).x, bounds.width); assert.equal(f.menus.at(-1).y, 0);
  }
  f.bar.stop();
});
test('floating bar authenticates IPC, routes gestures, closes only minimized windows and cleans up', async () => {
  const f = fixture(); await new Promise(resolve => setImmediate(resolve));
  const action = (...args) => f.handlers.get('bar:action')(f.event(), ...args);
  assert.throws(() => f.handlers.get('bar:action')({ sender: {}, senderFrame: {} }, 'office'), /Not allowed/);
  assert.throws(() => f.handlers.get('bar:action')({ ...f.event(), senderFrame: { ...f.event().senderFrame } }, 'office'), /Not allowed/);
  action('office'); action('comms'); action('voice'); action('wake');
  assert.deepEqual(f.actions, ['office', 'comms', 'voice', 'wake']);
  action('restore', 'test'); action('close', 'test'); assert.equal(f.closed(), false, 'cannot close an already restored window');
  const drag = phase => f.handlers.get('bar:drag')(f.event(), phase);
  drag('rotate'); f.pointer({ x: 100, y: 220 }); drag('move'); drag('end');
  assert.equal(f.handlers.get('bar:state')(f.event()).vertical, true);
  assert.equal(Object.values(f.preferences.positions)[0].vertical, true);
  action('rotate');
  assert.equal(f.handlers.get('bar:state')(f.event()).vertical, false);
  assert.equal(Object.values(f.preferences.positions)[0].vertical, false);
  action('rotate');
  assert.equal(f.handlers.get('bar:state')(f.event()).vertical, true);
  f.bar.stop(); assert.equal(f.handlers.size, 0); assert.equal(f.screen.listenerCount('display-removed'), 0);
});
test('notification card never focuses a window and closes the exact minimized target', async () => {
  const f = fixture(); await new Promise(resolve => setImmediate(resolve));
  f.bar.notify([{ id: 'work:42', title: 'Approve draft', companyName: 'PlayBound' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.created[1].last.id, 'work:42'); assert.equal(f.created[1].visible, true);
  f.handlers.get('bar:action')(f.event(), 'close', 'test'); assert.equal(f.closed(), true);
  f.bar.stop();
});
test('wake word is local, opt-in, suspends for voice and stops its process on disable', () => {
  let process, launches = 0, activated = 0;
  const wake = createWakeWord({ changed() {}, message: assert.fail, activate: () => activated++, platform: 'win32', launch: (exe, args, options) => {
    assert.equal(exe, 'powershell.exe'); assert.equal(options.windowsHide, true); assert.ok(args.at(-1).endsWith('WakeWord.ps1'));
    launches++; process = new EventEmitter(); process.stdout = new EventEmitter(); process.stderr = new EventEmitter(); process.kill = () => { process.killed = true; }; return process;
  } });
  assert.equal(launches, 0); wake.toggle(); process.stdout.emit('data', Buffer.from('READY\n'));
  assert.deepEqual(wake.snapshot(), { enabled: true, armed: true });
  process.stdout.emit('data', Buffer.from('WAKE\n')); assert.equal(activated, 1); assert.equal(process.killed, true);
  wake.state(1, true); assert.equal(wake.snapshot().armed, false); wake.toggle(); assert.equal(wake.snapshot().enabled, false); wake.stop();
});
test('fullscreen and quiet mode suppress previews; account switching clears an existing private notice', async () => {
  const f = fixture(); await new Promise(resolve => setImmediate(resolve));
  const items = [{ id: 'work:42', title: 'Private draft', companyName: 'PlayBound' }];
  f.bar.suppress(true); assert.equal(f.created[0].visible, false); f.bar.notify(items); assert.equal(f.created.length, 1);
  f.bar.suppress(false); assert.equal(f.created[0].visible, true);
  f.preferences.quietNotifications = true; f.bar.notify(items); assert.equal(f.created.length, 1);
  f.preferences.quietNotifications = false; f.bar.notify(items); await new Promise(resolve => setImmediate(resolve));
  f.attention({ count: 1, userId: 'kelly', ids: ['work:42'] }); f.bar.broadcast();
  assert.equal(f.created[1].dead, true, 'even an identical request ID cannot keep the previous user preview visible');
  f.bar.stop();
});
