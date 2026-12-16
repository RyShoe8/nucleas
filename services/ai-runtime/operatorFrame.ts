import type { FormPage } from './publicSubmission';
import type { FormObservation } from '../../src/lib/submissions/formAgent';
import { canInspect, digest } from '../../src/lib/operator/controller';

// Reconstruct the cropped layout from geometry instead of shipping raw pixels.
// No form values, CSS content, page strings, cookies or image URLs cross this boundary.
export async function operatorFrame(page:FormPage,o:FormObservation) {
    if (!canInspect(o) || page.url()!==o.url) return null;
    const controls=o.forms.flatMap((f,i)=>f.fields.map((x,j)=>({
        selector:x.selector, id:i+'-'+j,
        type:['text','combobox','select','checkbox','radio','url','textarea','file','email','tel','number','date','time','richtext'].includes(x.type)?x.type:'field',
        required:x.required, done:!!(x.checked||x.filled||x.selected)
    }))).slice(0,40);
    if (!controls.length) return null;
    const boxes=await page.evaluate<{x:number;y:number;w:number;h:number;i:number}[]>(`(() => {
        if(document.querySelector('input[type=password],input[autocomplete=one-time-code],iframe[src*=captcha],.g-recaptcha,.h-captcha,.cf-turnstile'))return [];
        const selectors=${JSON.stringify(controls.map(c=>c.selector))};
        return selectors.flatMap((s,i)=>{
            const el=document.querySelector(s);
            if(!el || el.readOnly || el.disabled || getComputedStyle(el).visibility==='hidden')return [];
            const r=el.getBoundingClientRect();
            if(r.width<4 || r.height<4 || el.closest('[inert],[aria-hidden=true]'))return [];
            return [{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),i}];
        });
    })()`);
    if(!boxes.length || boxes.length>40 || boxes.some(b=>!controls[b.i]||![b.x,b.y,b.w,b.h].every(n=>Number.isInteger(n)&&Math.abs(n)<50000)))return null;
    const left=Math.min(...boxes.map(b=>b.x)), top=Math.min(...boxes.map(b=>b.y));
    const scale=Math.min(1,920/(Math.max(...boxes.map(b=>b.x+b.w))-left),1100/(Math.max(...boxes.map(b=>b.y+b.h))-top));
    const shapes=boxes.map(b=>{
        const c=controls[b.i], x=Math.round((b.x-left)*scale)+8, y=Math.round((b.y-top)*scale)+8;
        return '<rect x="'+x+'" y="'+y+'" width="'+Math.max(14,b.w*scale)+'" height="'+Math.max(14,b.h*scale)+'" stroke="#304255" fill="'+(c.done?'#ceefe0':'#f4f7fa')+'"/><text x="'+(x+2)+'" y="'+(y+13)+'" font-size="12">'+c.id+' '+c.type+(c.required?' *':'')+'</text>';
    });
    const height=Math.ceil(Math.max(...boxes.map(b=>b.y+b.h-top))*scale)+24;
    const {default:sharp}=await import('sharp');
    const png=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="'+height+'"><rect width="100%" height="100%" fill="white"/>'+shapes.join('')+'</svg>')).png().toBuffer();
    return {image:'data:image/png;base64,'+png.toString('base64'), fingerprint:digest([page.url(),controls,boxes]),
        targets:boxes.map(b=>controls[b.i]).filter(c=>c.required&&!c.done).map(c=>c.id)};
}
