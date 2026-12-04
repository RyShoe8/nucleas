const { ORIGIN } = require('./policy.cjs');

// One authenticated stream for the desktop, even when every app window is closed.
// Only invalidation events cross this channel; attention is fetched with current permissions.
function startLiveChanges({ profile, changed }) {
  let stopped = false, controller, retry, deadline, generation = 0;
  async function connect() {
    const version = ++generation;
    controller = new AbortController();
    const active = controller;
    let delay = 60_000;
    deadline = setTimeout(() => active.abort(), 65_000);
    try {
      const response = await profile.fetch(`${ORIGIN}/api/os/changes`, { cache: 'no-store', redirect: 'error', signal: active.signal });
      if (stopped || version !== generation) { await response.body?.cancel(); return; }
      if (!response.ok || response.status === 204 || !response.headers.get('content-type')?.includes('text/event-stream')) {
        await response.body?.cancel(); return;
      }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let pending = '';
      try {
        while (!stopped && version === generation) {
          const chunk = await reader.read();
          if (chunk.done) { delay = 3000; break; }
          pending += decoder.decode(chunk.value, { stream: true });
          pending = pending.replace(/\r\n/g, '\n');
          if (pending.length > 8192) throw Error('Invalid change stream');
          let end;
          while ((end = pending.indexOf('\n\n')) !== -1) {
            const frame = pending.slice(0, end); pending = pending.slice(end + 2);
            if (!stopped && version === generation && /^event: changed$/m.test(frame)) changed();
          }
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch { /* Minute polling remains the durable fallback. */ }
    finally {
      if (version === generation) {
        clearTimeout(deadline);
        if (!stopped) retry = setTimeout(connect, delay);
      }
    }
  }
  function restart() {
    generation++; clearTimeout(retry); clearTimeout(deadline); controller?.abort();
    if (!stopped) retry = setTimeout(connect, 1500);
  }
  void connect();
  return { restart, stop() { stopped = true; restart(); } };
}
module.exports = { startLiveChanges };
