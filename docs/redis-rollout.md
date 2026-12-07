# Redis operations

MongoDB remains authoritative for work, approvals, evidence, budgets, notifications and receipts. Redis adds disposable caches, invalidation signals and research dispatch. Publishing and browser/media execution retain their existing executors and approval checks.

## Production deployment

- Web: Vercel uses `NUCLEAS_REDIS_URL`.
- Worker: VPS `/opt/nucleas-research`, Docker image `nucleas-research-worker:latest`, separate Compose project `nucleas-research`.
- Configuration: `/etc/nucleas/research-worker.json`, mode 0600, owned by container UID 1000, beneath a root-only directory. Compose mounts only this file, read-only. Never print it or copy it to a developer workstation.
- Runtime: Node 22 in the container, unprivileged, read-only filesystem, no exposed inbound port, 2 GB RAM / 2 CPU limits, bounded logs and temporary storage.
- Health: container-local `http://127.0.0.1:4318/health`; reports readiness and concurrency. It does not return configuration or credentials.

On December 4, 2026, configuration was provisioned directly from Vercel to the VPS in an AES-GCM envelope encrypted for a pinned RSA recipient. Authentication was purpose-bound to the existing execution-worker credential, with a short expiry. The grant was consumed, its ciphertext removed, the temporary route removed from the application, and the recipient private key deleted. No production secret was printed or pulled locally.

Read-only preflight verified production MongoDB and Redis access, noeviction, and decryption of all six enabled model credentials. The worker was started and recreated cleanly under its separate Compose project. The earlier disposable Redis test verified global concurrency, duplicate suppression, retry, delay and interrupted-worker recovery without production work or paid model calls.

## Queue controls

From the VPS:

```bash
cd /opt/nucleas-research
docker exec -i nucleas-research-worker node - status < services/research-worker/dispatch-control.cjs
docker exec -i nucleas-research-worker node - enable < services/research-worker/dispatch-control.cjs
docker exec -i nucleas-research-worker node - disable < services/research-worker/dispatch-control.cjs
```

Enable requires a fresh readiness marker and healthy worker. It sets `nucleas:production:worker:research-enabled=1`; disable removes that marker. The Vercel override `NUCLEAS_REDIS_QUEUE_ENABLED=false` always disables dispatch; `true` explicitly enables it. With no override, the server-side activation marker controls dispatch. A missing worker or Redis connection falls back to Mongo/HTTP dispatch, preserving existing cron recovery. Disabling dispatch does not cancel already queued or active work.

BullMQ enforces three concurrent runs across worker instances. Mongo execution leases, budgets and the three-slot Rogly guard remain authoritative. Queue payloads contain only run IDs. Completed Mongo runs are no-ops on redelivery. Retries do not authorize uncertain submissions or publishing.

Completed/failed history is bounded to 100/200 entries with age limits; event history is approximately 1,000 entries. New admissions fall back at 1,000 pending/active dispatches (a soft threshold under concurrent admissions). Monitor actual Redis usage; noeviction prevents memory pressure from silently deleting queue state. Managed providers may expose the effective policy through `INFO memory` instead of `CONFIG GET`.

## Updates

Automatic: the `Research worker` GitHub Action runs on every push to main that changes code the worker runs. It type checks, then pipes `git archive` of the commit over SSH to `/usr/local/bin/nucleas-research-deploy` (`deploy/vps/deploy-research-worker.sh`). Its key in root's `authorized_keys` is `restrict,command="/usr/local/bin/nucleas-research-deploy"`, so it can only run that script. The script builds the new image while the old worker runs, waits up to 45 minutes for active runs to finish, swaps `/opt/nucleas-research` (old copy kept at `/opt/nucleas-research.prev`), starts it, and rolls back if it is not healthy within about 3 minutes. Secrets: `VPS_DEPLOY_KEY`, `VPS_HOST`, `VPS_KNOWN_HOSTS`. Rerun from the Actions tab (workflow_dispatch) if a deploy was deferred by active work.

By hand:

```bash
cd /opt/nucleas-research
docker compose -f deploy/vps/research-worker.compose.yml build
docker compose -f deploy/vps/research-worker.compose.yml up -d --no-build
docker compose -f deploy/vps/research-worker.compose.yml ps
```

Update the checked-out source first. Check active work before restarting; graceful shutdown waits up to 180 seconds and forced interruption relies on queue recovery plus Mongo leases. Do not remove the existing job cron or resource guards. Redis does not guarantee exactly-once external side effects.

## Cache and live changes

Cache payloads use 512 slots at up to 32 KiB each (16 MiB plus Redis overhead), with TTLs up to ten minutes. Scope fingerprints prevent cross-tenant reuse. SEO provider reads use the cache; financial truth and provider budget locks stay in Mongo.

Authenticated `/api/os/changes` streams poll organization/user version keys every 2.5 seconds and reconnect after 50 seconds. Signals contain no content; clients refetch through normal authorization. Hidden app windows release their streams. The desktop bar keeps one authenticated stream so Needs You refreshes with all windows closed, and minute polling remains fallback. Session changes abort/reconnect the stream without re-announcing unchanged requests. Monitor serverless stream cost as usage grows.

Not migrated: provider-wide concurrency controls, browser/media queues, every dashboard cache or every business-domain event. Expand only after observing the pilot.