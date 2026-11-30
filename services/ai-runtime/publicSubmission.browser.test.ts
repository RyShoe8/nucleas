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
    beforeAll(async () => {
        server = http.createServer((req, res) => {
            res.setHeader('Content-Type', 'text/html');
            if (req.method === 'POST') {
                let body = ''; req.on('data', chunk => { body += chunk; });
                req.on('end', () => {
                    posts.push({ path: req.url!, body });
                    res.end(req.url === '/unconfirmed' ? '<h1>Request processed</h1>' : '<h1>Your listing has been submitted for review.</h1>');
                });
                return;
            }
            const type = req.url;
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
});
