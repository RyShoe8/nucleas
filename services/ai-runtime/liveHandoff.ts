/**
 * Live view of a retained submission browser for the person taking over.
 *
 * The page is streamed with Chromium's own screencast (JPEG frames pushed as the page paints, acked for
 * flow control) over a WebSocket straight from this worker, and the person's mouse, wheel, keyboard and
 * clipboard go back as native CDP input events. That makes it feel like a local browser: hover, drag,
 * text selection, shortcuts and right-click all work, with no screenshot polling through the web app.
 *
 * Access is by a single-use ticket that the authenticated web app requests over the worker's bearer-secret
 * API for one exact session and revision. Cookies, the CDP endpoint and page internals never leave the worker.
 * The same page stays retained afterwards, so Continue automation hands it straight back to the bot.
 */
import { randomBytes } from 'node:crypto';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';
import { humanSessionPage, touchHumanSession } from './formSessions';
import { prepareRemoteSelect } from './remoteSelect';
import { onHumanNotice } from './humanNotices';

type Cdp = { send: (method: string, params?: Record<string, unknown>) => Promise<unknown>; on: (event: string, handler: (payload: never) => void) => void; detach: () => Promise<void> };
type LivePage = {
    context: () => { newCDPSession: (page: unknown) => Promise<Cdp> };
    viewportSize: () => { width: number; height: number } | null;
    setViewportSize: (size: { width: number; height: number }) => Promise<void>;
    evaluate: <T>(script: string) => Promise<T>;
    title: () => Promise<string>;
    url: () => string;
};

const TICKET_MS = 60_000;
/** Each stream costs Chromium encoding work on a shared VPS; keep it to two people at once. */
export const MAX_LIVE_STREAMS = 2;
const tickets = new Map<string, { sessionId: string; revision: number; expires: number }>();
const streams = new Map<string, WebSocket>();

/** Called through the authenticated API. Also keeps the retained browser alive while the person works. */
export function liveTicket(sessionId: string, revision: number): { ticket: string; expiresAt: string } {
    const expiresAt = touchHumanSession(sessionId, revision);
    if (!expiresAt) throw Error('The retained browser is unavailable.');
    for (const [key, value] of tickets) if (value.expires < Date.now()) tickets.delete(key);
    const ticket = randomBytes(32).toString('base64url');
    tickets.set(ticket, { sessionId, revision, expires: Date.now() + TICKET_MS });
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
}

const clamp = (value: unknown, min: number, max: number, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback;
const MOUSE_TYPES = new Set(['mouseMoved', 'mousePressed', 'mouseReleased']);
const BUTTONS = new Set(['none', 'left', 'middle', 'right']);
const KEY_TYPES = new Set(['keyDown', 'keyUp']);

export function attachLiveHandoff(server: http.Server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
    server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
        const url = new URL(req.url ?? '/', 'http://worker');
        const entry = url.pathname === '/human/stream' ? tickets.get(url.searchParams.get('ticket') ?? '') : undefined;
        if (entry) tickets.delete(url.searchParams.get('ticket')!);
        const page = entry && entry.expires > Date.now() ? humanSessionPage(entry.sessionId, entry.revision) as unknown as LivePage | null : null;
        if (!entry || !page) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
        const replacing = streams.get(entry.sessionId);
        if (!replacing && streams.size >= MAX_LIVE_STREAMS) { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
        wss.handleUpgrade(req, socket, head, ws => {
            replacing?.close(4001, 'Opened in another window.');
            streams.set(entry.sessionId, ws);
            void runStream(ws, page, entry.sessionId, entry.revision).catch(() => ws.close(1011, 'The live view stopped.'));
        });
    });
    return wss;
}

