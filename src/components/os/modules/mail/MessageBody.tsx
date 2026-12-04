'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/** Sanitized sender HTML. Images load by default; scripts, forms, frames and remote stylesheets stay blocked. */
export default function MessageBody({ html, text, messageId, attachments = [] }: { html: string; text: string; messageId?:string; attachments?: {attachmentId:string;contentId?:string;mimeType:string;size:number}[] }) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(120);

    const [inlineImages,setInlineImages]=useState<{key:string;images:Record<string,string>}>({key:'',images:{}});
    const imageKey=JSON.stringify(attachments.filter(a=>a.contentId && /image\/(png|jpeg|gif|webp|avif)$/i.test(a.mimeType) && a.size<=5_000_000).slice(0,20));
    useEffect(()=>{
        const controller=new AbortController(),urls:string[]=[];let cancelled=false,total=0;
        if(messageId)void (async()=>{
            const found:Record<string,string>={};
            for(const a of JSON.parse(imageKey) as typeof attachments){
                if(cancelled)break;
                try{
                    const res=await fetch(`/api/os/mail/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(a.attachmentId)}`,{signal:controller.signal});
                    if(!res.ok)continue;
                    const data=await res.blob();if(cancelled)break;total+=data.size;if(total>20_000_000)break;
                    const url=URL.createObjectURL(new Blob([data],{type:a.mimeType}));urls.push(url);found[a.contentId!]=url;
                }catch{if(cancelled)break;}
            }
            if(!cancelled)setInlineImages({key:messageId+imageKey,images:found});
        })();
        return ()=>{cancelled=true;controller.abort();urls.forEach(url=>URL.revokeObjectURL(url));};
    },[messageId,imageKey]);
    const renderedHtml=useMemo(()=>{
        if(typeof DOMParser==='undefined')return html;
        const doc=new DOMParser().parseFromString(html,'text/html');
        doc.querySelectorAll('img[src^="cid:"]').forEach(img=>{
            const cid=img.getAttribute('src')!.slice(4);const src=inlineImages.key===messageId+imageKey?inlineImages.images[cid]:undefined;if(src)img.setAttribute('src',src);else img.removeAttribute('src');
        });
        return doc.head.innerHTML+doc.body.innerHTML;
    },[html,inlineImages,messageId,imageKey]);

    useEffect(() => {
        const el = frame.current;
        if (!el || !renderedHtml) return;
        let observer: ResizeObserver | undefined;
        const measure = () => {
            const body = el.contentDocument?.body;
            if (body) setHeight(Math.max(60, Math.ceil(body.getBoundingClientRect().height)));
        };
        const observe = () => {
            observer?.disconnect();
            const body = el.contentDocument?.body;
            if (!body) return;
            observer = new ResizeObserver(measure);
            observer.observe(body);
            measure();
        };
        el.addEventListener('load', observe);
        observe();
        return () => {
            el.removeEventListener('load', observe);
            observer?.disconnect();
        };
    }, [renderedHtml]);

    if (!html) return <pre className="whitespace-pre-wrap break-words text-base leading-relaxed font-sans text-text-primary">{text || '(no content)'}</pre>;

    // Preserve sanitized sender formatting inside the existing script/network sandbox.
    const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: https: http:; style-src 'unsafe-inline'"><style>html{background:#fff;color-scheme:light;overflow:hidden}body{display:flow-root;height:auto;min-height:0;margin:0;padding:16px;box-sizing:border-box;font:16px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere}body{color:#17251e;background:#fff}a{color:#116438;text-decoration:underline}*{animation:none!important;transition:none!important}img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #788e80}</style></head><body>${renderedHtml}</body></html>`;
    return <iframe ref={frame} title="Message" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} scrolling="no" style={{ height }} className="block w-full border-0 bg-transparent" />;
}
