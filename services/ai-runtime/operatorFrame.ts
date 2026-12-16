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
    const boxes=await page.evaluate<{x:number;y:number;w:number;h:number;i:number;invalid:boolean;focus:boolean;covered:boolean;disabled:boolean;modal:boolean}[]>(`(() => {
        if(document.querySelector('input[type=password],input[autocomplete=one-time-code],iframe[src*=captcha],.g-recaptcha,.h-captcha,.cf-turnstile'))return [];
        const selectors=${JSON.stringify(controls.map(c=>c.selector))};
        const modal=[...document.querySelectorAll('dialog[open],[aria-modal=true]')].filter(el=>el.getClientRects().length).pop();
        return selectors.flatMap((s,i)=>{
            const el=document.querySelector(s);
            if(!el || getComputedStyle(el).visibility==='hidden'|| getComputedStyle(el).opacity==='0')return [];
            const r=el.getBoundingClientRect();
            if(r.width<4 || r.height<4 || el.closest('[inert],[aria-hidden=true]'))return [];
            const x=r.left+r.width/2,y=r.top+r.height/2;
            const front=x>=0&&y>=0&&x<innerWidth&&y<innerHeight?document.elementFromPoint(x,y):null;
            const covered=!!((modal&&!modal.contains(el))||(front&&front!==el&&!el.contains(front)&&!front.contains(el)&&front.control!==el));
            return [{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height),i,
                invalid:el.getAttribute('aria-invalid')==='true',focus:document.activeElement===el,
                covered,disabled:!!(el.disabled||el.readOnly||el.getAttribute('aria-disabled')==='true'),modal:!!modal&&modal.contains(el)}];
        });
    })()`);
    if(!boxes.length || boxes.length>40 || boxes.some(b=>!controls[b.i]||![b.x,b.y,b.w,b.h].every(n=>Number.isInteger(n)&&Math.abs(n)<50000)))return null;
    const left=Math.min(...boxes.map(b=>b.x)), top=Math.min(...boxes.map(b=>b.y));
    const scale=Math.min(1,920/(Math.max(...boxes.map(b=>b.x+b.w))-left),1100/(Math.max(...boxes.map(b=>b.y+b.h))-top));
    const shapes=boxes.map(b=>{
        const c=controls[b.i], x=Math.round((b.x-left)*scale)+8, y=Math.round((b.y-top)*scale)+8;
        const status=b.covered?'covered':b.disabled?'disabled':b.invalid?'error':b.focus?'focused':b.modal?'dialog':'';
        return '<rect x="'+x+'" y="'+y+'" width="'+Math.max(14,b.w*scale)+'" height="'+Math.max(14,b.h*scale)+'" stroke="#304255" fill="'+(b.covered||b.disabled?'#b4bcc6':b.invalid?'#ffd5b8':c.done?'#ceefe0':'#f4f7fa')+'"/><text x="'+(x+2)+'" y="'+(y+13)+'" font-size="12">'+c.id+' '+c.type+(c.required?' *':'')+' '+status+'</text>';
    });
    const height=Math.ceil(Math.max(...boxes.map(b=>b.y+b.h-top))*scale)+24;
    const {default:sharp}=await import('sharp');
    const png=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="'+height+'"><rect width="100%" height="100%" fill="white"/>'+shapes.join('')+'</svg>')).png().toBuffer();
    const ordered=boxes.filter(b=>!b.covered&&!b.disabled).sort((a,b)=>Number(b.invalid)-Number(a.invalid)||Number(b.modal)-Number(a.modal)||a.y-b.y||a.x-b.x||a.i-b.i);
    return {regions:ordered.map(b=>({id:controls[b.i].id,x:Math.round((b.x-left)*scale),y:Math.round((b.y-top)*scale),
        w:Math.round(b.w*scale),h:Math.round(b.h*scale),invalid:b.invalid,modal:b.modal})),layoutKey:digest([controls.map(({id,type,required,done})=>[id,type,required,done]),boxes.map(b=>[b.i,Math.round((b.x-left)/12),Math.round((b.y-top)/12),b.covered,b.disabled,b.invalid,b.modal])]),image:'data:image/png;base64,'+png.toString('base64'), fingerprint:digest([page.url(),controls,boxes]),
        targets:ordered.map(b=>controls[b.i]).filter(c=>c.required&&!c.done).map(c=>c.id)};
}
