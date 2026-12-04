// Isolated real-Electron render/gesture check. No production session, network or user windows.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
app.setPath('userData', path.join(app.getPath('temp'), 'nucleas-floating-smoke'));
app.whenReady().then(async () => {
  const { createFloatingBar } = require('../floating-bar.cjs');
  const actions = [], windows = new Map();
  const noop = () => {};
  const bar = createFloatingBar({ windows, preferences: {}, save: noop, attention: () => ({ count: 3 }), recording: () => false, wakeState: () => ({ enabled: false }),
    openOffice: () => actions.push('office'), openAsk: () => actions.push('ask'), openComms: () => actions.push('comms'), openAttention: noop, openNotification: noop, openVoice: () => actions.push('voice'), toggleWake: () => actions.push('wake'), openTool: noop, openCreativeTool: noop, onStatus: noop, onFailure: error => { throw Error(error); } });
  try {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.webContents.isLoading()) await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    await new Promise(resolve => setTimeout(resolve, 300));
    const measurement = await win.webContents.executeJavaScript(`({buttons:document.querySelectorAll('#bubbles button').length,width:innerWidth,height:innerHeight,scroll:document.querySelector('#bubbles').scrollWidth,client:document.querySelector('#bubbles').clientWidth})`);
    assert.equal(measurement.buttons, 4); assert.equal(measurement.height, 52); assert.ok(measurement.scroll <= measurement.client);
    const handles = await win.webContents.executeJavaScript("[...document.querySelectorAll('[data-handle]')].map(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,tab:e.tabIndex}))");
    assert.equal(handles.length, 2); assert.ok(handles.every(h => h.width >= 20 && h.height >= 40 && h.tab === 0), 'grip hit targets must retain their CSS sizing');
    assert.equal(await win.webContents.executeJavaScript("document.querySelectorAll('#bubbles .symbol svg').length"), 4);
    await win.webContents.executeJavaScript("document.querySelector('[data-handle]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.ok(Math.abs(win.getBounds().width - 52) <= 1, 'vertical native bounds tolerate one DIP of display rounding');
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#bar').classList.contains('vertical')"), true);
    await win.webContents.executeJavaScript("document.querySelector('[data-handle]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.ok(Math.abs(win.getBounds().height - 52) <= 1);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#bar').classList.contains('vertical')"), false);
    await win.webContents.executeJavaScript("document.querySelector('#office').click();document.querySelector('#comms').click()");
    await new Promise(resolve => setTimeout(resolve, 50)); assert.deepEqual(actions, ['office', 'comms']);
    // Exercise real pointer capture and short/held right-click separation.
    const point = await win.webContents.executeJavaScript("(()=>{const r=document.querySelector('#ask').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
    const mouse = type => win.webContents.sendInputEvent({ type, ...point, button: 'right', clickCount: 1 });
    mouse('mouseDown'); mouse('mouseUp'); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(actions.at(-1), 'voice');
    mouse('mouseDown'); await new Promise(resolve => setTimeout(resolve, 850)); mouse('mouseUp'); await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(actions.slice(-2), ['voice', 'wake']);
    // Office minimized immediately after startup must appear as a restorable bubble.
    const office = new BrowserWindow({ width: 400, height: 300, show: false, title: 'Office', webPreferences: { sandbox: true } });
    windows.set('office:{}', office);
    for (const event of ['minimize', 'restore', 'show', 'hide']) office.on(event, () => bar.broadcast());
    await office.loadURL('data:text/html,<title>Office</title>');
    office.show();
    const minimized = new Promise(resolve => office.once('minimize', resolve)); office.minimize(); await minimized;
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(win.isVisible(), true);
    assert.equal(await win.webContents.executeJavaScript("document.querySelector('#minimized button')?.getAttribute('aria-label')"), 'Office');
    await win.webContents.executeJavaScript("document.querySelector('#minimized button').click()");
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(office.isMinimized(), false);
    assert.equal(await win.webContents.executeJavaScript("document.querySelectorAll('#minimized button').length"), 0);
    windows.delete('office:{}'); office.destroy(); bar.broadcast();
    const out = path.join(__dirname, '../release'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'floating-preview.png'), (await win.webContents.capturePage()).toPNG());
    console.log(JSON.stringify({ passed: true, measurement, actions }));
  } finally { bar.stop(); app.quit(); }
}).catch(error => { console.error(error); app.exit(1); });
