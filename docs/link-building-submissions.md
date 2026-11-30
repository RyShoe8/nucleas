# Link-building submissions

Open a link-building responsibility → Settings:

- **Approve recommendations** controls human review of the research.
- **Link submissions** selects manual delivery or automatic submission of supported forms. Automatic delivery starts with future runs after it is enabled. It does not publish an existing backlog or dry runs.
- **Listing cost** selects free-only discovery (the default) or free and paid listings. This changes research and eligibility review together. Payments always remain manual.

Approved opportunities offer **Submit now** and **Prepare submission**. The package includes researched form fields, submission copy, instructions, assets, pricing and missing information. Copying or opening the package never marks a listing submitted. A human can mark it submitted after completing the destination’s flow.

## Submission tool

`POST /submissions/listing` on the existing authenticated browser worker opens an isolated public session with no stored account cookies. The tool supports a single conventional, same-origin POST listing form with an identifiable website field, explicit free-submission wording, complete prepared values and one submit button. It maps exact labels and choices deterministically; it makes no additional model calls.

Login, CAPTCHA, consent checkboxes, file uploads, payment steps, ambiguous controls, JavaScript-only submission endpoints and unsupported forms return a manual fallback. The tool never registers accounts, makes payments, bypasses challenges or decides legal consent. The research model remains read-only.

The worker blocks write requests until the selected form is ready, permits at most one POST to that exact form action, and looks for a new acknowledgement afterward. A click or navigation alone is not success. Confirmed receipt sets **submitted**, not **live**; existing link verification handles publication separately when a live URL is known.

## Delivery state

Submission attempts are claimed atomically. A unique company/destination key prevents duplicate sends across jobs, including recommendations targeting different pages on the same company website. An interrupted or unconfirmed write stays **uncertain** and is never retried automatically. Pre-submit failures retain the package and allow an explicit retry. Pending submissions are excluded from human attention; manual and uncertain results flow into the existing notification and email-summary system.

The jobs cron processes up to two submissions per pass and recovers abandoned attempts as uncertain. Only clean, reviewed, completed non-dry runs qualify for automatic delivery. Disabling automatic mode or pausing the responsibility prevents queued automatic work from starting; it cannot undo a submission already in flight.

## Deployment and verification

Deploy both the Next app and `services/ai-runtime/browserWorker.ts`. This uses the existing worker URL and shared secret; no new credentials are required. An older worker returning 404 leaves a retryable manual package explaining that it needs the update.

The automated tests cover field mapping, cost policy, eligibility, permissions, concurrency, cross-job duplicates, uncertain outcomes, and dry-run/backlog exclusion. `publicSubmission.browser.test.ts` exercises a local fixture in real Chromium when Playwright and `TEST_CHROME_PATH` are available; it sends no requests to external submission sites.
