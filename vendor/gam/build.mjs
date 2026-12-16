import {build} from 'esbuild';
import {cpSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
mkdirSync('runtime/dist',{recursive:true});
for(const file of ['catalog','data','LICENSE'])cpSync('node_modules/google-ad-manager-mcp/'+file,'runtime/'+file,{recursive:true});
const oauth=process.argv.includes('--oauth');
await build({absWorkingDir:process.cwd(),entryPoints:[oauth?'oauth-worker.mjs':'bridge.mjs'],outfile:oauth?'runtime/dist/oauth-worker.mjs':'runtime/dist/bridge.mjs',
    plugins:oauth?[{name:'server-oauth',setup(b){
        // Only our network-checked fetch wrapper has access to the real token.
        b.onLoad({filter:/[\\/]gam[\\/]auth\.ts$/},()=>({contents:`
            export async function getAccessToken(){return "scoped-by-server"}
            export async function downloadGamExport(){return {error:"Storage export requires separate authorization."}}
        `}));
    }}]:[],bundle:true,platform:'node',target:'node22',format:'esm',
    banner:{js:"import {createRequire} from 'node:module';const require=createRequire(import.meta.url);"},
    define:{'process.env.NODE_ENV':'"production"'}});
