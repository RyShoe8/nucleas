import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, sep } from 'node:path';
import { unzipSync } from 'fflate';
const engines = JSON.parse(await readFile(new URL('./video-engines.json', import.meta.url), 'utf8'));
const root = resolve('public/video-studio/engines');
for (const [name, {version, sha256}] of Object.entries(engines)) {
  const output = resolve(root, name, version);
  const stamp = resolve(output, '.verified');
  if (await readFile(stamp, 'utf8').catch(() => '') === `${sha256}:host-1`) continue;
  const cache = resolve('.cache/video-studio', `${name}-${version}.zip`);
  let bytes = await readFile(cache).catch(() => null);
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha256) {
    console.log(`Preparing ${name} ${version}…`);
    const r = await fetch(`https://github.com/storytold/${name}/releases/download/v${version}/${name}-web-${version}.zip`, {signal: AbortSignal.timeout(120000)});
    if (!r.ok) throw Error(`Could not download ${name}: ${r.status}`);
    bytes = Buffer.from(await r.arrayBuffer());
    if (bytes.length > 80 * 1024 * 1024 || createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error(`${name} release checksum mismatch`);
    await mkdir(dirname(cache), {recursive:true}); await writeFile(cache, bytes);
  }
  const prefix = `${name}-web-${version}/`;
  for (const [entry, data] of Object.entries(unzipSync(bytes))) {
    if (!entry.startsWith(prefix) || entry.endsWith('/')) continue;
    const relative = entry.slice(prefix.length), target = resolve(output, relative);
    if (!target.startsWith(output + sep) || relative.includes('\\') || data.length > 150 * 1024 * 1024) throw Error('Unsafe release entry');
    await mkdir(dirname(target), {recursive:true}); await writeFile(target, data);
  }
  // Keep upstream notices and fonts' licences. The versioned directory is never a mutable CDN.
  const html = await readFile(resolve(output,'index.html'),'utf8');
  await writeFile(resolve(output,'index.html'),html.replace('<head>','<head>\n<script src="/video-studio/capture-download.js"></script>'));
  await writeFile(stamp, `${sha256}:host-1`);
  console.log(`${name} ${version} verified and ready`);
}
