import { openPage, type Options } from './adminForms';
import type { FormPage } from './publicSubmission';
import { submissionAsset } from './submissionAsset';
import type { PublicSubmissionInput } from '../../src/lib/submissions/publicForm';

type SafeUrl = (url: string) => Promise<boolean>;
type Image = Awaited<ReturnType<typeof submissionAsset>>;

// Never photograph a retained session. A fallback is a fresh, anonymous view of
// the verified company origin, without path, query parameters or directory cookies.
export async function listingImage(input: PublicSubmissionInput, safe: SafeUrl, options: Pick<Options,'allowInsecure'|'executablePath'>): Promise<Image> {
    const sources = [...new Set(input.fields.filter(f => /screen[ _-]?shot/i.test(f.label) && /^https:\/\//i.test(f.value)).map(f => f.value))];
    if (sources.length > 1) throw Error('Several screenshots match. Choose one before uploading.');
    if (sources.length) return submissionAsset(sources[0], safe, 'image/png,image/jpeg', fetch, true);
    const home = new URL('/', input.targetUrl);
    if (!await safe(home.href)) throw Error('The company homepage could not be verified.');
    return openPage({ url:home.href, baseUrl:home.origin, cookies:[] }, {
        allowInsecure:options.allowInsecure, executablePath:options.executablePath,
        requestPolicy:async (url, method) => ['GET','HEAD'].includes(method) && await safe(url),
    }, false, async (page, _origin, response) => {
        const usable = await page.evaluate<boolean>(`(() => {
            const text = document.body?.innerText.trim() || '';
            return text.length >= 150 && !document.querySelector('input[type=password],iframe[src*="captcha"],.cf-turnstile')
              && !/access denied|just a moment|verify (you are|you're) human|security check|page not found|service unavailable/i.test(document.title+' '+text.slice(0,300));
        })()`);
        if (!response || response.status !== 200 || !usable || new URL(page.url()).origin !== home.origin)
            throw Error('The public homepage did not produce a usable screenshot.');
        // Exclude floating cookie notices only in this capture. Never select consent.
        await page.evaluate(`(() => {
            for (const button of document.querySelectorAll('button,[role=button]')) {
                if(!/^(decline all|reject all|accept all( cookies)?)$/i.test(button.innerText?.trim())) continue;
                for(let el=button.parentElement;el&&el!==document.body;el=el.parentElement){
                    if(getComputedStyle(el).position!=='fixed' || !/cookies?|privacy preferences/i.test(el.innerText))continue;
                    if(el.getBoundingClientRect().width*el.getBoundingClientRect().height<innerWidth*innerHeight*.6)
                        el.setAttribute('data-listing-cookie-notice','');
                    break;
                }
            }
        })()`);
        const buffer = await page.screenshot({type:'jpeg',quality:90,fullPage:false,style:'[data-listing-cookie-notice]{display:none!important}'});
        if (buffer.length > 3_000_000) throw Error('The homepage screenshot is too large.');
        return {name:'platform-screenshot.jpg',mimeType:'image/jpeg',buffer};
    });
}

// Dropzone places its input outside the form. Use only the live instance tied
// to the visible screenshot slot, never an arbitrary hidden file input.
export async function screenshotSlot(page:FormPage, selector:string) {
    return page.evaluate<{url:string;done:boolean;busy:boolean;accept:string;limit:number}|null>(`(() => {
        const form=document.querySelector(${JSON.stringify(selector)});
        const slots=[...(form?.querySelectorAll('.dropzone')||[])].filter(el=>el.getClientRects().length &&
            getComputedStyle(el).visibility!=='hidden' && /screen[ -]?shot/i.test(el.textContent));
        if(slots.length!==1)return null;
        const zone=slots[0], dz=zone.dropzone, config=dz?.options;
        if(!config || typeof config.url!=='string' || config.chunking || config.uploadMultiple ||
            String(config.method||'post').toLowerCase()!=='post')return null;
        const control=dz.hiddenFileInput;
        if(control?.type!=='file'||control.disabled||!control.isConnected)return null;
        document.querySelectorAll('[data-nucleas-shot]').forEach(el=>el.removeAttribute('data-nucleas-shot'));
        control.setAttribute('data-nucleas-shot','');
        const files=dz.files||[];
        const holder=form.querySelector('input[type=hidden][name*=screenshot i]');
        return {url:new URL(config.url,location.href).href,
            done:files.some(file=>file.status==='success') && (!holder||!!holder.value.trim()),
            busy:!!files.length||!!holder?.value,accept:control.accept||config.acceptedFiles||'',limit:Number(config.maxFilesize)||0};
    })()`);
}

export class ScreenshotUpload {
    private pending?: {url:string; name:string; sent:boolean; status?:number};
    private attempted = false;
    allow(url:string, body?:string) {
        const pending=this.pending;
        if (!pending || pending.sent || pending.url!==url || !body?.includes('filename="'+pending.name+'"') ||
            (body.match(/Content-Disposition: form-data;/gi)||[]).length!==1) return false;
        pending.sent=true;
        return true;
    }
    response(url:string,status:number) {
        if(this.pending?.sent && this.pending.url===url)this.pending.status=status;
    }
    async attach(page:FormPage, selector:string, input:PublicSubmissionInput, safe:SafeUrl, options:Pick<Options,'allowInsecure'|'executablePath'>) {
        const slot=await screenshotSlot(page,selector);
        if(!slot)return false;
        const endpoint=new URL(slot.url);
        if(endpoint.origin!==new URL(input.url).origin || !/upload|screenshot|images?\b/i.test(endpoint.pathname) ||
            /submit|publish|checkout|payment|delete/i.test(endpoint.pathname) || !await safe(slot.url)) return false;
        if(slot.done)return true;
        if(slot.busy || this.attempted)throw Error('The screenshot upload is unconfirmed. Check its preview before retrying.');
        this.attempted=true;
        const image=await listingImage(input,safe,options);
        const fresh=await screenshotSlot(page,selector);
        if(!fresh || fresh.busy || fresh.url!==slot.url || (fresh.limit && image.buffer.length>fresh.limit*1024*1024) ||
            (fresh.accept && !fresh.accept.split(',').some(part=>['image/*',image.mimeType,'.'+image.name.split('.').pop(),...(image.mimeType==='image/jpeg'?['.jpeg']:[])].includes(part.trim().toLowerCase()))))
            throw Error('The screenshot does not match the current upload control.');
        const pending:NonNullable<ScreenshotUpload['pending']>={url:slot.url,name:image.name,sent:false};
        this.pending=pending;
        try {
            await page.locator('[data-nucleas-shot]').setInputFiles(image,{timeout:5000});
            for(let i=0;i<60;i++){
                await page.waitForTimeout(200);
                if(pending.status && pending.status>=400)break;
                if(pending.status && pending.status>=200 && pending.status<300 && (await screenshotSlot(page,selector))?.done)return true;
            }
            throw Error('The site did not confirm the screenshot upload. Check the upload preview.');
        } finally {this.pending=undefined;}
    }
}
