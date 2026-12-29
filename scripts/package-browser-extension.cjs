const fs=require('node:fs'),path=require('node:path');
const {zipSync}=require('fflate');
const root=path.resolve(__dirname,'..');
const files=['manifest.json','worker.js','packet.js','bridge.js','fill.js','panel.html','panel.css','panel.js','README.md','icon.png'];
// Keep the reviewed package identical on Windows and Linux. ZIP timestamps
// use local calendar fields, and Git can check out text with CRLF endings.
const contents=Object.fromEntries(files.map(file=>{
  const raw=fs.readFileSync(path.join(root,'browser-extension',file));
  const content=file.endsWith('.png')?raw:Buffer.from(raw.toString('utf8').replace(/\r\n/g,'\n'));
  return [file,[content,{mtime:new Date(2026,0,1)}]];
}));
const zip=zipSync(contents,{level:9});
fs.mkdirSync(path.join(root,'public/desktop/form-fill'),{recursive:true});
fs.writeFileSync(path.join(root,'public/desktop/form-fill/extension.zip'),zip);
console.log(`Packaged ${files.length} extension files (${zip.length} bytes).`);
