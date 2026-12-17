import type { PublicSubmissionInput } from '../../src/lib/submissions/publicForm';
import { imagePurpose } from '../../src/lib/submissions/publicForm';
import type { Options } from './adminForms';
import type { FormPage } from './publicSubmission';
import { listingImage } from './listingUpload';
import { submissionAsset } from './submissionAsset';

type Slot = { kind:'logo'|'screenshot'; selector:string; count:number; minimum:number; side:number; accept:string; multiple:boolean };

// Some directories create a fresh, unnamed file input after every preview. Only
// consider inputs backed by a visible, explicitly labelled image widget.
export function inspectGallery(page: FormPage, selector: string) {
    return page.evaluate<Slot[]>(String.raw`(() => {
        const form = document.querySelector(${JSON.stringify(selector)});
        if (!form || !form.getClientRects().length) return [];
        const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
        const slots = [];
        for (const el of form.querySelectorAll('input[type=file]:not(:disabled)')) {
            const group = el.closest('.form-group,fieldset,[role=group],.field,.form-field');
            if (!group || !visible(group) || !form.contains(group) || el.closest('.dropzone')) continue;
            const caption = group.querySelector('label,legend');
            if (!caption || !visible(caption)) continue;
            const label = caption.innerText.trim();
            const kind = /^(?:company |product |resource )?logo\b/i.test(label) ? 'logo'
              : /^(?:screenshots?|(?:product|resource|platform|website|app) (?:images|screenshots))\b/i.test(label) ? 'screenshot' : '';
            if (!kind || !/image|\.png|\.jpe?g/i.test(el.accept) || group.querySelectorAll('input[type=file]').length!==1) continue;
            if (!visible(el) && ![...group.querySelectorAll('button,[role=button],label[for], [class*=upload], [class*=drop]')].some(visible)) continue;
            const text = group.innerText;
            const dims = text.match(/(?:max(?:imum)?(?: size)?[: ]*)?(\d{2,4})\s*[x×]\s*(\d{2,4})\s*px/i);
            const minimum = Number(text.match(/(?:minimum(?: of)?|at least|min\.?)\s*:?\s*(\d+)/i)?.[1] || 1);
            const count = Math.max(el.files.length, [...group.querySelectorAll('img[src]')].filter(img=>visible(img)&&img.naturalWidth>0&&!/placeholder/i.test(img.src)).length);
            const id = String(slots.length);
            el.setAttribute('data-listing-image',id);
            slots.push({kind, count, minimum:kind==='logo'?1:minimum, multiple:el.multiple,
              side:dims?Math.min(Number(dims[1]),Number(dims[2])):0,accept:el.accept,selector:${JSON.stringify(selector)}+' [data-listing-image="'+id+'"]'});
        }
        return slots;
    })()`);
}

export async function fillGallery(page:FormPage, selector:string, input:PublicSubmissionInput,
    safe:(url:string)=>Promise<boolean>, options:Pick<Options,'allowInsecure'|'executablePath'>) {
    const approved = (purpose:string) => [...new Set(input.fields.filter(f=>imagePurpose(f.label)===purpose && /^https:\/\//i.test(f.value)).map(f=>f.value))];
    const initial = await inspectGallery(page,selector);
    const verified:string[] = [];
    for (const kind of ['logo','screenshot'] as const) {
        const matching = initial.filter(slot=>slot.kind===kind);
        if (matching.length!==1) continue;
        const original = matching[0];
        const sources = approved(kind);
        let count = original.count;
        if (count>=original.minimum) { verified.push(kind+' already present'); continue; }
        if (count || original.minimum>3 || (kind==='logo' && sources.length!==1)) continue;
        const images: Awaited<ReturnType<typeof submissionAsset>>[] = [];
        for (let index=0; index<original.minimum; index++) {
            const wide = kind==='screenshot';
            const image = sources[index] ? await submissionAsset(sources[index],safe,original.accept,fetch,wide,original.side || undefined)
              : wide && index===sources.length && /image\/(?:jpeg|\*)|\.jpe?g/i.test(original.accept)
                ? await listingImage({...input, fields:[]},safe,options) : null;
            if (!image || images.some(existing=>existing.buffer.equals(image.buffer))) break;
            images.push({...image, name:image.name.replace(/\./,'-'+(index+1)+'.')});
        }
        if (images.length!==original.minimum) continue;
        while(count<images.length) {
            const slot = (await inspectGallery(page,selector)).find(s=>s.kind===kind);
            if (!slot || slot.count!==count || slot.accept!==original.accept || slot.multiple!==original.multiple ||
                slot.minimum!==original.minimum || slot.side!==original.side || new URL(page.url()).origin!==new URL(input.url).origin) break;
            const control = page.locator(slot.selector);
            if (await control.count()!==1) break;
            const expected = slot.multiple ? images.length : count+1;
            await control.setInputFiles(slot.multiple ? images : images[count],{timeout:5000});
            // Let asynchronous decoders reject invalid dimensions or rebuild their input.
            for(let tick=0;tick<12;tick++){
                await page.waitForTimeout(200);
                const observed = (await inspectGallery(page,selector)).find(s=>s.kind===kind);
                if(observed?.count===expected){ count=expected; break; }
            }
            if(count!==expected) break;
        }
        if(count===original.minimum) verified.push(count+' '+kind+(count>1?'s':'')+' selected');
    }
    return verified;
}
