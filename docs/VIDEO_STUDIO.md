# Video Creator and Video Studio

Tools → Video Studio opens a company-scoped editing workspace in web or desktop. The Video Creator is a normal virtual employee with the existing company assignments, guidance, approved Voice and model routing. Existing work ownership is preserved.

## Workflow

1. Create a company video with its purpose, audience and brief. Choose a FilmCraft timeline for a complete video or EffectCraft for a motion composition.
2. Record a selected game/application window through Nucleas's existing capture picker, import licensed footage/audio, or select public company web pages for an automatic scrolling recording. Capture does not sign in, submit forms or play games autonomously. Rigby has **Use in video**; saved motion/video renders can be imported directly as independent private copies.
3. Choose **Produce video**, aspect ratio, target duration and captions. The background worker samples source frames, transcribes speech locally with the existing Rigby Whisper worker, and routes vision → planning → editing → review through the shared model engine. The organization's level, paid fallback, accounting and model-path display apply. Analysis is cached against the immutable media hash. Full speech timing stays with the source; decision models receive bounded timed excerpts across it. Native decoder metadata distinguishes a movie with no audio track from a decoding failure. Planning gets company context and approved Voice; captions come from timed speech, never generated dialogue.
4. The deterministic assembler builds an editable FilmCraft timeline with observed source cuts, animated title/end cards, fitted framing, transitions, optional imported narration/music, fades and captions. It saves a source version before rendering. Interrupted runs resume from a committed source instead of applying edits twice. New human versions invalidate stale productions.
5. Open the timeline to refine every clip, title, caption, transition or audio track. During automatic production the saved timeline is suspended to protect edits; cancel or wait for completion to resume. The edit workspace scrolls on small screens while retaining a usable editor height. **Plan edit with Video Creator** can propose bounded native editor commands from the inspected state. Review and apply the proposal, then save an immutable version. **Render here** and **Render in background** both remain available. Closing the studio does not stop an already queued background production.
6. Watch and listen to the actual preview. Technical decoding and sampled visual review are recorded alongside concerns, but do not replace watching the full export. Complete visual/audio/caption/rights/brand checks before approving. Approval is not publication.
7. **Prepare social posts** creates editable Facebook, Bluesky and Reddit cards in Work using the approved video and company Voice. Post Facebook/Bluesky through the existing company connections; Reddit provides a video download, copied text and a submission link. Every destination retains its status and provider receipt. Unconfirmed posts require reconciliation rather than a blind duplicate retry. Outstanding cards remain active until posted or skipped.
8. **Create website/share link** explicitly enables a revocable public video URL and HTML embed. Source footage stays private. Prepare the current approved edit before starting new publication; already published links remain stable until revoked.

## Background rendering

- MongoDB holds a durable queue tied to an immutable saved source version and its media. A worker accepts one render at a time. The minute cron and completion callbacks dispatch queued work; a busy worker does not consume a retry. A lost lease gets one recovery attempt with a new scoped token, fencing the earlier worker out.
- The worker opens a credential-free render host with the pinned web editor, downloads only signed project inputs, renders and encodes, decodes a frame, then streams the output into private staging storage. The callback verifies byte count and SHA-256 before promotion. Neither a successful queue request nor an upload alone counts as a completed render.
- Callback tokens authorize only one run and never enter the editor page. The render browser permits only installed Nucleas engine files, private creative media and the Hugging Face hosts needed for the free speech model. The separate public-page recorder pins each resource to a verified public IP, limits bytes/requests, allows GET only, blocks websockets, and restricts navigation to selected company origins. Cancellation revokes authorization and closes the worker browser; a late completion cannot become an approved or published result.
- Background inputs are limited to 32 media files and 256 MB combined, output to 500 MB, and the worker has a 40-minute wall limit. Editor rendering has a 15-minute limit and encoding a 10-minute limit. These are short-video previews, not an unbounded render farm. One isolated browser is released after success, failure or cancellation; no render intermediates are written to Rogly.
- The current preview or failed render appears in the existing attention system for the requester and assigned Video reviewer. Existing taskbar notifications and each user's email-summary preference handle delivery; no per-render emails are sent. Review opens the exact result. Approval clears its review item. Old-version previews remain in project history rather than appearing as current review work.
- The studio polls only while visible. A newly saved production version refreshes its editor state; ordinary progress updates do not run another editor. Avoid simultaneous human editing during an automatic production; server revision and media checks reject stale saves.

FilmCraft handles footage, timelines, transitions, captions, mixing and export. EffectCraft handles motion, layered compositions and keyframes. Rigby stays available for animation assets. Use the direct Rigby handoff or saved-render picker to bring these outputs into a timeline. DaVinci Resolve and paid generation services are not dependencies.

## Engines and resource use

