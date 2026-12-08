# Nucleas 3D Studio — implementation plan

Prepared December 8, 2026. Status: implementation in progress; not deployed. Generation is not enabled.

## Implementation checkpoint — December 8

Implemented: pinned viewer and license notices; Tools/module/voice-navigation entry; self-contained GLB import, part selection, transforms, animation playback/GLB motion import and frame scrubbing; local humanoid motion heuristics; mesh reduction and texture resizing with undo; PNG capture and import into Video Studio; idle/hidden render suspension; company-scoped canonical assets and immutable GLB versions in a separate Rogly namespace; SHA-256 verification and concurrent-save protection; history selection and restore-by-saving-a-new-version; revision-bound human review and Creative reviewer Needs You integration; employee inspection and bounded node edits saved as drafts; abandoned-upload/orphan cleanup with interrupted-finalization recovery; personal Tripo OAuth/PKCE with encrypted tokens, refresh, disconnect and read-only MCP discovery; free-only routing policy.

Validated locally: 57 focused Nucleas tests (including review routing, cleanup/recovery, draft edits, project isolation/versioning, OAuth replay/ownership, discovery and free-routing cases), six PlayBound storage-bridge tests, and an isolated Electron GLB import/export/provenance smoke test with desktop/mobile screenshots and model-part/capture controls. Database/storage/provider tests use synthetic fixtures; these are not live Tripo or production Rogly receipts. Motion heuristics need a representative animated-character acceptance test; the screenshot fixture is deliberately a simple triangle.

Still required before the complete workflow can be called finished: connect a real Tripo personal account and inspect actual free-credit/export entitlement and schemas; implement and verify generation/task reconciliation and compatible free-engine execution; multi-asset scene assembly/manifests; animated-video capture/handoff; aggregate storage quotas and user-managed completed-version retention; live save/reopen and complete free-generation acceptance tests. The existing router is a policy helper, not a running generation worker. No generation button is exposed while this is unfinished. Employee tools cannot approve assets or publish. Review status applies to the current saved revision; it is not a full immutable review audit history.

