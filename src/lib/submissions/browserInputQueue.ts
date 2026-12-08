import type {z} from 'zod';
import type {humanInputSchema} from './humanInput';
export type BrowserInput=z.infer<typeof humanInputSchema>;
export type BrowserCommand={action:'frame'|'input'|'resume'|'close';input?:BrowserInput};
type Pending={command:BrowserCommand;done:((ok:boolean)=>void)[]};

/** Serialize interactions, batching adjacent text without crossing clicks or navigation keys.
 * Failed writes are never retried: the remote page may already have received them. */
export function createBrowserInputQueue(execute:(command:BrowserCommand)=>Promise<void>,onBusy:(busy:boolean)=>void){
    let active=false,disposed=false,tokens=6,lastRefill=Date.now(),timer:ReturnType<typeof setTimeout>|undefined;
    const pending:Pending[]=[];
    async function pump(){
        timer=undefined;if(active||disposed)return;
        // Allow responsive bursts, then replenish at 100/minute (API limit: 120).
        const now=Date.now();tokens=Math.min(6,tokens+(now-lastRefill)/600);lastRefill=now;
        const wait=Math.ceil((1-tokens)*600);
        if(pending.length&&wait>0){timer=setTimeout(()=>void pump(),wait);return;}
        const item=pending.shift();if(!item){onBusy(false);return;}
        active=true;tokens-=1;let ok=false;
        try{await execute(item.command);ok=!disposed;}catch{/* The caller displays the error; no automatic retry. */}
        item.done.forEach(done=>done(ok));active=false;
        if(!ok)pending.splice(0).forEach(p=>p.done.forEach(done=>done(false)));
        if(!disposed){if(pending.length)void pump();else onBusy(false);}
    }
    return {
        get busy(){return active||pending.length>0;},
        enqueue(command:BrowserCommand):Promise<boolean>{
            if(disposed||(command.action==='frame'&&(active||pending.length>0)))return Promise.resolve(false);
            onBusy(true);
            return new Promise(resolve=>{
                const last=pending.at(-1),input=command.input;
                if(input?.type==='text'&&last?.command.input?.type==='text'&&last.command.input.text.length+input.text.length<=1000){last.command.input.text+=input.text;last.done.push(resolve);}
                else if(input?.type==='scroll'&&last?.command.input?.type==='scroll'&&input.x===last.command.input.x&&input.y===last.command.input.y&&Math.sign(input.deltaY)===Math.sign(last.command.input.deltaY)&&Math.abs(input.deltaY+last.command.input.deltaY)<=2000){last.command.input.deltaY+=input.deltaY;last.done.push(resolve);}
                else pending.push({command,done:[resolve]});
                if(!active&&!timer)timer=setTimeout(()=>void pump(),60);
            });
        },
        dispose(){disposed=true;if(timer)clearTimeout(timer);pending.splice(0).forEach(p=>p.done.forEach(done=>done(false)));},
    };
}

export function browserKey(event:{key:string;ctrlKey:boolean;metaKey:boolean;altKey:boolean;shiftKey:boolean;isComposing?:boolean}):BrowserInput|null{
    if(event.isComposing)return null;
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a')return {type:'key',key:'Control+a'};
    if(event.ctrlKey||event.metaKey||event.altKey)return null;
    // Shift+Tab needs worker support; leave it as local focus navigation for now.
    if(event.key==='Tab'&&event.shiftKey)return null;
    if(['Tab','Enter','Backspace','Delete','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(event.key))return {type:'key',key:event.key as Extract<BrowserInput,{type:'key'}>['key']};
    if(Array.from(event.key).length===1)return {type:'text',text:event.key};
    return null;
}
export function browserTextChunks(text:string){
    const chunks:string[]=[];let chunk='';
    for(const char of text){if(chunk.length+char.length>1000){chunks.push(chunk);chunk='';}chunk+=char;}
    if(chunk)chunks.push(chunk);return chunks;
}
