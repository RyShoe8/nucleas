const { spawn } = require('node:child_process');
const path = require('node:path');
function watchFullscreen(app, changed) {
  if (process.platform !== 'win32') return { stop() {} };
  const executable = app.isPackaged ? path.join(process.resourcesPath, 'native/ScreenState.exe') : path.join(__dirname, 'native/bin/ScreenState.exe');
  const child = spawn(executable, [], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let buffer = '';
  child.stdout.on('data', chunk => { const lines = (buffer + chunk).split(/\r?\n/); buffer = lines.pop().slice(-100); for (const line of lines) { if (line === 'FULL') changed(true); if (line === 'NORMAL') changed(false); } });
  child.on('error', () => changed(false)); child.on('exit', () => changed(false));
  return { stop() { child.removeAllListeners('exit'); child.kill(); } };
}
module.exports = { watchFullscreen };
