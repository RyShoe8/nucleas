const { spawn } = require('node:child_process');
const path = require('node:path');
/** Windows' installed recognizer stays local. No audio, transcripts or keys leave this process. */
function createWakeWord({ changed, activate, message, platform = process.platform, launch = spawn }) {
  let enabled = false, armed = false, child, pending, buffer = '', readyTimer, resumeTimer, lastWake = 0;
  const busy = new Set();
  function kill() { clearTimeout(readyTimer); if (child) { const old = child; child = undefined; old.kill(); } armed = false; }
  function fail(text) { enabled = false; kill(); changed(); message(text); }
  function start() {
    if (!enabled || child || busy.size || pending) return;
    buffer = '';
    child = launch('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked'), 'native/WakeWord.ps1')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const current = child;
    readyTimer = setTimeout(() => { if (child === current && !armed) fail('Windows speech could not start. Check your microphone and installed English speech language.'); }, 15000);
    current.stdout.on('data', chunk => {
      if (child !== current) return;
      buffer = (buffer + chunk.toString()).slice(-8192);
      const lines = buffer.split(/\r?\n/); buffer = lines.pop();
      for (const line of lines) {
        if (line === 'READY') { clearTimeout(readyTimer); armed = true; changed(); }
        else if (line.startsWith('ERROR:')) fail(line.slice(6, 506));
        else if (line === 'WAKE' && Date.now() - lastWake > 7000) { lastWake = Date.now(); pauseForRequest(); activate(); }
      }
    });
    current.stderr.on('data', () => {});
    current.on('error', () => { if (child === current) fail('Local wake-word listening could not start. Check Windows microphone permissions.'); });
    current.on('exit', () => { if (child === current) fail('Local wake-word listening stopped. Hold Ask to try again.'); });
  }
  function pauseForRequest() {
    pending = true; kill(); changed(); clearTimeout(resumeTimer);
    // A page that never mounts must not hold the microphone suspended forever.
    resumeTimer = setTimeout(() => { pending = false; start(); }, 30000);
  }
  return {
    snapshot: () => ({ enabled, armed }),
    toggle() { if (platform !== 'win32') throw Error('Local wake-word listening currently requires Windows.'); enabled = !enabled; if (enabled) start(); else kill(); changed(); },
    pauseForRequest,
    state(id, active) { if (active) { busy.add(id); pending = false; clearTimeout(resumeTimer); kill(); } else busy.delete(id); changed(); if (!busy.size && !pending) { clearTimeout(resumeTimer); resumeTimer = setTimeout(start, 1200); } },
    stop() { enabled = false; clearTimeout(resumeTimer); kill(); },
  };
}
module.exports = { createWakeWord };
