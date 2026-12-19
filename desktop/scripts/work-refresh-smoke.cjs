// Run with desktop/node_modules/.bin/electron desktop/scripts/work-refresh-smoke.cjs
// Exercise WorkDetail's actual sibling reconciliation and the post editor, offline.
const { app, BrowserWindow } = require('electron');
const { build } = require('esbuild');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../..');
const profile = path.join(root, 'tmp/work-refresh-profile');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);

const fixture = `
  import {createRoot} from 'react-dom/client';
  import {observeAction} from '@/lib/voice/actionReceipt';
  window.activate=el=>observeAction(()=>el.click());
  import {runSurfaceAction} from '@/lib/voice/desktopActions';
  window.command=t=>runSurfaceAction(t,{moduleId:'work'});
  import WorkDetail from '@/components/os/modules/workspace/WorkDetail';
  window.nucleasDesktop = { operator: {} };
  const post = { id:'post', platform:'reddit', status:'ready', itemTitle:'Game', title:'Title', body:'Original', assets:[] };
  const job = { id:'job', teamRole:'marketing', runs:[], publishing:{ready:[post],recent:[]} };
  window.writes = [];
  window.fetch = async (_, options) => {
    if (options.method === 'POST') {
      const data = JSON.parse(options.body);
      window.writes.push(data.action);
      if(data.action === 'edit_post') Object.assign(post, {title:data.title, body:data.body});
    }
    job.version = (job.version ?? -1) + 1; return Response.json({job});
  };
  createRoot(document.body).render(<WorkDetail jobId="job" deliveryId="post"/>);
`;

async function run() {
  const mocks = {
    '../jobs/WorkPanel': `
      import DeliveryStepper from '@/components/os/modules/jobs/publishing/DeliveryStepper';
      export default function Panel({ job, onChange }) {
        return <section data-version={job.version}><DeliveryStepper job={job} onChange={onChange}/></section>;
      }`,
    '../jobs/JobPrimitives': 'export const jobIsBusy=()=>false, workHeading=()=>""',
    'next/dynamic': 'export default () => () => null',
    '../DesktopOperator': 'export default () => null',
    '@/hooks/os/useWindowManager': 'export const useWindowManager=()=>({})',
    '@/components/os/errors/ErrorMessage': 'export default () => null',
    '../FixErrorButton': 'export default () => null',
  };
  const bundle = await build({
    stdin: { contents:fixture, resolveDir:root, loader:'tsx' }, bundle:true, write:false, jsx:'automatic',outfile:'offline.js',loader:{'.css':'local-css'},
    plugins:[{name:'offline', setup(b) {
      b.onResolve({filter:/.*/}, a => Object.hasOwn(mocks,a.path) ? { path:a.path, namespace:'mock' } : undefined);
      b.onLoad({filter:/.*/,namespace:'mock'}, a => ({ contents:mocks[a.path],resolveDir:root,loader:'tsx' }));
    }}],
  });
  await app.whenReady();
  const win = new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  await win.loadURL('data:text/html,<body></body>');
  await win.webContents.executeJavaScript(bundle.outputFiles[0].text);
  await win.webContents.executeJavaScript(`(async()=>{
    const waitFor = async (condition, message) => {
      for (let i=0;i<100;i++) {
        if (condition()) return;
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      throw Error(message);
    };
    const button = label => [...document.querySelectorAll('button')].find(b=>b.innerText===label);
    await waitFor(()=>button('Edit') && document.querySelector('details'), 'Desktop controls missing');
    button('Edit').click();
    await waitFor(()=>document.querySelector('textarea'), 'Edit did not open');
    const field = document.querySelector('textarea');
    const edited=await window.command('replace Original with Revised');
    if(!edited?.success || field.value!=='Revised' || window.writes.length)throw Error('Voice edit failed or wrote before approval');
    const undone=await window.command('undo');
    if(!undone?.success || field.value!=='Original' || window.writes.length)throw Error('Voice undo did not restore the original');
    const type = (field, value) => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value);
      field.dispatchEvent(new Event('input',{bubbles:true}));
      field.blur();
    };
    type(field, 'First draft');
    for(let i=1;i<=6;i++) {
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(()=>document.querySelector('section[data-version="'+i+'"]'), 'Refresh did not finish');
      if(document.querySelectorAll('[data-delivery-id]').length!==1 || document.querySelector('textarea')!==field)
        throw Error('Refresh duplicated or replaced the editor');
    }
    type(field, 'Discard');
    button('Cancel').click();
    await waitFor(()=>button('Edit') && !document.querySelector('textarea'), 'Cancel failed');
    button('Edit').click();
    await waitFor(()=>document.querySelector('textarea')?.value==='Original','Cancel did not discard draft');
    const next = document.querySelector('textarea');
    type(next, 'Saved draft');
    const receipt=await window.activate(button('Save'));
    if(!receipt?.success||receipt.message!=='Changes saved.')throw Error('Missing save receipt');
    await waitFor(()=>document.body.innerText.includes('Changes saved') && document.body.innerText.includes('Saved draft'),'Save failed');
    const draft=document.createElement('textarea');
    draft.dataset.voiceDraft='one';
    document.body.appendChild(draft);
    draft.value='Write better copy';
    draft.focus();
    if(!(await window.command('replace better with clearer'))?.success||draft.value!=='Write clearer copy')throw Error('Shared draft editing failed');
    draft.dataset.voiceDraft='two';
    if((await window.command('undo'))?.success||draft.value!=='Write clearer copy')throw Error('Undo crossed conversations');
    draft.remove();
    if(window.writes.join()!=='edit_post') throw Error('Unexpected writes');
  })()`);
  win.destroy();
}
run().then(()=>app.exit(0),error=>{ console.error(error); app.exit(1); });