async function runStream(ws: WebSocket, page: LivePage, sessionId: string, revision: number) {
    const original = page.viewportSize() ?? { width: 1280, height: 900 };
    let casting = false, closed = false, lastTouch = 0, lastMeta = '', size = { width: original.width, height: original.height, quality: 92 };
    // Listen before any await so the client's first size message is not lost; handle messages in order.
    let chain: Promise<unknown> = page.context().newCDPSession(page);
    ws.on('message', (raw: RawData, binary: boolean) => {
        if (binary) return;
        let message: Record<string, unknown>;
        try { message = JSON.parse(raw.toString()); } catch { return; }
        chain = chain.then(() => closed ? undefined : handle(message)).catch(() => undefined);
    });
    const cdp = await chain as Cdp;
    const sendJson = (value: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(value)); };
    const touch = () => { if (Date.now() - lastTouch > 10_000) { lastTouch = Date.now(); if (!touchHumanSession(sessionId, revision)) ws.close(4000, 'The retained browser expired.'); } };
    const startScreencast = async () => {
        await cdp.send('Page.stopScreencast').catch(() => undefined);
        await page.setViewportSize({ width: size.width, height: size.height });
        // Sharp (92) keeps small text and form borders crisp; Fast (70) saves bandwidth. Frames only arrive when the page repaints, at most ~30 a second.
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: size.quality, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 });
    };
    const meta = async () => {
        const next = { type: 'meta', width: size.width, height: size.height, title: (await page.title().catch(() => '')).slice(0, 200), url: page.url().slice(0, 500) };
        const key = JSON.stringify(next);
        if (key !== lastMeta) { lastMeta = key; sendJson(next); }
    };
    cdp.on('Page.screencastFrame', ((frame: { data: string; sessionId: number }) => {
        if (closed) return;
        // Ack after the frame is written so a slow connection gets fewer, fresher frames instead of a backlog.
        // Chromium keeps two frames in flight, so acking no sooner than 66 ms after each caps animated pages near 30 fps.
        const sentAt = Date.now();
        ws.send(Buffer.from(frame.data, 'base64'), { binary: true }, () => {
            setTimeout(() => { if (!closed) void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined); }, Math.max(0, 66 - (Date.now() - sentAt)));
        });
    }) as (payload: never) => void);
    const stopNotices = onHumanNotice(page, text => sendJson({ type: 'notice', text }));
    const watch = setInterval(() => {
        if (!humanSessionPage(sessionId, revision)) { ws.close(4000, 'Handed back to automation or expired.'); return; }
        void meta();
    }, 1000);
    const finish = async () => {
        if (closed) return; closed = true; clearInterval(watch); stopNotices();
        if (streams.get(sessionId) === ws) streams.delete(sessionId);
        await cdp.send('Page.stopScreencast').catch(() => undefined);
        // Restore the bot's normal viewport (Playwright re-applies its own metrics).
        if (humanSessionPage(sessionId, revision)) await page.setViewportSize(original).catch(() => undefined);
        await cdp.detach().catch(() => undefined);
    };
    ws.on('close', () => void finish());
    ws.on('error', () => void finish());
    const ownsInput = () => !closed && streams.get(sessionId) === ws && Object.is(humanSessionPage(sessionId, revision), page);
    async function handle(m: Record<string, unknown>) {
        if (!ownsInput()) { ws.close(4000, 'Browser control has changed.'); return; }
        const modifiers = clamp(m.m, 0, 15, 0);
        if (m.t === 'size') {
            const next = { width: clamp(m.w, 480, 2560, original.width), height: clamp(m.h, 360, 1600, original.height), quality: m.q === 'fast' ? 70 : 92 };
            if (casting && next.width === size.width && next.height === size.height && next.quality === size.quality) return;
            casting = false;
            size = next;
            await startScreencast();
            casting = true;
            await meta();
            return;
        }
        touch();
        if (m.t === 'mouse' && MOUSE_TYPES.has(String(m.e)) && BUTTONS.has(String(m.b ?? 'none'))) {
            if (m.e === 'mousePressed' && m.b === 'left') await prepareRemoteSelect(page, Number(m.x), Number(m.y));
            if (!ownsInput()) return;
            await cdp.send('Input.dispatchMouseEvent', { type: m.e, x: clamp(m.x, 0, size.width, 0), y: clamp(m.y, 0, size.height, 0), button: m.b ?? 'none', buttons: clamp(m.bs, 0, 7, 0), clickCount: clamp(m.c, 0, 3, 0), modifiers });
        } else if (m.t === 'wheel') {
            if (m.e === 'mousePressed' && m.b === 'left') await prepareRemoteSelect(page, Number(m.x), Number(m.y));
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: clamp(m.x, 0, size.width, 0), y: clamp(m.y, 0, size.height, 0), deltaX: clamp(m.dx, -3000, 3000, 0), deltaY: clamp(m.dy, -3000, 3000, 0), modifiers });
        } else if (m.t === 'key' && KEY_TYPES.has(String(m.e)) && typeof m.key === 'string' && m.key.length <= 32) {
            const text = typeof m.text === 'string' && Array.from(m.text).length === 1 && !(modifiers & 2) && !(modifiers & 4) ? m.text : undefined;
            await cdp.send('Input.dispatchKeyEvent', {
                type: m.e === 'keyUp' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', modifiers, key: m.key,
                code: typeof m.code === 'string' ? m.code.slice(0, 32) : '', windowsVirtualKeyCode: clamp(m.kc, 0, 255, 0), location: clamp(m.loc, 0, 3, 0),
                ...(text && m.e !== 'keyUp' ? { text, unmodifiedText: text } : {}),
            });
        } else if (m.t === 'paste' && typeof m.text === 'string') {
            await cdp.send('Input.insertText', { text: m.text.slice(0, 20_000) });
        } else if (m.t === 'copy') {
            const text = await page.evaluate<string>(`(() => { const el = document.activeElement; if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && typeof el.selectionStart === 'number') return el.value.slice(el.selectionStart, el.selectionEnd); return String(getSelection() ?? ''); })()`).catch(() => '');
            sendJson({ type: 'clipboard', text: text.slice(0, 20_000) });
        }
    }
    sendJson({ type: 'ready', width: size.width, height: size.height });
}
