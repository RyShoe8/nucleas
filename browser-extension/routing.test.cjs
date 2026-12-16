const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('signed-in browser gets first choice and only untouched automatic handoffs can switch to remote', {skip:!process.env.TEST_CHROME_PATH},async()=>{
  const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../services/ai-runtime')]}));
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROME_PATH});
  try{
    for(const mode of ['installed','absent','fill','lost']){
      const page=await browser.newPage(),events=[];
      await page.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.pathname==='/api/public/browser-fill'){
          const {event}=route.request().postDataJSON();
          events.push(event||'local');
          if(mode==='lost')return route.abort();
          return route.fulfill({json:event?{queued:true}:{execute:true}});
        }
        const name=path.basename(url.pathname);
        if(!['launch.js','index.html','style.css'].includes(name))return route.abort();
        return route.fulfill({path:path.resolve(__dirname,'../public/desktop/form-fill',name)});
      });
      if(mode==='installed'||mode==='lost')await page.addInitScript(()=>{
        window.addEventListener('message',e=>{
          if(e.data?.type==='nucleas-fill-ping')window.postMessage({type:'nucleas-fill-ready',execution:true},location.origin);
          if(e.data?.type==='nucleas-fill-open')window.postMessage({type:'nucleas-fill-result',requestId:e.data.requestId},location.origin);
        });
      });
      await page.clock.install();
      await page.goto('https://nucleas.app/desktop/form-fill/index.html'+(mode==='fill'?'':'?auto=1')+'#'+'a'.repeat(64));
      if(mode==='installed')await page.getByText(/working in the directory tab/).waitFor();
      if(mode==='lost')await page.locator('#retry').waitFor();
      await page.clock.fastForward(5000);
      if(mode==='absent')await page.getByText(/Queued with the remote worker/).waitFor();
      assert.deepEqual(events,mode==='fill'?[]:mode==='absent'?['extension_absent']:['local']);
      await page.close();
    }
  }finally{await browser.close();}
});
