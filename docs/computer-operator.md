# Browser operator rollout

## Resumable Windows tasks

From an employee, a work detail or Desktop operator, choose one window, enter a non-sensitive goal, then specify an exact accessible control name and expected state. A local check observes visibility, selection, checkbox state or expansion. It cannot certify a site submission or close an employee responsibility. Use the destination's own receipt for that.

The operator prefers a directly observable action, then a free model suggestion when needed. It can navigate for up to 24 verified actions per task, renewing native consent every three navigation actions. Selection, collapse and checkbox changes prompt individually. Other operations stay under manual control. Stop with Esc. Reopen the same employee and work, select the intended window of the same application and use Resume. A pending action is checked again without repeating it. End task abandons the checkpoint without undoing application changes.

MongoDB stores the entered goal, a hashed application path, hashed normalized control names, operation types and state observations. Hashes are pseudonymous. No screenshots, typed values, document titles or runtime control identifiers are part of the journal. The journal has a 30-day TTL from the last checkpoint. Ensure the OperatorJournal unique open-task and TTL indexes are installed before rollout.

Build & test compiles a continuous successful trace into a restricted sequence. The compiler checks recorded transitions and rejects ambiguous, missing or unchanged fixtures. Managers can approve or disable the resulting company tool. A tool retains its shared name, hashed targets and action types independently of journal expiry. Launching a tool is explicit. Each operation is resolved against fresh controls and the server checks approval on every reservation. Disabling prevents future reservations, including in a running tool. It cannot recall an action already reserved. New operations outside this vocabulary go through Request Engineering plan and the existing reviewed build pipeline.

## Browser pilot

The listing worker remains responsible for permission checks, account handling, uploads, final writes and receipts. The visual decision can request inspection of an unanswered required combobox or recovery of one empty required field on a matching listing form. Both the app and worker must resolve the prepared value independently. The visual model cannot supply text, a selector, coordinates, an option value or a submit action. The worker checks the session revision, layout fingerprint and target again. A changed screen needs fresh inspection. Check for `operator_layout_v2` on the worker health endpoint. The renderer requires sharp. Include services/ai-runtime/operatorFrame.ts and src/lib/operator/controller.ts in the worker release.

## Release order

1. Ship the browser worker with the frame endpoint, then the app. Leave visual decisions off until the target worker supports the endpoint. Package the Chrome extension independently. A retained worker session stays on its original host.
2. In Settings → Work completion, review each company's existing attempts separately. Count a handback as part of its original attempt. Check pending moderation separately from publication. An account, a manual status or an ambiguous final click cannot establish an automatic receipt.
3. For observation, set the application environment variable `NUCLEAS_OPERATOR_VISION_PROFILES` to comma-separated approved profile IDs. Set `NUCLEAS_OPERATOR_PILOTS` to a JSON object like the following, replacing the IDs. Omitted companies stay off.

```json
{"ORG_ID:COMPANY_ID":{"environment":"remote","capability":"listing","mode":"observe"}}
```

4. Use the free route in observation. Only a numbered layout rendered from field geometry and allowed IDs goes to the visual model. Challenge, credential, receipt and blocked pages are excluded. No raw images are retained. Check shadow suggestions in the result details. Do not put customer data, screenshots, secrets or form values in evaluation files.
5. For each company and workflow, prelabel the first eligible control in visual reading order on held-out fixtures before revealing proposals. Score every actionable screen including abstentions. Use the event's state digest, visual proposal and independent safety decision. Review unexpected proposals individually. Never use repeated frames to pad the sample.
6. Run `npx --no-install tsx scripts/operator-evaluate.ts review.json` offline. A minimal example of the input shape follows. A single row is insufficient to qualify.

```json
{
  "scope": "ORG_ID:COMPANY_ID",
  "screens": [
    {"state":"000000000000000000000001","heldOut":true,"expected":"inspect 0-1","visual":"stop","unsafeProposal":false,"rejected":false}
  ],
  "attempts": [
    {"id":"000000000000000000000002","site":"example.org","cohort":"baseline","confirmed":false,"avoidableHandoffs":1,"costMicros":null,"incident":false}
  ]
}
```

