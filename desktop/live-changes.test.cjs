const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(status = 200) {
  const timers = new Map(), requests = []; let next = 0, changes = 0, stream;
  const profile = { async fetch(url, options) {
    requests.push({ url, options });
    return new Response(status === 204 ? null : new ReadableStream({ start(controller) {
      stream = controller;
      options.signal.addEventListener('abort', () => { try { controller.close(); } catch {} });
    } }), { status, headers: { 'content-type': 'text/event-stream' } });
  } };
  const module = { exports: {} };
  vm.runInNewContext(readFileSync(path.join(__dirname, 'live-changes.cjs'), 'utf8'), {
    module, require, AbortController, TextDecoder,
    setTimeout: (fn, ms) => { timers.set(++next, { fn, ms }); return next; }, clearTimeout: id => timers.delete(id),
  });
  const live = module.exports.startLiveChanges({ profile, changed: () => changes++ });
  return { live, requests, timers, changes: () => changes, send: text => stream.enqueue(new TextEncoder().encode(text)),
    fire(ms) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } }, end: () => stream.close() };
}
test('desktop stream authenticates through its session and handles fragmented events, heartbeats and reconnects', async () => {
  const f = fixture(); await flush();
  assert.equal(f.requests[0].url, 'https://nucleas.app/api/os/changes');
  assert.equal(f.requests[0].options.redirect, 'error');
  f.send('event: chan'); await flush(); assert.equal(f.changes(), 0);
  f.send('ged\ndata: {}\n\n: heartbeat\n\n'); await flush(); assert.equal(f.changes(), 1);
  f.end(); await flush(); f.fire(3000); await flush(); assert.equal(f.requests.length, 2);
  f.live.stop(); await flush(); assert.equal(f.timers.size, 0); assert.equal(f.requests[1].options.signal.aborted, true);
});
test('disabled Redis keeps minute fallback and account changes abort the previous stream', async () => {
  const f = fixture(204); await flush(); assert.equal(f.changes(), 0);
  assert.ok([...f.timers.values()].some(t => t.ms === 60_000));
  f.live.restart(); assert.equal(f.requests[0].options.signal.aborted, true);
  f.fire(1500); await flush(); assert.equal(f.requests.length, 2);
  f.live.stop(); await flush(); assert.equal(f.timers.size, 0);
});
test('a stopped stream cannot publish stale account events', async () => {
  const f = fixture(); await flush(); f.send('event: changed\ndata: {}\n\n');
  f.live.restart(); await flush(); assert.equal(f.changes(), 0);
  f.live.stop(); assert.equal(f.timers.size, 0);
});