- Pinned, SHA-256-verified FilmCraft 0.21.0 and EffectCraft 0.26.0 web releases are prepared during build. Their MIT/Apache-2.0 licenses and bundled notices remain alongside the artifacts. `scripts/video-engines.json` is the version authority.
- Engines are lazy-loaded in a same-origin sandbox with bounded CSP. They are substantial WASM editors, not loaded by the office or other modules. Hiding/minimizing the editor or switching to review checkpoints the open edit and removes the iframe. Closing destroys it. **Save version before closing**; temporary checkpoints are not cloud saves.
- Browser H.264 export in the pinned upstream engines attempts unsupported native threads. Nucleas uses MJPEG/PCM or ProRes intermediates and its existing single-worker FFmpeg core for H.264/AAC MP4. Audio conversion failure is never silently changed to silent video.
- Intermediates stay in browser memory, are released after export/cancellation, and are never sent to Rogly. FFmpeg is terminated in `finally`; stopping a render also cancels the editor job. EffectCraft idle caching is disabled; worker count is bounded. Preview playback pauses when hidden.
- Files are limited to 500 MB, project metadata to 8 MB, and AI editing assignments are bounded. Long/high-resolution productions may exceed browser memory; split them into shorter sequences. EffectCraft is upstream alpha software. Keep saved versions and inspect the actual output.
- The employee can inspect/create/propose, produce from imported footage or company URLs, queue/cancel a render, and prepare approved publication through `company_video`. Choosing an application/game window remains an explicit screen-sharing step. Full autonomous gameplay control is not implemented. Website distribution uses a revocable embed; it does not silently modify a CMS.

## Private storage and retention

Uses the existing authenticated PlayBound creative-storage bridge and Rogly bucket, with no new credentials:

`nucleas/creative/organizations/{org}/companies/{company}/videos/{immutableFileId}/source.{extension}`

Pending bytes go to `nucleas/creative/staging/...`. Uploads are signed, size-bound, streamed through SHA-256 verification and conditionally promoted using the verified ETag. Source JSON is inspected for real media references. Signed URLs are never model context. Original recordings remain unchanged when imported.

The retention cron runs hourly, examining at most 20 projects and deleting at most 40 files per project. Each project is normally examined once a day. It protects:

- The current editable source and media.
- The latest three saved edits and latest two previews, even when a human has not reviewed them yet.
- Every approved preview, its exact source version, and the recursive source/media references needed to edit it.
- References held by valid uploads in flight.
- Sources and media pinned by queued or running background renders, including older versions.

Other unapproved previews expire after 14 days. Superseded sources and unreferenced media expire after 30 days. Abandoned uploads are eligible after one day. The existing staging lifecycle removes abandoned staging objects separately. Metadata remains until storage deletion succeeds, with byte counts and deletion receipts. Failures retry; they do not pretend bytes were reclaimed. A scoped project lease serializes reference changes with cleanup; the sweep also claims a file and rechecks the reference graph before deletion. Reads and approvals cannot race an already claimed deletion. No game/archive or animation path is accepted by the video deletion operation.

Retention has intentional limits: approved work and its required source footage remain until a future explicit archive/removal policy, so storage does not grow *without purpose*, but is not capped at a fixed size. Current media and protected versions are never discarded merely to meet a disk target.

## Release and validation

Deploy the companion storage changes in `D:/PlayBound/Site/platform/src/lib/nucleasCreativeStorage.ts` before enabling live video uploads, then deploy Nucleas and rebuild/deploy the existing browser worker. Install its browser/recording dependencies with `npx playwright install chromium ffmpeg`; its health response advertises `video_render`, `video_production` and `video_capture`. The existing worker URL/secret and cron authorization are reused; no new credentials are required. The bridge retains the existing HMAC authentication and game-storage isolation. No production storage deletion or upload was used to validate this change.

`npm run video:prepare` downloads verified free engines and bundles the public background-render controller. Prepare animation assets first so the speech-worker manifest points at the bundled Whisper worker. Normal prebuild handles this order and prepares FFmpeg assets. Generated engines and controller are ignored by Git; licenses are included in deployed artifacts.

Tests cover tenant/user boundaries, upload hashes, missing source references, immutable revisions, stale writes, review gates, model delegation, notifications, queue leases, cancellation and retention/retry behavior. Browser qualification uses the actual pinned editors and FFmpeg with mocked storage and production CSP: imported artwork/audio, source save/reopen, two-second 640×360 MP4 playback with retained sound, a 360×640 motion composition with opacity keyframes, mobile review, and iframe teardown. Both saved fixtures also pass the real background worker's render, streaming upload, checksum and playable-frame receipt, followed by browser cleanup. This verifies integration behavior, not cinematic quality of future model-generated work. Real company productions still need the review gate.


Production tests also exercise tenant-scoped publication, immutable evidence, planner/worker/reviewer handoffs, requested captions, interrupted capture/source recovery, missing audio, private URL restrictions and one-time delivery lifecycle. Real-browser qualification records an eight-second public-page tour and transcribes a known spoken sentence with the actual local Whisper model. Production checks inspect rendered pictures at different times and decode audio; a container with valid metadata alone is insufficient. Provider publication tests mock API responses and never send test posts to real company accounts.

## Generated audio

Video Studio now includes Generate audio for Kokoro narration, ACE-Step instrumental music and MOSS sound effects. See [Audio Studio](AUDIO_STUDIO.md) for editing, model routing, private storage, worker installation and GPU qualification. Generated takes require listening review before use.

## Direct tools

Tools lists Video Studio (FilmCraft), Motion Graphics (EffectCraft), Audio Studio and Animation Studio (Rigby). The video and motion shortcuts preselect their editor. Audio Studio opens an independent project with generation and local waveform editing; the same controls remain inside Video Studio. Audio projects are omitted from the video list while existing video projects remain compatible. Voice navigation and company Library links open the corresponding studio.
