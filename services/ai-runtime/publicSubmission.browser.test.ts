import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { submitPublicListing } from './publicSubmission';

const chrome = process.env.TEST_CHROME_PATH;
let available = Boolean(chrome && fs.existsSync(chrome));
try { await import(/* @vite-ignore */ 'playwright' as string); } catch { available = false; }

describe.skipIf(!available)('public listing form in a real browser', () => {
    let server: http.Server;
    let base: string;
    const posts: { path: string; body: string }[] = [];
    const heading = '<h1>Submit your website</h1>';
    const stepOne = (action: string) => `${heading}<form method="get" action="${action}"><label>Website URL<input name="website" type="url" required></label><button>Continue</button></form>`;
    beforeAll(async () => {
        server = http.createServer((req, res) => {
            res.setHeader('Content-Type', 'text/html');
            const path = new URL(req.url!, 'http://fixture').pathname;
            if (req.method === 'GET' && path === '/wizard') { res.end(stepOne('/wizard/details')); return; }
            if (req.method === 'GET' && path === '/wizard/details') { res.end(`${heading}<form method="post" action="/wizard/review"><p>Free listing.</p><label>Description<textarea name="description" required></textarea></label><button>Continue</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/captcha-start') { res.end(stepOne('/captcha')); return; }
            if (req.method === 'GET' && path === '/wizard/paid-start') { res.end(stepOne('/paid')); return; }
            if (req.method === 'GET' && path === '/wizard/loop') { res.end(stepOne('/wizard/loop')); return; }
            if (req.method === 'GET' && path === '/wizard/partial') { res.end(stepOne('/wizard/partial').replace('method="get"', 'method="post"')); return; }
            if (req.method === 'GET' && path.startsWith('/wizard/long/')) { res.end(stepOne('/wizard/long/' + (Number(path.split('/').at(-1)) + 1))); return; }
            if (req.method === 'GET' && path === '/wizard/no-free') { res.end(stepOne('/wizard/unpriced')); return; }
            if (req.method === 'GET' && path === '/wizard/unpriced') { res.end(`${heading}<form method="post" action="/submit"><p>Review your listing.</p><button>Submit listing</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/unrelated') { res.end(stepOne('/wizard/newsletter').replace('<button>', '<p>Free listing.</p><button>')); return; }
            if (req.method === 'GET' && path === '/wizard/newsletter') { res.end(`${heading}<p>This step is unavailable.</p><form method="post" action="/newsletter"><p>Join our newsletter.</p><input type="email" name="email"><button>Subscribe</button></form>`); return; }
            if (req.method === 'GET' && path === '/wizard/js') {
                res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><section id="one"><label>Website<input name="website" type="url" required></label></section><section id="two" style="display:none"><label>Description<textarea name="description" required></textarea></label></section><button type="button" onclick="document.getElementById('one').style.display='none';document.getElementById('two').style.display='block';this.textContent='Submit listing';this.type='submit';this.onclick=null;event.preventDefault();">Next</button></form>`); return;
            }
            if (req.method === 'POST') {
                let body = ''; req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                    posts.push({ path: req.url!, body });
                    if (path === '/wizard/partial') { res.end(`${heading}<form method="post" action="/submit"><p>Free listing.</p><div class="g-recaptcha">Verify</div><button>Submit listing</button></form>`); return; }
                    if (path === '/wizard/review') { res.end(`${heading}<form method="post" action="/submit"><p>Free listing. Review the prepared entry.</p><input type="hidden" name="csrf" value="wizard-token"><button>Submit listing</button></form>`); return; }
                    res.end(req.url === '/unconfirmed' ? '<h1>Request processed</h1>' : '<h1>Your listing has been submitted for review.</h1>');
                });
                return;
            }
            const type = path;
            const extra = type === '/captcha' ? '<div class="g-recaptcha">Please verify</div>'
                : type === '/consent' ? '<label><input type="checkbox" required>I agree to the terms</label>'
                : type === '/file' ? '<label>Logo<input type="file" required name="logo"></label>'
                : type === '/missing' ? '<label>Work email<input type="email" required name="contact"></label>' : '';
            res.end(`<!doctype html><html><body><h1>Submit your website</h1><form method="post" action="${type === '/uncertain' ? '/unconfirmed' : '/submit'}">
                <p>${type === '/paid' ? 'Listing fee: $29. Payment required.' : 'Free listing.'}</p>
                <label>Company name<input name="company" required></label>
                <label>Website<input name="website" type="url" required></label>
                <label>Description<textarea name="description" required></textarea></label>
                <input name="csrf" type="hidden" value="site-token">${extra}<button type="submit">Submit listing</button>
                </form><script>fetch('/background-write', {method:'POST',body:'not allowed'}).catch(()=>{});</script></body></html>`);
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
    const submit = (path: string) => submitPublicListing({ url: base + path, targetUrl: 'https://business.org/', companyName: 'Business', description: 'A verified company description.', fields: [] }, { allowInsecure: true, executablePath: chrome });

    it('submits the actual form once, preserves CSRF, blocks other writes and reads its acknowledgement', async () => {
        const count = posts.length;
        const result = await submit('/free');
        expect(result).toMatchObject({ status: 'submitted', confirmation: 'Your listing has been submitted' });
        expect(posts.slice(count)).toHaveLength(1);
        expect(posts.at(-1)?.path).toBe('/submit');
        expect(new URLSearchParams(posts.at(-1)?.body).get('csrf')).toBe('site-token');
        expect(new URLSearchParams(posts.at(-1)?.body).get('website')).toBe('https://business.org/');
    });
    it.each(['/captcha', '/consent', '/file', '/missing', '/paid'])('returns %s to a person without sending any POST', async path => {
        const count = posts.length;
        expect((await submit(path)).status).toBe('manual');
        expect(posts).toHaveLength(count);
    });
    it('keeps an unconfirmed send uncertain rather than calling it successful', async () => {
        const count = posts.length;
        expect((await submit('/uncertain')).status).toBe('uncertain');
        expect(posts.slice(count)).toHaveLength(1);
    });
    it('follows a URL lookup, detail form and final review without requiring every step to repeat the website', async () => {
        const count = posts.length, result = await submit('/wizard');
        expect(result.status, result.message).toBe('submitted');
        expect(result.steps?.map(step => step.kind)).toEqual(['continue', 'continue', 'submit']);
        expect(posts.slice(count).map(p => p.path)).toEqual(['/wizard/review', '/submit']);
        expect(result.fields).toEqual(expect.arrayContaining([{ label: 'Website URL', value: 'https://business.org/' }, { label: 'Description', value: 'A verified company description.' }]));
    });
    it('supports a client-side Next step without permitting unrelated background writes', async () => {
        const count = posts.length, result = await submit('/wizard/js');
        expect(result.status, result.message).toBe('submitted');
        expect(result.steps).toHaveLength(2);
        expect(posts.slice(count)).toHaveLength(1);
    });
    it.each(['/wizard/captcha-start', '/wizard/paid-start', '/wizard/loop'])('stops a later blocked or repeated step at %s without posting', async path => {
        const count = posts.length, result = await submit(path);
        expect(result.status).toBe('manual');
        expect(result.steps!.length).toBeGreaterThan(0);
        expect(posts).toHaveLength(count);
    });
    it('keeps a partial POST uncertain when a later step needs a person', async () => {
        const count = posts.length, result = await submit('/wizard/partial');
        expect(result.status, result.message).toBe('uncertain');
        expect(result.message).toContain('Earlier steps sent data');
        expect(posts.slice(count).map(p => p.path)).toEqual(['/wizard/partial']);
    });
    it('stops after six continuation steps rather than following an unbounded wizard', async () => {
        const count = posts.length, result = await submit('/wizard/long/0');
        expect(result.status, result.message).toBe('manual');
        expect(result.steps).toHaveLength(6);
        expect(result.message).toContain('six-step limit');
        expect(posts).toHaveLength(count);
    });
    it('does not send the final form without confirmed free submission terms', async () => {
        const count = posts.length, result = await submit('/wizard/no-free');
        expect(result.status, result.message).toBe('manual');
        expect(result.message).toContain('free submission');
        expect(posts).toHaveLength(count);
    });
    it('does not mistake an unrelated newsletter form for a continuation', async () => {
        const count = posts.length, result = await submit('/wizard/unrelated');
        expect(result.status, result.message).toBe('manual');
        expect(posts).toHaveLength(count);
    });
});
