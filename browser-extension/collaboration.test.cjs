const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('Escape in the assistant and real page edits cancel automatic navigation', {skip:!process.env.TEST_CHROME_PATH},async()=>{
  const {chromium}=require(require.resolve('playwright',{paths:[path.join(__dirname,'../services/ai-runtime')]}));
  const browser=await chromium.launch({executablePath:process.env.TEST_CHROME_PATH});
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<a href="/new">Submit a project</a><input id="editor"><form action="/send" method="post">Free listing<input name="website" type="url"><textarea name="pitch" required></textarea><button>Submit listing</button></form>'}));
    await page.goto('https://fixture.invalid/');
    await page.evaluate(()=>{
      window.events=[];
      window.chrome.runtime={sendMessage:async msg=>{window.events.push(msg);return {ok:true}}};
      const attach=Element.prototype.attachShadow;
      Element.prototype.attachShadow=function(){return attach.call(this,{mode:'open'})};
    });
    const source=fs.readFileSync(path.join(__dirname,'fill.js'),'utf8').replace('export function','function');
    await page.evaluate(source+'\nfillPrepared({url:location.href,title:"Test",fields:[{label:"Description",value:"Prepared text"},{label:"Website",value:"https://example.org/"}],target:"https://example.org/",execute:true})');
    await page.locator('#nucleas-form-assistant button').first().focus();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(950);
    assert.deepEqual(await page.evaluate(()=>window.events),[{type:'takeover',pause:true}]);
    await page.locator('#editor').click();
    await page.keyboard.type('My change');
    assert.equal(await page.locator('#editor').inputValue(),'My change');
    assert.equal(page.url(),'https://fixture.invalid/');
    await page.locator('textarea').click();
    const picker=page.locator('#nucleas-form-assistant select');
    await picker.focus({timeout:2500});
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('#nucleas-form-assistant button').last().click();
    await page.waitForFunction(()=>document.querySelector('textarea').value==='Prepared text',null,{timeout:2500});
    assert.equal(await page.locator('#editor').inputValue(),'My change');
    assert.equal(await page.evaluate(()=>window.events.some(e=>e.event==='reserve')),false);
  } finally {await browser.close()}
});
