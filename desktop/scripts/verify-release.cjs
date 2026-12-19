const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const directory = path.resolve(__dirname, '../release');
const bundled = path.join(directory, 'win-unpacked/resources/browser-extension');
const source = path.resolve(__dirname, '../../browser-extension');
const archive = require('fflate').unzipSync(fs.readFileSync(path.resolve(__dirname, '../../public/desktop/form-fill/extension.zip')));
for (const name of fs.readdirSync(source).filter(name => /\.(js|html|css|png|json)$/.test(name))) {
  const normalized = bytes => name.endsWith('.png') ? bytes : Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
  if (!archive[name] || !normalized(Buffer.from(archive[name])).equals(normalized(fs.readFileSync(path.join(source, name))))) {
    throw new Error('Regenerate the extension ZIP with node scripts/package-browser-extension.cjs. Outdated file: ' + name);
  }
  if (!fs.readFileSync(path.join(source, name)).equals(fs.readFileSync(path.join(bundled, name)))) {
    throw new Error('Outdated browser extension resource: ' + name);
  }
}
for(const file of ['dist/bridge.mjs','catalog/discovery.json','data/geo-nordic.json','LICENSE']){
  if(!fs.existsSync(path.join(directory,'win-unpacked/resources/gam',file)))throw Error('Missing GAM runtime: '+file);
}
const gamRuntime=path.join(directory,'win-unpacked/resources/gam');
const probe=require('node:child_process').spawnSync(process.execPath,['--input-type=module','-e',
  "import {run} from './dist/bridge.mjs'; const tools=await run({name:'catalog'}); if(tools.length!==51||tools.some(t=>t.name.startsWith('gam_write_')))process.exit(1);"
],{cwd:gamRuntime,timeout:30000,env:{SystemRoot:process.env.SystemRoot,GAM_WRITE_ENABLED:'false'}});
if(probe.status!==0)throw Error('Packaged GAM catalog unavailable: '+probe.stderr);
const speechFolder=path.join(directory,'win-unpacked/resources/speech');
for(const name of ['base.bin','tiny.bin','whisper-cli.exe']){
  const bytes=fs.readFileSync(path.join(speechFolder,name));
  if(!bytes.equals(fs.readFileSync(path.join(__dirname,'../native/bin/speech',name))))throw Error('Wrong packaged speech file: '+name);
}
const speechCheck=require('child_process').spawnSync(path.join(speechFolder,'whisper-cli.exe'),['-h'],{windowsHide:true,timeout:10000});
if(speechCheck.status!==0)throw Error('Local speech failed its packaged startup check.');
const metadata = fs.readFileSync(path.join(directory, 'latest.yml'), 'utf8');
const filename = /^path: (.+)$/m.exec(metadata)?.[1].trim();
const expected = /^sha512: (.+)$/m.exec(metadata)?.[1].trim();
if (!filename || !/^Nucleas-Setup-\d+\.\d+\.\d+\.exe$/.test(filename) || !expected) throw new Error('Invalid release metadata.');
const hash = crypto.createHash('sha512');
const stream = fs.createReadStream(path.join(directory, filename));
stream.on('data', chunk => hash.update(chunk));
stream.on('error', error => { throw error; });
stream.on('end', () => {
  if (hash.digest('base64') !== expected) throw new Error('Installer checksum does not match updater metadata.');
  if (!fs.existsSync(path.join(directory, `${filename}.blockmap`))) throw new Error('Missing differential update blockmap.');
  console.log(`Verified installer, SHA-512 metadata and blockmap: ${filename}`);
});
