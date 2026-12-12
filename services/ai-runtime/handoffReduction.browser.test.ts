import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { submitPublicListing } from './publicSubmission';
import type { FormDecision, FormObservation } from '../../src/lib/submissions/formAgent';

const chrome = process.env.TEST_CHROME_PATH;
let available = Boolean(chrome && fs.existsSync(chrome));
try { await import(/* @vite-ignore */ 'playwright' as string); } catch { available = false; }

/** Fixtures modelled on real directories: eBool's search-then-vanish category picker, tile-style plan pickers, invisible reCAPTCHA. */
describe.skipIf(!available)('fewer human handoffs', () => {
    let server: http.Server, base: string;
    const posts: { path: string; body: string }[] = [];
    const page = (body: string) => `<!doctype html><html><body><h1>Submit your product</h1>${body}</body></html>`;
    beforeAll(async () => {
        server = http.createServer((req, res) => {
            const path = new URL(req.url!, 'http://fixture').pathname;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            if (req.method === 'POST') {
                let body = ''; req.on('data', chunk => body += chunk);
                req.on('end', () => { posts.push({ path, body }); res.end(page('<p>Thank you for your submission.</p>')); });
                return;
            }
            const fields = '<label>Product name<input name="name" required></label><label>Website<input name="website" type="url" required></label>';
            if (path === '/gate' || path === '/projects') {
                res.end(page(path === '/gate' ? '<a href="/projects">My projects</a>' : '<nav><a href="/review">Submit project</a><a href="/billing">Billing</a></nav>'));
                return;
            }
            if (path === '/vanish') {
                // Typing shows options after a delay; picking one replaces the search box with the chosen value.
                res.end(page(`<form method="post" action="/done"><p>Free listing.</p>${fields}
                  <div id="cat"><label>Primary Category</label><div class="cat-control"><input id="search" role="combobox" aria-controls="list" placeholder="Search categories..." autocomplete="off"></div><ul id="list" role="listbox"></ul></div>
                  <input type="hidden" name="category" id="category"><button>Submit listing</button></form>
                  <script>
                  const list=document.getElementById('list');
                  document.getElementById('search').addEventListener('keyup',e=>{ // ignores programmatic fill: only real key events
                    const q=e.target.value.toLowerCase();list.innerHTML='';
                    setTimeout(()=>{for(const c of ['Gaming Software','Game Development','Sports Betting Tools'])if(q.length>2&&c.toLowerCase().includes(q.slice(0,4))){const li=document.createElement('li');li.setAttribute('role','option');li.textContent=c;li.onclick=()=>{document.getElementById('category').value=c;document.querySelector('#cat').innerHTML='<label>Primary Category</label><div><span>'+c+'</span> <button type="button">Change</button></div>';};list.append(li);}},300);
                  });
                  </script>`));
                return;
            }
            if (path === '/tile') {
                res.end(page(`<div id="plans"><div class="tile" style="cursor:pointer;padding:20px" onclick="document.getElementById('f').hidden=false;this.parentElement.remove()">Free plan · standard queue</div><div class="tile" style="cursor:pointer;padding:20px">Featured $49</div></div>
                  <form id="f" method="post" action="/done" hidden><p>Free listing.</p>${fields}<label>Headline (5-8 words)<input name="headline" required maxlength="80"></label><label>What is 2+3?<input name="math"></label><button>Submit listing</button></form>`));
                return;
            }
            if (path === '/invisible' || path === '/review') {
                res.end(page(`<form method="post" action="/done"><p>Free listing.</p>${fields}<div class="g-recaptcha" data-size="invisible" style="width:256px;height:60px"></div><button>Submit listing</button></form>`));
                return;
            }
            res.writeHead(404); res.end();
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
    const run = (path: string, decide: (o: FormObservation) => Promise<FormDecision>, extra: Record<string, unknown> = {}, humanHandoff?: NonNullable<Parameters<typeof submitPublicListing>[1]>['humanHandoff']) =>
        submitPublicListing({ url: base + path, targetUrl: 'https://business.org/', companyName: 'Business', description: 'Strategy guides for casino players.', fields: [], ...extra }, { allowInsecure: true, executablePath: chrome, decide, ...(humanHandoff ? { humanHandoff } : {}) });

    it('continues from the page opened by the person and discovers the listing link in navigation', async () => {
        let handoffs = 0;
        let inspections = 0;
        const count = posts.length;
        const result = await run('/gate', async o => {
            if (o.url.endsWith('/gate')) return { action: 'handoff', reason: 'Open your projects.' };
            if (o.url.endsWith('/projects')) {
                if (++inspections === 1) return { action: 'handoff', reason: 'Cannot find the form.' };
                expect(o.elements?.map(e=>e.label)).toEqual(['Submit project']);
                return { action: 'click', element: 0, reason: 'Open the listing form.' };
            }
            return { action: 'advance', form: 0, button: 0, mappings: [{field:0,source:0},{field:1,source:1}], reason:'Send listing' };
        }, {}, async page => {
            if (++handoffs > 1) return false;
            await page.locator('a').click();
            return true;
        });
        expect(result.status).toBe('submitted');
        expect(handoffs).toBe(1);
        expect(posts).toHaveLength(count+1);
    });

    it('types into a key-event-only picker, suggests the closest option and accepts a choice that replaces the search box', async () => {
        const count = posts.length, seen: FormObservation[] = [];
        const result = await run('/vanish', async o => {
            seen.push(o);
            const field = o.forms[0].fields.findIndex(f => f.label === 'Primary Category');
            if (field >= 0 && !o.controlResult) return { action: 'inspect', form: 0, field, search: 'gaming', reason: 'Find a category' };
            if (field >= 0 && o.controlResult?.action === 'inspect') return { action: 'choose', form: 0, field, option: o.controlResult.closest ?? 0, reason: 'Closest category' };
            return { action: 'advance', form: 0, button: 0, mappings: [{ field: 0, source: 0 }, { field: 1, source: 1 }], reason: 'Send' };
        });
        const inspected = seen.find(o => o.controlResult?.action === 'inspect')!;
        expect(inspected.controlResult).toMatchObject({ verified: true, closest: 0 });
        expect(seen.find(o => o.controlResult?.action === 'choose')?.controlResult?.verified).toBe(true);
        expect(result.status).toBe('submitted');
        expect(posts).toHaveLength(count + 1);
        expect(new URLSearchParams(posts[count].body).get('category')).toBe('Gaming Software');
    });

    it('clicks a numbered custom tile, never lists the paid one, and fills a headline written from company facts', async () => {
        const count = posts.length, seen: FormObservation[] = [];
        const result = await run('/tile', async o => {
            seen.push(o);
            if (!o.forms.length) {
                const tile = o.elements?.findIndex(e => /Free plan/.test(e.label)) ?? -1;
                return tile >= 0 ? { action: 'click', element: tile, reason: 'Choose the free plan tile' } : { action: 'handoff', reason: 'no tile' };
            }
            return { action: 'advance', form: 0, button: 0, mappings: [{ field: 0, source: 0 }, { field: 1, source: 1 }, { field: 2, text: 'Strategy guides for casino players' }], reason: 'Send' };
        });
        expect(seen[0].elements?.map(e => e.label)).toContain('Free plan · standard queue');
        expect(seen[0].elements?.some(e => /\$49/.test(e.label))).toBe(false);
        expect(result.status).toBe('submitted');
        expect(new URLSearchParams(posts[count].body).get('headline')).toBe('Strategy guides for casino players');
        expect(new URLSearchParams(posts[count].body).get('math')).toBe('');
    });

    it('does not treat an invisible reCAPTCHA as a human check', async () => {
        const result = await run('/invisible', async () => ({ action: 'advance', form: 0, button: 0, mappings: [{ field: 0, source: 0 }, { field: 1, source: 1 }], reason: 'Send' }));
        expect(result.status).toBe('submitted');
        expect(result.stop).toBeUndefined();
    });

    it('stops once for review before the final send, then sends after Continue', async () => {
        const count = posts.length, reviews: string[] = [];
        const result = await run('/review', async () => ({ action: 'advance', form: 0, button: 0, mappings: [{ field: 0, source: 0 }, { field: 1, source: 1 }], reason: 'Send' }), { reviewBeforeSubmit: true }, async (_page, receipt) => {
            reviews.push(receipt.message);
            expect(posts).toHaveLength(count);
            return true;
        });
        expect(reviews).toHaveLength(1);
        expect(reviews[0]).toContain('Ready for your review');
        expect(result.status).toBe('submitted');
        expect(posts).toHaveLength(count + 1);
    });
});
