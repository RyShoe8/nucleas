# Redis rollout

MongoDB remains authoritative for work, approvals, evidence, budgets, notifications and submission receipts. Redis is optional for read caching and change signals. The research queue is separately opt-in.

## Vercel

- The integration supplies `NUCLEAS_REDIS_URL`. Do not expose it through `NEXT_PUBLIC_*` or commit/pull production credentials locally.
- Keys are namespaced by deployment environment; preview deployments also include their deployment ID.
- Read caches use 512 fixed slots, each at most 32 KiB of JSON payload (16 MiB total plus Redis overhead), and TTLs of at most ten minutes. Collisions are misses; full scope fingerprints prevent cross-tenant reuse.
- SEO reads use this cache after a Mongo miss to coalesce provider lookups. This does not move financial records, analytics truth, or provider budget locks into Redis.
- Authenticated `/api/os/changes` streams poll two tiny scope-version keys every 2.5 seconds and reconnect after 50 seconds. No content is broadcast. Clients refetch through normal authorization. Hidden app windows close streams; the native bar keeps one session-authenticated stream so Needs You still updates when all windows are closed. Sign-in changes abort/reconnect that stream; minute polling remains fallback when Redis is unavailable. This initial transport uses version keys, not Pub/Sub, and has serverless execution cost to monitor.

## Research worker pilot

The VPS container option is `deploy/vps/research-worker.compose.yml`; it bundles Node 22 without replacing the host runtime, has no inbound port, runs as an unprivileged user, and limits memory/CPU/logs. Build with `docker compose -f deploy/vps/research-worker.compose.yml build`, then start with `up -d` only after securely provisioning `/etc/nucleas/research-worker.env`. Use the existing production application's MongoDB URI and secret-encryption key (not a new key), Redis URL, and the research engine's existing provider/search/browser/callback configuration. Never commit the environment file or pull it to a developer workstation.

1. Provision a persistent Node 22+ service from this checkout. Run `npm ci`, then `npm run research-worker:start`.
2. Supply the existing application worker environment securely, including MongoDB and application secret-broker configuration, plus `NUCLEAS_REDIS_URL`. This worker runs the application research engine; the browser-only worker environment is insufficient. Set `NODE_ENV=production` so it uses the same namespace as Vercel production. Do not share production Redis dispatch with previews.
3. Confirm Redis uses `maxmemory-policy=noeviction`; startup checks this and refuses readiness otherwise. The provider must permit reading this configuration.
4. Start one worker service for the initial pilot. BullMQ enforces three concurrent processors globally, including overlapping deployments. Mongo's execution leases, budgets and shared three-slot Rogly admission remain authoritative. The worker renews a 30-second readiness marker.
5. Once verified, set `NUCLEAS_REDIS_QUEUE_ENABLED=true` on Vercel and redeploy. A missing Redis connection or readiness marker uses the existing Mongo/HTTP dispatch path instead of stranding work.

Only research runs move to BullMQ initially. Social publishing and property crawls retain their existing executors. The queue carries a run ID only. It retains at most 100 completed/200 failed entries (also age-bounded), and approximately 1,000 events. Pending dispatches are reconciled from Mongo by the existing job cron. A completed Mongo run is a no-op on redelivery. Queue retries do not authorize publishing, retries of uncertain submissions, or new paid research after a terminal run failure.

Do not remove the existing cron recovery or Mongo resource guards during the pilot. Redis does not provide exactly-once external side effects. Worker deployment, live noeviction/persistence verification, memory/connection monitoring and an outage exercise are required before enabling dispatch. None of these are implied by merely connecting the Vercel integration.

## Initial scope and follow-up

The service template is `services/research-worker/nucleas-research.service`. It expects a `nucleas` service account, checkout at `/opt/nucleas`, and a securely provisioned `/etc/nucleas/research-worker.env`; adjust these on the deployment host. Its localhost health endpoint is `http://127.0.0.1:4318/health` (`RESEARCH_WORKER_PORT` overrides the port). Require HTTP 200 with `ready: true` before enabling dispatch, then verify a real run and a controlled worker restart. Shutdown removes only its own readiness token and waits for active work; forced termination relies on BullMQ recovery plus Mongo leases.

Implemented: shared connection, bounded read cache, scoped change signals for work edits/completion and personal snoozes/dismissals, native floating-bar refresh, and opt-in research dispatch. Queue admission falls back to Mongo/HTTP at 1,000 pending/active dispatches (a soft threshold under concurrent admissions); saved Mongo runs remain recoverable. Not yet migrated: provider-wide concurrency controls, browser/media queues, all dashboard caches, or every business-domain event. Extend only after measuring the pilot; preserve existing authoritative controls throughout.

Deployment check on December 4, 2026: the VPS is reachable but has no installed research service or application environment at the documented paths, and its host Node is v20.20.2. Provision Node 22+ and the worker environment securely on the host before enabling queue dispatch. No production environment values were pulled locally or printed. Cache/signals activate with the web deployment when its configured Redis connection is available; queue execution remains a separate rollout.

The isolated Node 22 container has now been built on the VPS under `/opt/nucleas-research`. A disposable Redis smoke test verified global concurrency of three across two workers, stable-ID deduplication, delayed jobs, retry, and recovery after an interrupted worker. The research engine also loaded successfully with network disabled and a dummy test authentication secret. This does not verify production Mongo access or credential decryption. Required worker configuration includes `NUCLEAS_REDIS_URL`, `MONGODB_URI`, `CRON_SECRET`, and `NEXTAUTH_SECRET`; retain any dedicated model/integration encryption keys used by production as well. The existing execution-worker environment does not contain these application settings.
