export type ReceiptInspection = { links: { label: string; url: string }[]; entries: { label: string; text: string; url: string; editUrl?: string }[] };

/** Only resume an edit link observed inside this company's own draft row. */
export function matchingDraft(data: ReceiptInspection, companyName: string, origin: string) {
    const urls = new Set(data.entries.flatMap(entry => {
        if (!entry.editUrl || entry.label.trim().toLowerCase() !== companyName.trim().toLowerCase() || !/\bdraft\b/i.test(entry.text)) return [];
        try {
            const url = new URL(entry.editUrl);
            return url.origin === origin && !url.username && !url.password && !/delete|remove|logout|payment|checkout/i.test(url.href) ? [url.href] : [];
        } catch { return []; }
    }));
    return urls.size === 1 ? [...urls][0] : undefined;
}

/** Only observed same-site reading links; never account mutations or new submissions. */
export function safeReceiptLink(raw: string, origin: string): boolean {
    try {
        const url = new URL(raw);
        return url.origin === origin && !url.username && !url.password
            && !/logout|log-out|signout|sign-out|delete|remove|reset|password|unsubscribe|checkout|payment|billing|register|signup|submit|create|edit|add-new/i.test(url.pathname)
            && ![...url.searchParams.keys()].some(key => /action|nonce|token|delete|remove|logout/i.test(key));
    } catch { return false; }
}

/** Associate completion evidence with this exact company, not another listing on the dashboard. */
export function confirmedReceiptEntry(data: ReceiptInspection, companyName: string, targetUrl: string): string | null {
    const identity = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
    const targetHost = new URL(targetUrl).hostname.replace(/^www\./, '');
    for (const entry of data.entries) {
        let host = '';try { host = new URL(entry.url).hostname.replace(/^www\./, ''); } catch { continue; }
        if (host !== targetHost && identity(entry.label) !== identity(companyName)) continue;
        if (/\bdraft\b|\bnot\b|\brejected\b|\bdeclined\b|\bif\b|\bonce\b|\buntil\b/i.test(entry.text)) continue;
        const match = entry.text.match(/\b(?:pending|awaiting) (?:approval|review|moderation)\b|\b(?:status\s*:\s*)?(?:published|approved)\b|\b(?:listing|submission|community) (?:was |is |has been )?(?:successfully )?(?:submitted|received)\b/i);
        if (match) return `${entry.label}: ${match[0]}`;
    }
    return null;
}

/** Bounded visible listing/account evidence. Hidden values and form input never leave the page. */
export const RECEIPT_INSPECTION_SCRIPT = String.raw`(() => {
    const visible=el=>!!el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
    const clean=text=>String(text||'').replace(/\s+/g,' ').trim();
    const anchors=[...document.querySelectorAll('a[href]')].filter(visible);
    const links=anchors.filter(a=>a.origin===location.origin).map(a=>({label:clean(a.innerText).slice(0,180),url:a.href})).filter(a=>a.label).slice(0,80);
    const entries=anchors.flatMap(a=>{
        const row=a.closest('tr,article,li,[role="row"],.listing,.community-card');
        if(!row||!visible(row))return [];
        const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
        const pieces=[];let node;
        while((node=walker.nextNode())){const parent=node.parentElement;if(parent&&visible(parent)&&!parent.closest('script,style,textarea,input,select'))pieces.push(clean(node.textContent));}
        const text=pieces.filter(Boolean).join(' ');if(text.length>2000)return [];
        const edits=[...row.querySelectorAll('a[href]')].filter(link=>visible(link)&&/^(?:edit|resume|continue)(?: (?:listing|draft|submission))?$/i.test(clean(link.innerText)));
        return [{label:clean(a.innerText).slice(0,180),url:a.href,text,...(edits.length===1?{editUrl:edits[0].href}:{})}];
    }).slice(0,80);
    return {links,entries};
})()`;
