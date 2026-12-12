const fs=require('node:fs'),path=require('node:path');
const {zipSync}=require('fflate');
const root=path.resolve(__dirname,'..');
const files=['manifest.json','worker.js','packet.js','bridge.js','fill.js','panel.html','panel.css','panel.js','README.md','icon.png'];
const contents=Object.fromEntries(files.map(file=>[file,[fs.readFileSync(path.join(root,'browser-extension',file)),{mtime:new Date('2026-01-01T00:00:00Z')}]]));
const zip=zipSync(contents,{level:9});
fs.mkdirSync(path.join(root,'public/desktop/form-fill'),{recursive:true});
fs.writeFileSync(path.join(root,'public/desktop/form-fill/extension.zip'),zip);
console.log(`Packaged ${files.length} extension files (${zip.length} bytes).`);
