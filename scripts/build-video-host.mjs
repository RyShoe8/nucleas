import {build} from 'esbuild';
import fs from 'node:fs';
await build({entryPoints:['src/lib/video/renderHost.ts'],bundle:true,format:'iife',platform:'browser',target:'es2022',outfile:'public/video-studio/render-host.js',minify:true});
const speech=fs.readdirSync('public/animation-studio/assets').find(name=>/^whisper\.worker-[\w-]+\.js$/.test(name));
if(!speech)throw Error('Build Animation Studio before Video Studio so its free speech worker is available.');
fs.writeFileSync('public/video-studio/speech-worker.json',JSON.stringify({url:`/animation-studio/assets/${speech}`}));
