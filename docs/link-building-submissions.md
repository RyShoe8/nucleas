# Link-building submissions

Open a link-building responsibility → Settings:

- **Approve recommendations** controls human review of the research.
- **Link submissions** selects manual delivery or automatic submission of supported forms. Automatic delivery starts with future runs after it is enabled. It does not publish an existing backlog or dry runs.
- **Listing cost** selects free-only discovery (the default) or free and paid listings. This changes research and eligibility review together. Payments always remain manual.

Each opportunity starts with **Prepare**, **Submit**, **Save for later**, **Reject**, and **Mark as submitted**. Prepare expands the researched form fields on the same screen, with plain-text copy buttons for each field and the complete entry. Requirements, evidence and receipts are available underneath. Clicking Submit authorizes that opportunity and queues the attempt in one action; there is no separate approval screen. Copying or opening the entry never marks a listing submitted. A human can mark it submitted after completing the destination’s flow.

An opportunity decision replaces the generic run-review step. Saving or rejecting an opportunity clears its review reminder without approving it. When all opportunities from a dry run have a decision, the normal dry-run lifecycle advances, preserving the agreed schedule and delivery policy.

## Submission tool

`POST /submissions/listing` on the existing authenticated browser worker opens an isolated public session with no stored account cookies. Nucleas now uses a shared inspect → model decision → verified action loop for every listing destination. The planning route interprets each new form and any failed browser check. The research route handles subsequent controls under that instruction (Rogly first where the cost level selects it, with the engine's normal fallback policy). Models receive bounded, public control metadata and approved company values, never hidden values, credentials or browser selectors. Provider credentials remain in the application runtime. All model attempts, costs, instructions and outcomes are recorded with the job and submission receipt under existing work and organization budgets.

Decisions reference observed form, field, button and option indexes plus approved source indexes. The browser rejects nonexistent references, invented values, changed forms, cross-site actions, consent, and payments regardless of model output. Dynamic ARIA, React Select, Selectize and Tom Select pickers can be opened/searched and their observed options selected. A clearly labeled free button can be chosen when a form also advertises paid upgrades; hidden paid-plan selections and actual payment fields still block execution. No provider/domain-specific scripts are required.

The tool follows up to six verified submission steps and eighteen control actions in four minutes. A short-lived opaque session retains the same browser while the application asks its models for the next action. Revision checks prevent duplicate decisions from replaying clicks, and abandoned/cancelled sessions close automatically. The first step establishes the company website; later steps reuse that verified context. Free-submission wording must be confirmed before the final send.

Login, CAPTCHA, required consent, file uploads, payment steps, ambiguous controls, JavaScript-only submission endpoints and unsupported forms return a manual fallback. Optional marketing opt-ins are left untouched. The tool never registers accounts, makes payments, bypasses challenges or decides legal consent. Models propose decisions; only the browser worker executes the verified actions.

Clicking Submit or enabling automatic submission authorizes the ordinary free-listing steps. A passive “by continuing you agree to our terms/privacy policy” notice alone does not require another approval. Required consent controls, separate agreements, signatures, purchases and unsupported factual attestations still need a person. The same rule applies to every listing destination.

Link-building setup requires a submission email and a connected replies inbox. Managers can change both in work Settings or beside the submission actions. Existing Mail accounts (company-scoped or shared) and organization inbox-scanner connections are reused by reference; credentials are never copied into jobs or model context. A manager can use an alias that delivers to the selected inbox. Connecting an inbox does not verify forwarding or automatically authorize mailbox actions.

The job's email overrides researched email fields in prepared entries and automated forms. It never falls back to a user's login address. Each queued attempt snapshots the selected address and connection; later job edits apply to new attempts. Connection ownership and status are checked again before execution. Older jobs can keep researching, but need this setup before automatic submission. Receipts retain the attempt's address, including failures. Notifications still use Nucleas notifications and user-controlled summaries, independently of the submission address.

The worker blocks write requests until the selected step is ready, permits at most one POST to that exact form action per step, and verifies that a continuation changes the form before progressing. Repeated steps and unsupported controls stop with a structured receipt: step number, page title/URL, explicit reasons, visible site errors and the next manual action. This appears beside the existing submission actions, with model history under Receipt & tracking. A click or navigation alone is not success. Confirmed receipt sets **submitted**, not **live**; existing link verification handles publication separately when a live URL is known. If a later step needs manual intervention after an earlier POST, the result stays **uncertain** so a retry cannot silently duplicate a partial submission. Older receipts cannot reconstruct page evidence that was never recorded.

After a click, the worker observes the URL and form controls for up to 12 seconds, allowing delayed Turbo/SPA transitions to settle. It does not click a stalled step again. A stop captures fresh visible errors and relevant HTTP/network failures, and records whether continuation actually advanced. The browser is then closed. Manual fallback uses a single **Copy entry & open form** action pointing to the last observed same-origin URL when available; it opens the user's browser, not the worker session. Session-bound forms can restart at step one, and the UI states this explicitly. The old “Open stopped page” link was not a session handoff and has been removed.

## Delivery state

Model and browser timing share `src/lib/submissions/timing.ts`: each model gets up to 60 seconds, with at most three recorded attempts in a 210-second decision window. A fallback is not started unless its full allowance fits. The browser waits up to 240 seconds for a decision, bounded by the six-minute session lifetime; 30 seconds are reserved for a structured handoff. Stale delivery recovery waits eight minutes, so it does not expire valid sessions. The queue executes at most two sessions concurrently, leaving time for the cron's other work inside an 800-second host invocation. Existing cost-level routing, paid-retry permissions and budget admission remain enforced. Bounded engine calls disable nested provider stand-ins so retries are counted and visible in the model history.

Submission attempts are claimed atomically. A unique company/destination key prevents duplicate sends across jobs, including recommendations targeting different pages on the same company website. An interrupted or unconfirmed write stays **uncertain** and is never retried automatically. Pre-submit failures retain the package and allow an explicit retry. Pending submissions are excluded from human attention; manual and uncertain results flow into the existing notification and email-summary system.

The jobs cron processes up to two submissions per pass and recovers abandoned attempts as uncertain. Only clean, reviewed, completed non-dry runs qualify for automatic delivery. Disabling automatic mode or pausing the responsibility prevents queued automatic work from starting; it cannot undo a submission already in flight.

## Deployment and verification

Deploy both the Next app and the browser worker. This uses the existing worker URL and shared secret; no new credentials are required. The UI and server require `public_listing_submission`, `model_guided_forms`, and `job_submission_contact` in `/health` before queuing a new submission. The last feature ensures the worker enforces the job's address even if a model maps an older contact. An outdated or unreachable worker leaves the inline manual entry available without recording an avoidable submission attempt.

The current VPS service is `browser-worker.service`, rooted at `/opt/browser-worker`, separately from the execution worker. Updating just the entry file is insufficient. Deploy its complete source dependency set:

- `services/ai-runtime/{browserWorker,navigationRead,signatureCapture,browserIdentity,loginSessions,adminForms,adminLookups,publicSubmission,publicFormInspection,formSessions}.ts`
- `src/lib/ai/tools/ssrf.ts`
- `src/lib/submissions/{publicForm,formAgent}.ts`

The worker requires Playwright, tsx and **zod** (the submission schema uses the application's Zod 3 API; this update was validated with 3.25.76). Stage the files and dependencies separately, preserving the installed Playwright/Chromium versions, and run a local-only form fixture before promotion. Back up the current code and dependency manifests; preserve the service's environment file, secret and browser cache. Restart only `browser-worker.service`, then verify both loopback and public HTTPS health advertise the feature and an unauthenticated POST to `/submissions/listing` returns 401 rather than 404. Keep the previous code available for rollback if health verification fails.

The automated tests cover field mapping, cost policy, eligibility, permissions, concurrency, cross-job duplicates, uncertain outcomes, and dry-run/backlog exclusion. `publicSubmission.browser.test.ts` exercises a local fixture in real Chromium when Playwright and `TEST_CHROME_PATH` are available; it sends no requests to external submission sites.
