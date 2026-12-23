# PlayBound avatar screening

Deploy this webhook before enabling uploads on PlayBound. It shares the PlayBound roundup signing secret (`NUCLEAS_ROUNDUP_SECRET`) and uses the existing Nucleas model catalog and Rogly dispatch slots.

Enable a local_remote Rogly profile at `https://llm.rogly.net/v1/chat/completions` with a free vision model eligible for automatic selection. The service never retries on another provider. If Rogly is unavailable, check the model’s vision capability, health, and eligibility in Nucleas.

PlayBound signs a POST to `/api/webhooks/playbound-avatar` with the connector HMAC over the timestamp, method, path and exact body. The body is the base64 of a single processed WebP. Requests are limited to 600,000 bytes and a 90-second clock window. The caller cannot supply a prompt, model, external image URL or account identifier.

Only complete SAFE and BLOCK verdicts return HTTP 200 with the SHA-256 of the decoded picture. An unavailable model, timeout or unrecognized reply returns 503, so PlayBound keeps the prior profile unchanged. The handler does not save images or model text. Automatic decisions can miss inappropriate material or reject safe images.

Run `npx vitest run src/app/api/webhooks/playbound-avatar src/lib/ai/engine/select.test.ts` to exercise the contract with simulated provider responses.
