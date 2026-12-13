# Video-only worker

A second copy of the Playwright browser worker (`services/ai-runtime/browserWorker.ts`) that serves only
video renders and audio generation. Long renders then never hold up browsing, research reads and directory
submissions on the main browser worker.

## How it works

- Start the worker with `NUCLEAS_WORKER_ROLE=video`. It answers only `/health`, `/audio/*` and `/video/*`;
  every browsing route returns 404. Its `/health` reports `"role": "video"`.
- On Vercel, set `NUCLEAS_VIDEO_WORKER_URL` (its public HTTPS base) and `NUCLEAS_VIDEO_WORKER_SECRET`
  (its own secret, at least 16 characters, different from the browser worker's). Video renders, video
  production and audio generation then go there. Without both, they stay on the browser worker.
- Render callbacks still go to `https://nucleas.app/api/internal/...`, exactly as before.

## Capacity

The current VPS is 4 cores / 8 GB and already runs the execution worker, the browser worker, SearXNG and
Caddy. A render (Chromium + ffmpeg) can use several cores on its own. Running this worker on the same VPS
separates the queues but still shares the CPU, so cap it, or better, put it on its own host.

## Deploy (systemd, same layout as `browser-worker.service`)

```bash
openssl rand -hex 32   # the video worker's secret
```

`/etc/systemd/system/video-worker.service`:

```ini
[Unit]
Description=Nucleas video-only worker
After=network-online.target

[Service]
WorkingDirectory=/opt/nucleas            # the same checkout the browser worker runs from
Environment=NUCLEAS_WORKER_ROLE=video
Environment=PORT=8792
EnvironmentFile=/etc/nucleas/video-worker.env   # NUCLEAS_BROWSER_WORKER_SECRET=<the video secret>
ExecStart=/usr/bin/npx tsx services/ai-runtime/browserWorker.ts
Restart=on-failure
# On a shared VPS, keep renders from starving the other services:
CPUQuota=200%
MemoryMax=3G

[Install]
WantedBy=multi-user.target
```

The worker reads its secret from `NUCLEAS_BROWSER_WORKER_SECRET`; in this unit that variable holds the
video worker's own secret, which is the value you put in `NUCLEAS_VIDEO_WORKER_SECRET` on Vercel.

Caddy (add a site for the new hostname):

```
video-worker.example.com {
  reverse_proxy 127.0.0.1:8792
}
```

Then `systemctl daemon-reload && systemctl enable --now video-worker`, check
`curl https://video-worker.example.com/health` shows `"role":"video"`, set the two Vercel variables and
redeploy Nucleas. Redeploy the main browser worker too so its `/health` reports `"role":"browser"`.
