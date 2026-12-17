import {expect,it,vi} from 'vitest';
import {existsSync} from 'node:fs';
import sharp from 'sharp';
import {fillGallery} from './listingGallery';
import {PUBLIC_FORMS_SCRIPT,type FormPage} from './publicSubmission';
import type {PublicForm} from '../../src/lib/submissions/publicForm';

const chrome = process.env.TEST_CHROME_PATH;
it.skipIf(!chrome || !existsSync(chrome))('selects a resized logo and two different screenshots across rebuilt hidden slots without submitting',async()=>{
    const {chromium}=await import(/* @vite-ignore */ 'playwright' as string);
    const browser=await chromium.launch({executablePath:chrome,headless:true});
    try {
        const page=await browser.newPage();
        const url='https://directory.example/submit';
        await page.route('**/*',(route:any)=>route.fulfill({contentType:'text/html',body:`
          <h1>Submit a resource</h1><form>
          <input type="url" name="url"><textarea name="description"></textarea>
          <div class="form-group"><label>Logo *</label><button type="button">Choose</button>
          <input type="file" hidden accept="image/*" required name="logo"><p>Max 128x128px</p></div>
          <div class="form-group"><label>Resource Images *</label><p>Upload images (minimum 2)</p>
          <div id="gallery"></div></div><button>Submit resource</button></form>
          <script>
            function slot(){
              const container=document.createElement('div');container.className='image-upload-slot';
              container.innerHTML='Add image<input type="file" hidden accept="image/*">';
              const file=container.querySelector('input');
              file.onchange=()=>{
                const preview=new Image();preview.src=URL.createObjectURL(file.files[0]);
                container.replaceChildren(preview);slot();
              };
              document.getElementById('gallery').append(container);
            }
            slot();
          </script>`}));
        await page.goto(url);
        const [form]=await page.evaluate(PUBLIC_FORMS_SCRIPT) as PublicForm[];
        const input={url,targetUrl:'https://company.example',companyName:'Company',description:'Product',fields:[
            {label:'Logo',value:'https://company.example/logo.png'},
            {label:'Platform screenshot',value:'https://company.example/a.png'},
            {label:'Platform screenshot 2',value:'https://company.example/b.png'},
        ]};
        vi.stubGlobal('fetch',async (url:string)=>new Response(new Uint8Array(await sharp({create:{width:540,height:300,channels:3,background:url.endsWith('a.png')?'blue':'red'}}).png().toBuffer())));
        const attach=()=>fillGallery(page as FormPage,form.selector,input,async()=>true,{});
        expect(await attach()).toEqual(['1 logo selected','2 screenshots selected']);
        expect(await page.evaluate(async()=>{const img=await createImageBitmap(document.querySelector<HTMLInputElement>('[name=logo]')!.files![0]);return img.width;})).toBe(128);
        expect(await attach()).toEqual(['logo already present','screenshot already present']);
        expect(await page.locator('#gallery img').count()).toBe(2);
    } finally {vi.unstubAllGlobals();await browser.close();}
},20000);
