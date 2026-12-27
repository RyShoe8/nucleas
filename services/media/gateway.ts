import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Media, Failure } from './control';
export function gateway(media: Media, livekitURL: string) {
  const assets = new Map([
    ['/', { type: 'text/html', data: readFileSync('client/index.html') }],
    ['/app.js', { type: 'text/javascript', data: readFileSync('dist/app.js') }],
    ['/style.css', { type: 'text/css', data: readFileSync('client/style.css') }],
  ]);

  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 10000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Permissions-Policy',
      'microphone=(self), camera=(self), display-capture=(self), geolocation=()',
    );

    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'self'; style-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' " +
        new URL(livekitURL).origin +
        ' ' +
        new URL(livekitURL.replace(/^ws/, 'http')).origin,
    );
    const path = req.url || '';
    const asset = assets.get(path);
    if (asset && req.method === 'GET') {
      res.setHeader('Content-Type', asset.type + '; charset=utf-8');
      res.end(asset.data);
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    function json(body: unknown, status = 200) {
      res.statusCode = status;
      res.end(JSON.stringify(body));
    }
    try {
      const key = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1] || '';
      if (path === '/v1/usage' && req.method === 'GET') return json(media.usage(media.authorize(key)));
      if (req.method !== 'POST' || !['/v1/sessions', '/v1/join', '/v1/share', '/v1/leave'].includes(path))
        return json({ error: 'Not found.' }, 404);
      if (req.headers['content-type']?.split(';')[0] !== 'application/json')
        return json({ error: 'Use JSON.' }, 415);
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 2048) return json({ error: 'Request too large.' }, 413);
      }
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json({ error: 'Invalid request.' }, 400);
      }
      if (path === '/v1/sessions') return json(media.issue(media.authorize(key), body), 201);
      if (path === '/v1/join') return json(await media.join(key));
      if (path === '/v1/share') await media.share(key, body?.enabled);
      else await media.leave(key);
      json({ ok: true });
    } catch (e) {
      if (e instanceof Failure) return json({ error: e.message }, e.status);
      json({ error: 'Media temporarily unavailable.' }, 503);
    }
  });
  return server;
}
