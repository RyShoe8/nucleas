# Shared audio and video on the Nucleas VPS

Nucleas runs one LiveKit selective forwarding unit (SFU). Nucleas Meetings and the hosted call page use the same [media defaults and screen publisher](../src/lib/comms/mediaRoom.ts) and [room grant signer](../src/lib/comms/voiceToken.ts). The [service](../services/media) manages access for outside projects. Only Nucleas holds the SFU signing secret. App servers authenticate their own users and authorize their own rooms.

## Existing meeting system and integration decisions

Research baseline is RyShoe8/nucleas at 0086de69e7cc082c3cd7afb4809310efd5436dfe.

* [Meetings](../src/components/os/modules/MeetingsModule.tsx) opens a [workspace room](../src/components/os/modules/workspace/MeetingRoom.tsx) backed by TeamChannel. [Meeting state](../src/lib/comms/meeting.ts) covers private invitations, company access, human and virtual seats, agenda and plan review. The [calendar Meeting model](../src/lib/models/Meeting.ts) has external join links and separate attendance records. External media sessions create neither calendar events nor team channels.
* The [voice endpoint](../src/app/api/os/comms/team/[channelId]/voice/route.ts) checks the company viewer. [roomVoice](../src/lib/comms/liveRoom.ts) checks room visibility, DM status and closure, then signs a two-hour, organization-scoped join token. Existing room names and grants stay compatible. [meetingCall](../src/components/os/modules/comms/meetingCall.ts) now renders a separate screen tile and preserves the microphone and camera tracks.
* When that endpoint returns 503, internal meetings use [direct signaling](../src/app/api/os/comms/team/[channelId]/call/route.ts) with authenticated MongoDB peer records, 30-second expiry, polling and MEETING_ICE_SERVERS. That path retains audio and camera. External calls use only the SFU to avoid exposing players' network addresses to peers. An unavailable media service never silently switches transport.
* [useRoomVoice](../src/components/os/modules/comms/useRoomVoice.ts) captures the internal microphone for speech-to-text and meeting messages. Meeting responses can use AI and speech synthesis. The external page never imports that workflow. No transcript, recording, meeting chat or agent is created. Media is encrypted in transit to the SFU. The SFU is trusted and this is not end-to-end encryption.
* The [desktop picker](../desktop/capture.cjs) asks the user to choose a screen or window. The external page uses the browser picker. Screen sharing is video-only to avoid sending other players' voices or desktop audio back through the call.
* BEAM's published [OAuth](https://github.com/beam-stream/oauth-pkce-server), [OBS chat](https://github.com/beam-stream/obs-chat-overlay) and [stream alert](https://github.com/beam-stream/go-live-notifier) examples support a future opt-in broadcast integration. They do not establish private conferencing, licensing, self-hosted SFU access or guaranteed latency. The main site was inaccessible from this workspace. No BEAM credentials or public streaming are involved.

## Connect a project

Use a separate project ID, key pair and callback for each trust boundary, including staging. Multi-tenant backends must include their own tenant ID in room IDs or assign distinct project credentials. The service hashes the project ID and room ID together, uses a random participant identity and never accepts a caller-selected LiveKit room or admin grant.

1. Authenticate the user on the project server. Look up their membership, display name and tier. Apply your application's rate limits. Send a JSON request over HTTPS to the following endpoint.

```http
POST /media/v1/sessions HTTP/1.1
Host: browser.nucleas.app
Authorization: Bearer <project-key>
Content-Type: application/json

{"room":"party_202","subject":"player_19","name":"Sam","tier":"free"}
```

Room and subject use 1–96 ASCII letters, digits, underscores or hyphens. Name is up to 64 characters. Tier is free or premium. Keep both keys on the backend. The response is HTTP 201 with a single-use ticket and expiresIn of 45 seconds. A newer ticket supersedes an unredeemed ticket for that participant in the same room.

2. Hand the user the top-level page `https://browser.nucleas.app/media/#<ticket>`. The page immediately clears the fragment. Never log the full launch URL, request headers, tokens, names or callback bodies. The browser joins muted. Users explicitly enable microphone, camera where allowed, and sharing. Push to talk defaults to V. Click the displayed button to rebind. The browser releases on blur. The Windows launcher uses a sandboxed bridge for background controls, with optional mute and deafen shortcuts and audio feedback. Deafen mutes the local microphone and stops incoming audio subscriptions. Screens are subscribed only after a viewer selects **Watch screen**.
3. Implement a fixed HTTPS verification callback. Verify a separate Bearer callbackKey before accessing membership data. Return HTTP 200 with exactly one boolean per input, in order. Check room state, current membership and exact tier. Use batched reads. Changes take effect on the next check and require a fresh ticket.

```json
{"members":[{"room":"party_202","subject":"player_19","tier":"free"}]}
```

```json
{"allowed":[true]}
```

The service verifies on redemption, checks again after about 15 seconds and then every 20 seconds, batched per project. A denied participant is removed. A missing response cannot renew a 60-second lease. Reconciliation runs every five seconds. Network failures and a stopped gateway can delay enforcement. A LiveKit token expires after 60 seconds for initial entry. Token expiry alone does not terminate an established connection. Restarting the gateway clears its memory and evicts orphan external sessions on the next sweep. Internal Nucleas rooms are outside this namespace.

### Custom clients

