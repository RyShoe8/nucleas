import {cp, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(`${root}/public/three-d`, {recursive:true});
for (const name of ['js','vendor']) await cp(`${root}/vendor/just-add-z/studio/${name}`, `${root}/public/three-d/${name}`, {recursive:true});
for (const name of ['LICENSE','THIRD-PARTY-NOTICES.md','UPSTREAM.json']) await cp(`${root}/vendor/just-add-z/${name}`, `${root}/public/three-d/${name}`);
console.log('Prepared pinned 3D viewer and license notices.');
