import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';

const state = vi.hoisted(() => ({ page: null as unknown, touched: 0 }));
vi.mock('./formSessions', () => ({
    humanSessionPage: (id: string, revision: number) => id === 'session' && revision === 1 ? state.page : null,
    touchHumanSession: (id: string, revision: number) => { state.touched++; return id === 'session' && revision === 1 ? Date.now() + 900_000 : null; },
}));
import { attachLiveHandoff, liveTicket } from './liveHandoff';

let available = true;
type Browser = { close: () => Promise<void>; newContext: (o: unknown) => Promise<{ newPage: () => Promise<{ setContent: (html: string) => Promise<void>; evaluate: <T>(s: string) => Promise<T> } & Record<string, unknown>> }> };
let chromium: { launch: (o: unknown) => Promise<Browser> } | undefined;
try { chromium = ((await import(/* @vite-ignore */ 'playwright' as string)) as { chromium: typeof chromium }).chromium; } catch { available = false; }

describe.skipIf(!available)('live takeover stream in a real browser', () => {
    let browser: Browser, server: http.Server, port = 0;
    let page: Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
    beforeAll(async () => {
        browser = await chromium!.launch({ headless: true, ...(process.env.TEST_CHROME_PATH ? { executablePath: process.env.TEST_CHROME_PATH } : {}) });
        page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
        await page.setContent('<input id="name" style="position:absolute;left:20px;top:20px;width:300px;height:30px"><p id="copy">copy me</p>');
        state.page = page;
        server = http.createServer((req, res) => {
            res.setHeader('Content-Type', 'text/html');
            if (req.url === '/form') { res.end('<form method="post" action="/signin"><button style="position:absolute;left:0;top:0;width:200px;height:80px">Sign in</button></form>'); return; }
            if (req.url === '/signin') { res.end('<title>Signed in</title><h1>Welcome</h1>'); return; }
            res.writeHead(404); res.end();
        });
        attachLiveHandoff(server);
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        port = (server.address() as AddressInfo).port;
    });
    afterAll(async () => { server?.close(); await browser?.close(); });

    it('refuses connections without a valid single-use ticket', async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/human/stream?ticket=nope`);
        await expect(new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); })).rejects.toThrow(/401/);
        expect(() => liveTicket('other', 1)).toThrow();
    });

    it('streams frames and forwards mouse, keyboard, paste and copy', async () => {
        const { ticket } = liveTicket('session', 1);
        const ws = new WebSocket(`ws://127.0.0.1:${port}/human/stream?ticket=${ticket}`);
        const frames: Buffer[] = [], messages: Record<string, unknown>[] = [];
        ws.on('message', (data, binary) => { if (binary) frames.push(data as Buffer); else messages.push(JSON.parse(String(data))); });
        await new Promise(resolve => ws.on('open', resolve));
        const send = (m: unknown) => ws.send(JSON.stringify(m));
        send({ t: 'size', w: 1200, h: 800 });
        await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), { timeout: 5000 });
        expect(frames[0].subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
        expect(frames[0].readUInt16BE(frames[0].indexOf(Buffer.from([0xff, 0xc0])) + 7)).toBe(1200);
        expect(await page.evaluate<number>('innerWidth')).toBe(1200);
        send({ t: 'mouse', e: 'mousePressed', x: 50, y: 35, b: 'left', bs: 1, c: 1 });
        send({ t: 'mouse', e: 'mouseReleased', x: 50, y: 35, b: 'left', bs: 0, c: 1 });
        for (const ch of 'Hi') { send({ t: 'key', e: 'keyDown', key: ch, code: `Key${ch.toUpperCase()}`, kc: ch.toUpperCase().charCodeAt(0), text: ch }); send({ t: 'key', e: 'keyUp', key: ch, code: `Key${ch.toUpperCase()}`, kc: ch.toUpperCase().charCodeAt(0) }); }
        send({ t: 'paste', text: ' there' });
        await vi.waitFor(async () => expect(await page.evaluate<string>('document.getElementById("name").value')).toBe('Hi there'), { timeout: 5000 });
        send({ t: 'key', e: 'keyDown', key: 'a', code: 'KeyA', kc: 65, m: 2 });
        send({ t: 'key', e: 'keyUp', key: 'a', code: 'KeyA', kc: 65, m: 2 });
        send({ t: 'copy' });
        await vi.waitFor(() => expect(messages.find(m => m.type === 'clipboard')).toMatchObject({ text: 'Hi there' }), { timeout: 5000 });
        expect(state.touched).toBeGreaterThan(0);
        // A form post navigates to a new document; the stream must keep painting it.
        await (page as unknown as { goto: (u: string) => Promise<unknown> }).goto(`http://127.0.0.1:${port}/form`);
        const before = frames.length;
        send({ t: 'mouse', e: 'mousePressed', x: 40, y: 40, b: 'left', bs: 1, c: 1 });
        send({ t: 'mouse', e: 'mouseReleased', x: 40, y: 40, b: 'left', bs: 0, c: 1 });
        await vi.waitFor(async () => expect(await page.evaluate<string>('document.title')).toBe('Signed in'), { timeout: 5000 });
        await vi.waitFor(() => expect(frames.length).toBeGreaterThan(before + 1), { timeout: 5000 });
        ws.close();
        await vi.waitFor(async () => expect(await page.evaluate<number>('innerWidth')).toBe(1280), { timeout: 5000 });
    }, 20_000);
});