All API paths below are relative to https://browser.nucleas.app/media/. The hosted page is the reference implementation. Native clients may also call these endpoints with JSON bodies and Bearer authorization. The API grants no cross-origin browser access. Use the hosted page for browser projects.

| Endpoint | Bearer | Body and result |
| --- | --- | --- |
| POST /v1/join | Single-use ticket | Send {}. Returns url, token, session, project, camera and tier. Connect with the LiveKit SDK. |
| POST /v1/share | Session | Send {"enabled":true} before publishing a screen track. Wait for the updated SFU permission. Send {"enabled":false} after stopping or cancelling. |
| POST /v1/leave | Session | Send {}. Disconnect and release local tracks too. |
| GET /v1/usage | Project key | Returns current participants, rooms, screens and capacity. Counts include pending joins. |

Use HTTP 400 for malformed requests, 401 for invalid or expired credentials, 403 for denied membership or tier, 409 for duplicate joins and share conflicts, 429 for capacity or request limits, and 503 for unavailable dependencies. Never retry a redeemed ticket. Issue a new one after resolving the problem.

## Quality and cost

| Setting | Free | Premium |
| --- | --- | --- |
| Voice duration | No minute limit | No minute limit |
| Opus target ceiling | 32 kbps | 64 kbps |
| Screen capture ceiling | 1280 × 720 at 30 fps | 1920 × 1080 at 60 fps, with optional 720p |
| Primary screen encoding | 3 Mbps | 6 Mbps |
| Additional screen presenters | May start only when the room has no share | May start until the project’s per-room screens limit |

Each caller can publish one screen. A premium caller can add a second stream when a free caller is already sharing. Free users may watch premium streams. The SFU grants publication sources and the gateway reconciles track type, duplicate sources and reported dimensions. Frame rate, actual encoding rate and audio quality are client targets. They are not hard bandwidth limits against modified clients. Use provider transfer monitoring and a network-level budget for hard cost control.

Dynacast, simulcast, adaptive receive quality, silence suppression and opt-in viewing limit waste. A sustained 3 Mbps stream to three viewers sends about 4.05 GB per hour. A 6 Mbps stream sends 8.1 GB. Include audio, extra layers, retransmissions and protocol overhead in the actual budget. No per-minute cloud media provider is required. Compare measured VPS transfer with the provider allowance before expanding the pilot.

## VPS deployment

1. Inventory the existing LiveKit process, image, credentials, Caddy routes, firewall, free CPU, RAM and outbound allowance. Keep the existing meeting URL. The supplied [LiveKit Compose file](../deploy/vps/livekit.compose.yml) pins the locally tested version. For a fresh install, follow [deploy-livekit.sh](../deploy/vps/deploy-livekit.sh). Do not launch a second SFU over an existing one. The repo allocates two CPUs and 1 GB to LiveKit. No production capacity is implied.
2. Route browser.nucleas.app directly to the VPS with valid TLS and add the media handler inside its [Caddy block](../deploy/vps/Caddyfile.example). Validate and reload Caddy. Keep 7880 and 8794 bound to loopback. Allow HTTPS, UDP 50000–60000 and TCP 7881 for media. Keep access logs free of signaling query strings. Test on a restrictive network. TCP fallback is configured. TURN over TLS requires a separate verified relay configuration.
3. Create /etc/nucleas/media.env with mode 0600, using the existing LiveKit key and secret. Generate each project key and callback key independently with `openssl rand -hex 32`. Keep the JSON on one line. Example placeholders are intentionally invalid.

```dotenv
LIVEKIT_URL=wss://browser.nucleas.app/livekit
LIVEKIT_API_KEY=<existing LiveKit key>
LIVEKIT_API_SECRET=<existing LiveKit secret>
MEDIA_PROJECTS=[{"id":"playbound","name":"PlayBound","key":"<project key>","callback":"https://playbound.club/api/integrations/nucleas/media","callbackKey":"<different callback key>","camera":false,"premium":true,"screens":3,"capacity":20}]
```

4. Deploy the application callback and set the matching project secrets on its backend. Run `sudo ./deploy/vps/deploy-media.sh` from this checkout on the VPS. It checks the existing SFU and starts the separate non-root gateway. Use exactly one gateway per SFU. A second process would have an independent reservation map and remove the first process's callers.
5. Check authenticated usage and test two real accounts, desktop and browser, denied permissions, reconnect, membership removal, concurrent sharing and a simultaneous internal meeting. Test UDP and TCP separately. Check CPU throttling, packet loss, memory, audio dropouts and transfer under load before increasing capacity. The per-room limit is 20. Drain calls before upgrades.
6. To roll back, disable the affected project in its backend first. Keep the gateway running until the external participants have left or been removed. Restore the previous gateway image if needed. Leave the existing Meetings SFU running.

## Local verification

Run `npm ci` at the repository root and again in services/media. In services/media run `npm run build`, `npm test` and `../../node_modules/.bin/tsc --noEmit`. Set LIVEKIT_BIN to a local LiveKit 1.14.1 executable and CHROMIUM_BIN to Chromium and run `npm run test:browser`. The test uses temporary credentials, loopback, simulated devices and a local callback. It does not contact production. In the repository root run `npx vitest run src/lib/comms/voiceToken.test.ts src/lib/comms/teamChatRules.test.ts src/lib/comms/meeting.integration.test.ts src/lib/comms/comms.integration.test.ts`.
