const fs = require('node:fs');
const path = process.env.RESEARCH_CONFIG_FILE;
if (path) {
  const config = JSON.parse(fs.readFileSync(path, 'utf8'));
  for (const [key, value] of Object.entries(config)) {
    if (!/^[A-Z][A-Z0-9_]+$/.test(key) || ['NODE_OPTIONS', 'NODE_PATH', 'LD_PRELOAD'].includes(key) || typeof value !== 'string') throw Error('Invalid worker configuration');
    process.env[key] = value;
  }
}
process.env.NODE_ENV = 'production';
import('./server.ts').catch(() => { console.error('Research worker could not start'); process.exit(1); });
