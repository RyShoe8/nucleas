// Runs against an isolated local LiveKit binary. Only synthetic devices and accounts.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { RoomServiceClient } from 'livekit-server-sdk';
import { Media } from './control.ts';
import { gateway } from './gateway.ts';
const key = () => randomBytes(32).toString('base64url');
const cfg = { key: 'test', secret: key(), url: 'ws://127.0.0.1:17880' };
const project = {
  id: 'games',
  name: 'PlayBound',
  key: key(),
  callback: 'https://example.invalid',
  callbackKey: key(),
  capacity: 4,
  camera: false,
  screens: 3,
  premium: true,
};
const meetings = {
  ...project,
  id: 'client2',
  key: key(),
  callbackKey: key(),
  camera: true,
  name: 'Conference',
};
const proc = spawn(
  process.env.LIVEKIT_BIN || 'livekit-server',
  ['--bind', '127.0.0.1', '--node-ip', '127.0.0.1'],
  {
    env: {
      ...process.env,
      LIVEKIT_KEYS: cfg.key + ': ' + cfg.secret,
      LIVEKIT_CONFIG:
        'port: 17880\nrtc:\n  tcp_port: 17881\n  udp_port: 17882\n  use_external_ip: false\n  enable_loopback_candidate: true\nlogging:\n  level: error',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  },
);
let browser, server;
try {
  const admin = new RoomServiceClient('http://127.0.0.1:17880', cfg.key, cfg.secret);
  for (let i = 0; i < 40; i++) {
    try {
      await admin.listRooms();
      break;
    } catch (e) {
      if (i === 39) throw e;
      await sleep(150);
    }
  }
  let now = Date.now(),
    ban = '';
  const control = new Media(
    cfg,
    [project, meetings],
    admin,
    async (_, init) => {
      const { members } = JSON.parse(init.body);
      return Response.json({ allowed: members.map((m) => m.subject !== ban) });
    },
    () => now,
  );
  server = gateway(control, cfg.url).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  const errors = [];
  async function open(name, tier, client = project) {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().split('?')[0].slice(0, 140));
    });
    const res = await fetch(base + '/v1/sessions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + client.key, 'content-type': 'application/json' },
      body: JSON.stringify({ subject: name, name, tier, room: 'test' }),
    });
    assert.equal(res.status, 201);
    const { ticket } = await res.json();
    await page.goto(base + '/#' + ticket);
    await page.waitForFunction(() => document.querySelector('#status').textContent !== 'Connecting…');
    assert.equal(
      await page.locator('#status').innerText(),
      'Connected',
      await page.locator('#error').innerText(),
    );
    assert.equal(page.url(), base + '/');
    assert.equal(await page.locator('#mic').textContent(), 'Unmute');
    assert.equal(await page.locator('#qualityLabel').isVisible(), tier === 'premium');
    return page;
  }
  const a = await open('Sam', 'free'),
    b = await open('Ari', 'premium');
  await a.locator('#mic').click();
  await b.waitForFunction(() => document.querySelector('audio')?.srcObject?.active);
  console.log('Remote microphone received');
  await b.locator('#deaf').click();
  await b.waitForFunction(() => !document.querySelector('audio'));
  await b.locator('#deaf').click();
  await b.waitForFunction(() => document.querySelector('audio')?.srcObject?.active);
  await a.locator('#ptt').check();
  await a.getByText('Mute push to talk', { exact: true }).waitFor();
  await a.keyboard.down('v');
  await a.getByText('Talking · Mute', { exact: true }).waitFor();
  await a.keyboard.up('v');
  await a.getByText('Mute push to talk', { exact: true }).waitFor();
  await a.locator('#bindTalk').click();
  await a.keyboard.press('f');
  assert.equal(await a.locator('#bindTalk').textContent(), 'F');
  await a.keyboard.down('v');
  assert.equal(await a.locator('#mic').getAttribute('aria-pressed'), 'false');
  await a.keyboard.up('v');
  await a.keyboard.down('f');
  await a.getByText('Talking · Mute', { exact: true }).waitFor();
  await a.evaluate(() => window.dispatchEvent(new Event('blur')));
  await a.getByText('Mute push to talk', { exact: true }).waitFor();
  await a.keyboard.up('f');
  console.log('Deafen, rebinding and focus-safe push to talk passed');
  async function share(page) {
    await page.locator('#share').click();
    await page.waitForFunction(() => !document.querySelector('#share').disabled);
    assert.equal(
      await page.locator('#share').innerText(),
      'Stop sharing',
      await page.locator('#error').innerText(),
    );
  }
  await share(a);
  await b.getByText('Watch screen').waitFor();
  assert.equal(await b.locator('video').count(), 0);
  await b.getByText('Watch screen').click();
  await b.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  assert.ok(await b.evaluate(() => document.querySelector('video').videoHeight <= 720));
  await b.setViewportSize({ width: 390, height: 844 });
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.MEDIA_SHOTS)
    await b.screenshot({ path: process.env.MEDIA_SHOTS + '/phone.png', fullPage: true });
  await b.setViewportSize({ width: 1200, height: 800 });
  if (process.env.MEDIA_SHOTS) await b.screenshot({ path: process.env.MEDIA_SHOTS + '/call.png' });
  await share(b);
  await control.sweep();
  assert.equal(control.usage(project).screens, 2);
  await a.locator('#share').click();
  await a.waitForFunction(() => !document.querySelector('#share').disabled);
  await a.locator('#share').click();
  await a.getByText(/No slot/).waitFor();
  console.log('Opt-in viewing, concurrent HD, free share cap passed');
  ban = 'Ari';
  now += 21000;
  await control.sweep();
  await b.getByText('Disconnected').waitFor();
  assert.equal(control.usage(project).participants, 1);
  await a.locator('#leave').click();
  await sleep(400);
  assert.equal(control.usage(project).participants, 0);
  ban = '';
  now = Date.now();
  const guest = await open('Sam', 'free', meetings);
  const viewer = await open('Ari', 'free', meetings);
  const isolated = await open('Sam', 'free');
  await guest.locator('#camera').click();
  await viewer.waitForFunction(() => document.querySelector('video')?.videoWidth > 0);
  assert.equal(await isolated.locator('video').count(), 0);
  assert.equal(await isolated.locator('#count').innerText(), '1 in voice');
  assert.equal(await isolated.locator('#camera').isVisible(), false);
  await guest.locator('#camera').click();
  await viewer.waitForFunction(() => !document.querySelector('video'));
  await Promise.all([guest, viewer, isolated].map((p) => p.locator('#leave').click()));
  console.log('Camera client and cross-project isolation passed');
  assert.deepEqual(errors, []);
  console.log('Revocation and cleanup passed');
} finally {
  await browser?.close();
  server?.close();
  proc.kill();
}