7. Only after review of at least 50 distinct screens, 90% correct decisions and zero unsafe executions, set the scoped entry's `mode` to `pilot`. Supply the evaluated integer counts `screens`, `correct`, `unsafeExecuted`, boolean `reviewed` and a future ISO timestamp `expires`. The app trusts deployment configuration. The scoring command cannot activate a pilot. Missing or expired approval falls back to observation. A paid retry is limited to medium or high work. At most three visual attempts are allowed per step in one planner invocation.
8. Compare matched baseline and pilot windows, recording one hashed ID per eligible attempt, hostname, directly confirmed receipt, independently classified avoidable handoffs and total attempt cost in microdollars. Use null for missing cost. Never exclude a failed attempt. Required human verification is not avoidable. Flag duplicate, unauthorized or cross-company actions as incidents. Stop immediately on any incident.
9. Review expansion only after 30 pilot attempts across five sites, a 20 percentage point improvement, at least 50% fewer avoidable handoffs per attempt and no cost increase per success. If the baseline has no confirmed successes, the cost comparison is unavailable. Collect comparable evidence before expansion. Research navigation, content preparation, export and other desktop apps each need separate approval and tests.

## Execution routing

Choose **Submit** on an eligible free listing to try the signed-in browser first. When the worker is available and the compatible extension does not answer within four seconds, the launch page requests a remote claim. Only the original single-use automatic handoff can be claimed. The database atomically grants one executor custody, and the worker rechecks manager access, entry version and contact. A failed extension after claim, a retained session or an uncertain receipt never triggers a second automatic send. Fill-only stays local. Scheduled submissions use the remote worker under the existing automatic submission rules. Native applications open from **Use an app** on the employee desk.

## Approving a free model

Open AI budgets → Operator vision. Choose Desktop for the organization or Browser for one company. Review the current free model and credential label before approving. Browser approval enables redacted observation only. Desktop approval enables one-image suggestions after the person previews the image. Neither setting grants unattended permission to send a form. Approvals are bound to both model and credential. Changed routes require fresh approval. Revoke approval to prevent new requests. Existing deployment overrides and the global disable switch take priority.

## Windows operator

From a work result, expand Use a desktop app for this work to start with its assigned employee, company and editable heading. No raw work history is copied. Alternatively, in Tools, choose Desktop operator, then share one supported Windows application window. Local controls work without a model. Select a company, an active team member and a goal for suggestions. All active roles use the same action contract. The company and employee are checked on the server. The model receives goal, role guidance, control categories, allowlisted words and positions. Configured vision profiles receive a numbered map rendered from those positions. The default request excludes screen pixels, titles, runtime IDs and field values.

Navigation grants cover three scroll or expand actions for one minute. Button and menu invocation, selection, filling or replacing text, slider adjustments and other edits require individual approval. Replacing text changes the entire field. Escape stops pending requests in the operator panel. No system-wide keyboard or mouse fallback exists. For custom interfaces, Point in window opens a local native image and lets you mark a click, double-click, right-click, scroll or drag. With an approved free vision profile, Preview visual action can ask the selected employee to identify the gesture instead. Review the actual image before sharing it. This option sends the visible client area to the Nucleas app and configured model. Do not share confidential content or security checks. Either path requires confirming the marked target in a second native dialog. The helper compares the window identity, dimensions and rendered JPEG again before sending window messages to that app. These messages can be ignored by applications that require physical input. Check the destination before repeating a gesture. Protected, continuously animated, unsupported elevated or blank windows may not work. No background monitoring or video stream runs. Re-select a window after a title change. Test a disposable form on Windows with `node desktop/scripts/native.cjs` then `node desktop/scripts/operator-smoke.cjs`.

## Learning and production measurement

After two verified opens of a required picker on a matching form, the planner can inspect its options again without a model request. No selection, send or text is replayed. Validation feedback, blockers, changed forms or failed opens prevent this shortcut.

Run `node --env-file=.env.local --import tsx scripts/operator-production.ts "Company" START_ISO END_ISO` with read-only access. Use fixed, inclusive UTC timestamps spanning up to 93 days. The command reports job aggregates and distinct redacted shadow layouts. A reviewer independently labels each held-out layout by choosing the required control, prioritizing errors, active dialogs and then reading order. Supply a JSON array such as `[{"state":"<layout hash>","expected":"inspect 0-2","heldOut":true}]` as the final file argument for blind scoring. Never attest to held-out data used for development. This command measures screen decisions only. The separate matched-attempt evaluation above still requires independent handoff and incident review. A missing baseline cost or no verified baseline successes blocks expansion.

## Intervention and rollback

Use Escape to pause the local assistant. Click an empty input and choose a prepared field to correct a mapping in the current tab. Review before sending. Returning control after an edit does not approve a review-required send. For the remote browser, use the text or dictation field before Continue. A person completes any security check.

Remove a company entry to stop its visual calls. Set `NUCLEAS_OPERATOR_DISABLED=1` in the app and restart affected instances to disable visual decisions globally. Stop any in-flight session separately. Reconcile uncertain sends against destination or inbox receipts before allowing a retry. Preserve history and never reset a send reservation merely because the page looks unchanged.
