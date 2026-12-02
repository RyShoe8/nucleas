'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * An email's HTML, shown in a frame that cannot run scripts, load anything from the web or navigate away.
 * (The server already sanitized it and removed remote images; this is the second wall.)
 */
export default function MessageBody({ html, text }: { html: string; text: string }) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(120);

    useEffect(() => {
        const el = frame.current;
        if (!el || !html) return;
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
    }, [html]);

    if (!html) return <pre className="whitespace-pre-wrap break-words text-base leading-relaxed font-sans text-text-primary">{text || '(no content)'}</pre>;

    // Email often has its own white tables or white text. Normalize both sides of that pair
    // in this isolated reading surface; keep the existing script/network sandbox intact.
    const doc = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'"><style>html{background:#fff;color-scheme:light;overflow:hidden}body{display:flow-root;height:auto;min-height:0;margin:0;padding:16px;box-sizing:border-box;font:16px/1.6 -apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere}body,body *{color:#17251e!important;background-color:#fff!important;background-image:none!important;text-shadow:none!important}body a,body a *{color:#116438!important;text-decoration:underline}img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #788e80}</style></head><body>${html}</body></html>`;
    return <iframe ref={frame} title="Message" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} scrolling="no" style={{ height }} className="block w-full border-0 bg-transparent" />;
}
