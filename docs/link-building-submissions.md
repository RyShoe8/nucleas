# Link-building submissions

Open a link-building responsibility → Settings:

- **Approve recommendations** controls human review of the research.
- **Link submissions** selects manual delivery or automatic submission of supported forms. Automatic delivery starts with future runs after it is enabled. It does not publish an existing backlog or dry runs.
- **Listing cost** selects free-only discovery (the default) or free and paid listings. This changes research and eligibility review together. Payments always remain manual.

Each opportunity starts with **Prepare**, **Submit**, **Save for later**, **Reject**, and **Mark as submitted**. Prepare expands the researched form fields on the same screen, with plain-text copy buttons for each field and the complete entry. Requirements, evidence and receipts are available underneath. Clicking Submit authorizes that opportunity and queues the attempt in one action; there is no separate approval screen. Copying or opening the entry never marks a listing submitted. A human can mark it submitted after completing the destination’s flow.

An opportunity decision replaces the generic run-review step. Saving or rejecting an opportunity clears its review reminder without approving it. When all opportunities from a dry run have a decision, the normal dry-run lifecycle advances, preserving the agreed schedule and delivery policy.

## Submission tool

`POST /submissions/listing` on the existing authenticated browser worker opens an isolated public session with no stored account cookies. The tool follows up to six verified steps, including GET website lookups, conventional POST continuations and client-side Next buttons. The first step establishes the company website; later steps reuse that verified context and fill only supplied values. Free-submission wording must be confirmed before the final submission, and payment/consent checks are repeated on each step. It maps exact labels and choices deterministically; it makes no additional model calls.

Login, CAPTCHA, consent checkboxes, file uploads, payment steps, ambiguous controls, JavaScript-only submission endpoints and unsupported forms return a manual fallback. The tool never registers accounts, makes payments, bypasses challenges or decides legal consent. The research model remains read-only.

The worker blocks write requests until the selected step is ready, permits at most one POST to that exact form action per step, and verifies that a continuation changes the form before progressing. Repeated steps, unfamiliar controls and cross-site form actions stop the flow. A per-step receipt records the fields completed. A click or navigation alone is not success. Confirmed receipt sets **submitted**, not **live**; existing link verification handles publication separately when a live URL is known. If a later step needs manual intervention after an earlier POST, the result stays **uncertain** so a retry cannot silently duplicate a partial submission.

## Delivery state

Submission attempts are claimed atomically. A unique company/destination key prevents duplicate sends across jobs, including recommendations targeting different pages on the same company website. An interrupted or unconfirmed write stays **uncertain** and is never retried automatically. Pre-submit failures retain the package and allow an explicit retry. Pending submissions are excluded from human attention; manual and uncertain results flow into the existing notification and email-summary system.

The jobs cron processes up to two submissions per pass and recovers abandoned attempts as uncertain. Only clean, reviewed, completed non-dry runs qualify for automatic delivery. Disabling automatic mode or pausing the responsibility prevents queued automatic work from starting; it cannot undo a submission already in flight.

## Deployment and verification

Deploy both the Next app and the browser worker. This uses the existing worker URL and shared secret; no new credentials are required. The UI and server check `/health` for `features: ["public_listing_submission"]` before queuing a new submission. An outdated or unreachable worker leaves the inline manual entry available without recording an avoidable submission attempt.

The current VPS service is `browser-worker.service`, rooted at `/opt/browser-worker`, separately from the execution worker. Updating just the entry file is insufficient. Deploy its complete source dependency set:

- `services/ai-runtime/{browserWorker,navigationRead,signatureCapture,browserIdentity,loginSessions,adminForms,adminLookups,publicSubmission}.ts`
- `src/lib/ai/tools/ssrf.ts`
- `src/lib/submissions/publicForm.ts`

The worker requires Playwright, tsx and **zod** (the submission schema uses the application's Zod 3 API; this update was validated with 3.25.76). Stage the files and dependencies separately, preserving the installed Playwright/Chromium versions, and run a local-only form fixture before promotion. Back up the current code and dependency manifests; preserve the service's environment file, secret and browser cache. Restart only `browser-worker.service`, then verify both loopback and public HTTPS health advertise the feature and an unauthenticated POST to `/submissions/listing` returns 401 rather than 404. Keep the previous code available for rollback if health verification fails.

The automated tests cover field mapping, cost policy, eligibility, permissions, concurrency, cross-job duplicates, uncertain outcomes, and dry-run/backlog exclusion. `publicSubmission.browser.test.ts` exercises a local fixture in real Chromium when Playwright and `TEST_CHROME_PATH` are available; it sends no requests to external submission sites.