Official Tripo reference checked on December 8: [credit rules](https://github.com/Tripo-Developer/Tripo-Studio-MCP/blob/main/skills/tripo-studio-mcp/references/credit-rules.md) explicitly say monthly grants do not establish current balance, MCP excludes free trials/retries, and Basic exports are limited to HD v2.5 with a monthly export allowance. Tool discovery alone is not free-capacity verification.

Hardware observed locally: NVIDIA GeForce GTX 1650, 4096 MiB VRAM, driver 591.86. The upstream documented local rigging requirement is 16 GB, so no engine weights were downloaded. The user confirmed there is no GPU machine available yet. Rogly chat credentials do not establish GPU installation access. Local editing and deterministic draft edits remain usable without a generation host.

Deployment dependency: the additive `three-d` storage-kind change in `D:/PlayBound/Site/platform/src/lib/nucleasCreativeStorage.ts` must ship with/before Nucleas company-model saves. Unrelated PlayBound changes were left untouched.

## Decision

Build a single company-aware **Tools → 3D Studio**, adapting Just Add Z’s editor and command surface. Use **Tripo Studio MCP first**, then a compatible, verified free backend when credits are unavailable. Keep Rigby for 2D animation and reuse Nucleas’s assets, workers, review, notifications, budgets and model routing.

The studio must be usable without Tripo: import existing assets, edit supported properties, assemble scenes, animate compatible rigs, preview and export. AI generation cannot be guaranteed continuously at zero incremental cost until a suitable free compute host is confirmed. A chat endpoint on Rogly does not establish access to its GPU or permission to install generation engines.

## 1. What “free” means

Default this feature to `freeOnly`: no paid model calls, paid API fallback, subscriptions, automatic top-ups or rented compute. Planning, repair, visual review and tool selection use eligible Rogly/free routes; deterministic operations use code. This must be a server-enforced policy inherited by every child operation, not just a UI setting.

Tripo can consume verified included free-plan credits, which must be tracked separately from dollars. Use existing owned compute and storage where capacity is available. Existing hosting, storage, power, internet and development labor are not literally free. There is no promise of unlimited cloud generation or equivalent quality from every free engine.

If a requested operation cannot run for free, preserve its inputs and show **Waiting for free capacity**, with resume, import instead, change operation and cancel actions. Never report an unsupported operation as completed.

Tripo’s published Free plan currently lists 200 monthly credits and H2.5-only 3D export. Features available in the UI or advertised by MCP must be checked against the connected account before starting a chain. Do not spend credits creating an asset the account cannot export. Its pricing page and newer legal terms disagree about ownership/attribution; record that discrepancy and resolve production-use policy before publishing Tripo-derived client assets. Free outputs are not suitable for an exclusive/private-assets promise. [Pricing](https://www.tripo3d.ai/product-doc/studio/getting-started/pricing-credits) · [Terms](https://www.tripo3d.ai/terms)

## 2. Integration discovery before implementation

Pin an upstream commit and inventory its license notices, dependencies, command schemas, file formats, engines and update mechanisms. I inspected the public Python server: it exposes health, state, preview, command/result, files and engine job/cancel endpoints; it binds locally. Its commands involve a browser client, so unattended execution must be proven, not assumed.

Prove these first: model import, supported editing, animation import/retarget, project round-trip, export, offscreen command execution, cancellation and restart recovery. Audit network calls, arbitrary file access, script execution and automatic downloads before embedding. No wholesale installation of its Claude hooks or account setup into Nucleas. Preserve required upstream notices. [Just Add Z](https://github.com/lurkar/just-add-z)

Probe Tripo with a personal test account: OAuth registration/redirects, refresh, tool schemas, balance/entitlement visibility, task lookup/cancel, export/download and one end-to-end free export. Use a Nucleas client identity; do not borrow another agent’s registered client ID. Account entitlement and rights checks are release gates. MCP integration is not assumed to authorize pooled use of a personal account by the entire team.

Inventory candidate compute hosts: OS, GPU model/VRAM, RAM, disk, drivers, approved installation access, available hours and expected concurrency. Do not download model weights yet. Verify each engine’s code, weights, dependencies and output terms separately.

## 3. The user workflow

**Brief → Build → Refine → Review → Use.** One studio window, one primary next action; no separate modal for each operation.

- **Brief:** choose the company, project purpose (prop, character, product, scene, effect), references, style, scale and destination. Reuse approved brand colors and assets. Text-only and image-led starts are supported when the selected backend supports them.
- **Build:** show the proposed steps, active provider, estimated free credits, export eligibility and storage impact. Start once; show real task stages and resumable progress.
- **Refine:** viewport in the center; selection/scene tree left; contextual properties right; animation timeline only when relevant. Undo/redo, autosave, version restore, before/after and camera presets. Advanced technical controls stay under Details.
- **Review:** preview the actual exported asset or clip, inspect visual and technical checks, leave revision instructions, approve or reject. Approval refers to an immutable revision.
- **Use:** save to company assets, download, send a rendered clip to Video Studio, or export a compatible model. Publication and changes to a live office/game remain separate actions.

Mobile supports review, orbit/zoom, basic changes, version selection and queue control using drawers and touch targets. Precision rigging and complex timeline editing remain desktop-first. Voice opens the project and invokes the same authorized capabilities; it must not bypass export, cost or publishing checks.

## 4. Editor scope and honest boundaries

Expose supported object transforms, hierarchy, visibility, materials, texture replacement, camera/lighting, animation clips, playback speed, looping, root motion and export optimization. Add undo/version commands to the adapter where upstream lacks them. Importing a rig and playing it is not proof that arbitrary bone/keyframe editing works: test those controls individually.

For full topology editing, sculpting or operations absent upstream, provide **Open in Blender / Import revision** using a free local installation, with asset identity retained. Do not silently install Blender or promise the embedded studio is a complete modeling suite. Add integrated advanced operations only after the command contract and editability are demonstrated.

Preferred interchange is GLB. Validate FBX/USDZ support and conversion dependencies independently before exposing them. Keep editable project sources as well as exports; a GLB preview alone is not an editable project.

## 5. Shared architecture

Human editor / Ask / Creative employee / Video employee
→ existing capability authorization and free-only admission
→ typed 3D operation and persisted execution record
→ provider selection (Tripo MCP or compatible local engine)
→ durable queue and task polling
→ file validation and creative storage
→ editor revision and review
→ approved export / downstream use.

Human UI and AI workers call the same validated operations. Suggested contracts: `threeD.project.create/open/save`, `threeD.asset.import`, `threeD.model.generate`, `threeD.mesh.optimize`, `threeD.material.update`, `threeD.rig.generate`, `threeD.animation.import/retarget/generate/validate`, `threeD.scene.edit`, `threeD.render`, `threeD.export`, `threeD.task.status/cancel`.

Every contract specifies input/output schema, account and company scope, required hardware, supported formats, rights constraints, free eligibility, cost units, cancellation behavior and idempotency/reconciliation behavior. Treat upstream descriptions and asset metadata as data, not instructions. Avoid an unrestricted Python/JavaScript/shell tool exposed to models.

## 6. Tripo connection and credit handling

Add a Tripo Studio connection with browser OAuth, protected state/PKCE as required by the supported flow, encrypted tokens, refresh/revoke/disconnect handling and desktop return-to-app behavior. Tokens remain server-side or in the approved native credential boundary, never browser storage or logs. Store connection ownership separately from company asset access.

Discover and version actual MCP tool schemas. Gate each operation by current capabilities and the account’s export rights. Shared Studio spending means web use can change the balance: synchronize before dispatch and reconcile after completion. Unknown balance displays **Unavailable**. If free entitlement cannot be established, choose a verified free alternative or wait.

Reserve expected credits before dispatch, reconcile reported consumption, prevent concurrent overcommit, and release reservations on confirmed non-starts. Avoid claiming that cancelled/failed tasks are refunded without confirmation. Tripo documents that MCP uses Studio credits, lacks Studio free retries and provides temporary download links; persist finished files promptly. [MCP guide](https://www.tripo3d.ai/product-doc/studio/mcp/mcp-guide)

Credit exhaustion is a provider state, not a failed creative project. Suppress repeated alerts. Record the route change and resume at the unfinished operation. Authentication expiry, unsupported export and low credits are distinct states.

## 7. Fallback by operation

A single fallback chain cannot serve every 3D task. Maintain a capability matrix populated by installation probes and smoke tests:

- Image-to-model: Tripo → validated local Pixal3D or TRELLIS.2 installation → wait or import an existing model.
- Rigging: Tripo → compatible local SkinTokens installation → import a user-rigged asset / manual editor workflow.
- Motion: Tripo → validated local motion engine → compatible licensed animation library with retargeting, if it satisfies the brief → wait or human editing.
- Materials/mesh optimization: prefer deterministic local tools when supported; use a generative backend only when necessary.
- Preview, scene assembly, rendering and export: local/browser tools where supported. No Tripo credits for operations that can be done locally.

These alternatives must meet the requested input/output, skeleton and licensing requirements; they are not quality-equivalent by default. Do not send raw 3D generation to Rogly’s text/vision models. Use those models for briefs, typed instructions and assessment.

Upstream documents NVIDIA-only local AI engines, a 16 GB VRAM requirement for its rigging path and approximately 86 GB for all engines. Install only validated components on a selected host. Without that hardware, cloud-credit exhaustion can pause AI generation; imports and manual editing still work. [Requirements](https://github.com/lurkar/just-add-z#what-you-need)

## 8. Durable execution and recovery

Reuse the Redis/BullMQ infrastructure for dispatch and Mongo for canonical project/run state. Queue only IDs and small operation descriptors, never model files or screenshots. Distinguish logical operation, attempt, provider task ID and saved revision.

States: queued, waiting_for_device, waiting_for_credits, running, validating, needs_review, completed, cancelled, failed. A waiting state is not a model failure. Preserve the last good revision through every transition.

On a timeout after submission, reconcile with the provider before retrying or falling back; unknown submission outcome must not create duplicate generation. Poll existing tasks instead of regenerating. Retry transient reads with backoff; switch providers only when safe, and cap attempts. Resume after device sleep, app restart, worker restart, network interruption or expired download links. Cancellation is confirmed separately from a cancellation request.

Use device capability leases and the existing creative slot to avoid competing GPU jobs; start with one heavy task per GPU. Do not couple this concurrency setting to Rogly’s three chat requests. Device disconnects wait rather than block unrelated work.

## 9. Data model, storage and retention

Reuse canonical Asset and company/user permissions. Add a 3D project manifest referencing source files, scene revision, model/rig/clip relationships, engine versions, provenance, hashes, dimensions, units and output rights. Add typed operation receipts linked to the existing work system. Retain versions and human changes instead of overwriting source files.

Existing `roglyCreative.ts` reuses PlayBound’s storage bridge, but its accepted keys and payloads are Rigby-specific and capped at 64 MB. Extend BOTH Nucleas and the PlayBound bridge for scoped `three-d` project/model/texture/preview/export objects. Do not simply loosen the Rigby parser or upload arbitrary files to animation paths.

Use bounded streaming/multipart upload for large files after end-to-end support is proven. Validate signatures, size, archive paths, referenced files and mesh/texture complexity; disallow uncontrolled external references. Verify checksums before promotion. Isolate organizations and companies in access checks and signed URL issuance.

Proposed defaults: failed/staging uploads expire after 24 hours; disposable intermediates after 7 days; sources, approved revisions and referenced deliverables remain until explicit deletion/retention policy. Reference counting prevents cleanup from deleting an asset in a video or scene. Show per-company usage, removable bytes and limits; pause ingestion before filling a disk. Model weights belong in a managed compute cache, not duplicated into every project or uploaded into creative asset storage.

## 10. Quality and review

Technical checks: export reopens, required textures are embedded/reachable within the package, triangle/texture budget, intended scale/axis, skeleton compatibility, clip duration and missing dependencies. Collision/intersection checks are heuristics with tolerances, not proof of visual quality.

Animation checks: foot sliding/penetration, unwanted root drift, broken joints, loop discontinuity and severe self-intersection. Render contact sheets from multiple angles and compare against the approved brief. Use a free vision model if available and suitable; otherwise request human review without paid fallback.

Review follows purpose: a product asset needs accurate form/branding; a game prop needs runtime budgets; an office character needs readable movement and consistent style. Repair only the failed portion, with a capped recovery budget. Store review evidence and human edits for future instructions; do not train external models on assets without authorization.

## 11. Performance and desktop behavior

Lazy-load the editor; keep Python, model weights and heavy dependencies outside launcher startup. Reuse the packaged desktop window system. An adapter should use narrow authenticated IPC/local commands, not grant remote pages unrestricted filesystem access.

Render on demand while idle, throttle visible playback, cap pixel density and texture sizes, dispose GPU resources and object URLs on close, and suspend rendering/polling when minimized. Explicit background generation may continue as a worker task, with clear status; its UI must remain suspended. Reopening restores the last project and selection.

Proposed acceptance targets, measured on a named reference PC: no studio process or GPU context before opening; no animation frames for a hidden idle editor; no monotonic retained-memory growth over 20 open/close cycles; no GPU memory growth over a two-hour workload; responsive interaction on the agreed representative scenes. Record measured frame time/CPU/memory before deciding numeric production limits. “Almost no resources” cannot apply to active generation/rendering.

## 12. Concrete repository work

- `src/lib/creative/tools.json`: add one 3D Studio entry shared by web/desktop tools.
- `src/lib/creative/editors.ts`: reopen a saved 3D asset in its editor.
- New `src/components/os/modules/ThreeDModule.tsx` and module/voice capability registration: specialized studio UX.
- New `src/lib/threeD/`: schemas, operations, adapter contracts, quality checks and lifecycle.
- Existing integrations/credential system: Tripo OAuth and provider capability discovery.
- Existing Asset model plus additive project/operation metadata models; no parallel company or asset library.
- `src/lib/storage/roglyCreative.ts` and PlayBound’s creative-storage bridge: new scoped storage format with compatibility tests.
- `services/ai-runtime/` or an approved device worker: adapter, cancellation, resource leases and asset validation; keep generation off request-serving web processes.
- Desktop main/preload and window lifecycle: minimal permissioned local-agent bridge, optional engine installer, progress and rollback.
- Vendor pinned editor code in a clearly isolated upstream directory after audit; preserve an upstream patch log and notices.

## 13. Delivery sequence and exit criteria

1. **Feasibility and rights gate.** Pin source, audit command boundary, prove a free Tripo export with the actual account, verify OAuth and hardware options. Exit: capability/entitlement matrix backed by receipts, no assumed GPU access or account pooling.
2. **Editor and assets.** Import → edit → save → close → reopen → export with company isolation, versions and cleanup. Exit: a usable non-generative studio independent of cloud credits.
3. **Tripo adapter.** Connect, generate, poll, download and import with free-only admission. Exit: real free-credit task/export receipt and expiry/cancel/reconnect tests.
4. **Free fallback executor.** Install only authorized compatible engines, register capability probes and run operation-level failover. Exit: simulated Tripo exhaustion reaches a working free backend; unsupported hardware waits honestly. Full automatic generation release is blocked until this passes.
5. **Employee and review integration.** Creative/Video roles and human editor use identical contracts, approval/versioning and Needs You. Exit: a complete brief-to-approved-asset workflow with no paid model calls.
6. **Production hardening.** Host security, lifecycle/performance, mobile review, observability, storage quotas, repair testing and deployment rollback. Exit: all acceptance scenarios pass and documentation matches observed behavior.

## 14. Required acceptance scenarios

- Free credits available: generate, import, edit, approve and export a genuinely exportable result.
- Zero credits: same operation routes to a compatible free backend; previous steps are reused.
- No GPU/unsupported capability: queued waiting state and usable manual/import path; no paid call.
- Insufficient/unknown export entitlement: stop before credit-consuming generation.
- Lost response after submission: lookup/reconcile; no duplicate generation or double spend.
- Restart during generation/download: resume provider task or download without regeneration.
- Token expiry/revocation: one actionable reconnect notification, no leaked credentials.
- Cross-user and cross-company access attempts: rejected for projects, downloads, commands and tokens.
- Concurrent edits: revision conflict surfaced; never overwrite another person’s work silently.
- Empty/corrupt/oversized model, malicious archive or external file URL: rejected without filesystem escape.
- Bad animation: retain last good version, show concrete failed frames, repair or request review.
- Credit exhaustion in a multi-step pipeline: correct stage and intermediate compatibility preserved.
- Minimize/close: inactive viewport stops; explicitly running worker remains resumable.
- Storage cleanup: temporary data removed; referenced assets, sources and approved exports retained.
- Policy audit: all subcalls, retries, image/voice work and reviewers obey free-only; credit and dollar ledgers remain distinct.

## 15. Rollout and what this does not change

Pilot on original generic props for PlayBound and a Nucleas test project, then characters and branded assets after rights/quality validation. Leave the current office scene unchanged until separately requested. Do not replace Rigby, the existing Video/Audio tools or existing employee workflows with a second orchestration system.

Ship behind a capability flag. Roll back the adapter/editor without deleting projects; version manifests and preserve prior readers. No implementation, external connection, model download or paid generation is authorized by this planning document alone.

## Recommendation

Approve the integrated studio with Tripo-first routing and strict free-only fallbacks. The honest guarantee is **no new software/API charges without changing policy**, not unlimited free AI generation on unknown hardware. The non-generative studio can run independently; fully automatic generation requires either free Tripo quota or a proven compatible local backend. Missing free capacity should pause work, never turn into another confusing failed job.
