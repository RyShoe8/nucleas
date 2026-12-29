# Nucleas execution reliability

**Frugal Gambler and PlayBound link-building pilot · Baseline commit 797b8365**

## Implementation and rollout status

The implementation covers directory submissions, Tailnote prospect verification, PlayBound launch recovery and work planning. The first production cohort is Frugal Gambler with MENUS, BUDGET, RESUME and EXACT_FIELDS. Expansion requires the evidence below. Historical records have not been changed.

| Component | Implemented | Limits and checks before rollout |
| --- | --- | --- |
| Browser | The worker searches the complete enabled native menu and offers revision-bound windows of up to ten choices. The planner can page, search and ask for a different option. The worker rechecks the option and the site’s selected value. The extension requires a unique enabled match. | Older workers can only use the visible options. The extension still has its own DOM executor. Test equivalent outcomes before expanding it to more sites. |
| Review costs | Bounded, single-turn text decisions use the recorded model rates, a byte-based input allowance, framing, requested output and a price margin. Other requests keep the existing policy hold. A refusal can switch to a free reviewer with passing checks. The org and project caps still use atomic ledger admission. | Prices are estimates. Verify the tariff and actual request usage during the pilot. A missing or unsupported price retains the policy hold. Unknown provider charges require reconciliation. |
| Waiting work | A live link run can save its candidate, release its slot and retry verification after 15, 60 and 180 minutes, adjusted for working hours. It checks permission, goal and brief again and revalidates evidence. One worker can claim the run. | A dry run reports the block immediately. After three deferred checks the run stops with the candidate saved. The normal queue reconciler must be running. Changes in funding do not send an immediate wake signal. |
| Submission safety | Remote dispatch records intent, attempt, approved input digest and browser revision. A stale worker cannot replace a later result. An interrupted send can trigger one read-only check for a public outbound link. | A public link satisfies the domain goal but does not prove which attempt caused it. If no link can be verified the retry lock stays in place. A retained browser stays with its owner. Human checks require the person. |
| Employee experience | Needs You and the desk share their handoff wording. A planner timeout on a retained, unambiguous step offers **Retry on this page**. Work completion separates observed worker receipts, assisted completions, unattributed receipts, manual marks, failures and waiting time. | Browser cost per receipt covers the browser steps only. Do not add it to the job total, which already includes recorded browser attempts. Legacy activity without method or cost evidence remains unknown. |
| Learning | Previous verified picker openings and exact layout matches can guide the next action. New public-field replay requires a previously confirmed submission, two verified mappings, a current approved value and an independently matched field. It cannot submit. | New public-field replay is off by default. Visual execution still uses the existing pilot gate. Each workflow requires independent evidence before expansion. |
| Public form fields | The extension and worker planner share field aliases. A capable worker can fill and reread unambiguous required public fields before asking a model. It stops on form changes and preserves existing entries. | This step cannot submit. Ambiguous controls and security challenges still need separate handling. The extension and the worker have separate browser implementations. |
| Tailnote | A temporary evidence or reviewer outage preserves the prospect. A later check revalidates the evidence, with repairs limited to the fields that need them. | Enable separately from link review recovery. Keep the qualification standard. An unverified lead cannot become a deliverable through recovery. |
| PlayBound | New launch checkpoints record the game, delivery policy and owning run. Recovery checks the current catalog and policy and prepares only missing platform deliveries after the owner has stopped. | An existing platform record blocks a second delivery even if it is pending or uncertain. Changes to policy require review. No historical replay. |
| Planning | An interrupted repair can reuse valid plan sections for up to 24 hours when the original request, answers and context still match. Temporary provider failures get up to three delayed retries. | Access is checked again. Budget waits use the existing funding check. A changed request requires a fresh plan. |
| Measurement | With a release date, Work completion compares attempts on the same directory and browser type within a responsibility. It reports unmatched attempts separately. Recurring choice or control failures on at least two sites can produce a sanitized test case for a proposed fix. | Review the all-attempt totals too. Changes in the mix of matched sites can still affect the rate. The worker comparison counts all recorded handoffs. Review which were avoidable. Proposals require a person to initiate planning. No automatic deployment. |

### Local and remote browser checks

The same Chrome fixtures exercise a standard listing, a delayed form, a two-step JavaScript form, a security check, pricing, a required file and a missing receipt. The extension transport runs against a test double. The browser worker and extension must agree on which writes are allowed and which fields reach the test server. Extension-only checks also cover a price change, a rejected upload, a changed option and a person taking control. Local automatic uploads and arbitrary custom controls remain outside this release.

Work completion joins local tab observations to sends by handoff ID. The first observation is counted even if the person leaves before submission. A tab reload and duplicate receipts still count once. A reservation without confirmation stays uncertain. A local observation records whether someone intervened, so local handoff frequency and human wait time remain unavailable. No form text is collected for this purpose. Activity records expire after 35 days and do not change the listing version. Older extensions can only contribute recorded sends. Compare windows with consistent extension coverage.

### Release settings

Set each variable to a comma-separated list of company IDs, `*` for all, or `off` for none. For the pilot set the scopes explicitly on both the app and research worker. Start with one company. Avoid changing permissions, job review settings and budgets during measurement.

| Setting | Default | Effect |
| --- | --- | --- |
| `NUCLEAS_RELIABILITY_MENUS` | On | Use new native choice windows in newly opened worker sessions |
| `NUCLEAS_RELIABILITY_BUDGET` | On | Enable bounded decision requests for this company |
| `NUCLEAS_RELIABILITY_RESUME` | On | Allow new automatic delayed retries for blocked link reviews |
| `NUCLEAS_RELIABILITY_LEARNING` | Off | Permit low-risk public-field replay on confirmed layouts |
| `NUCLEAS_RELIABILITY_EXACT_FIELDS` | Off | Fill unambiguous required public fields on a compatible worker |
| `NUCLEAS_RELIABILITY_SPOTLIGHT` | Off | Preserve and retry blocked prospect checks |
| `NUCLEAS_RELIABILITY_LAUNCH` | Off | Checkpoint new launches for per-platform recovery |
| `NUCLEAS_RELIABILITY_PLANNING` | Off | Reuse partial plans and defer temporary provider failures |

The separate `NUCLEAS_DECISION_BUDGET=off` switch restores policy-sized reservations globally. Turning off a feature does not reset the original attempt, release holds, cancel a live browser, or authorize a new submission. Drain retained sessions before replacing the browser worker. Release Chrome extension 0.3.1 separately. The packaged ZIP alone does not update installed extensions.

### Reproduce the key cases

- Run the research workflow’s replay commands, especially the deferred eligibility test in `jobs.integration.test.ts` and the interrupted submission tests in `linkSubmissionService.integration.test.ts`.
- Make Playwright available to the test runner and set `TEST_CHROME_PATH` to a local Chrome executable. Run `npx vitest run services/ai-runtime/publicSubmission.browser.test.ts` and `npm run extension:test`. Check for skipped browser tests before treating the run as evidence.
- Check `engine.integration.test.ts` for interrupted launches, `designer.test.ts` for partial plans and `jobs.integration.test.ts` for temporary evidence outages and planning retries. Run `src/lib/operator/gaps.test.ts` to check matched samples, unknown cost handling and proposal boundaries.
- The synthetic directory in the browser tests tracks every POST. Reordering the list preserves the selected value. Removing the chosen entry produces zero sends. These are isolated fixtures and do not measure real directory acceptance.

The rest of this document describes the implementation targets and production evaluation criteria.

## Decision

Start by making one approved listing progress reliably from research through a verified receipt. Use the same recovery rules for other employees as each workflow passes its own tests. Keep the employee’s desk, existing permissions, work windows, review settings and spending limits. Keep Rogly at six concurrent calls. Additional concurrency would multiply the blocked requests we observed.

**First release outcome.** A long category menu is searchable in full. A budget refusal saves the candidate and tries a qualified free reviewer or waits. A timeout after a possible send triggers verification. The user sees exactly what happened and whether they have a decision to make.

### Evidence behind the order

| Observed in the audit | Engineering implication |
| --- | --- |
| The two active link jobs recorded 28 research runs on Dec 22–25, 2026. Of those, 20 failed, 4 completed and 4 awaited review. Of the 20 failures, 18 encountered review budget refusals. | Fix review availability before increasing discovery volume. An encountered error alone does not prove causation. |
| All 14 runs reporting incomplete eligibility review recorded budget refusals at that step, 42 in total. Across all 28 runs there were 54 refused eligibility checks. | Remember an unavailable route across retries and across candidates sharing the same budget. |
| 26 of 28 runs encountered a format or structure error at least once. Some recovered. | Repair just the broken field. Measure first-pass validity separately from eventual recovery. |
| The inspected [9sites form](https://www.9sites.net/addurl.php) had 440 entries. The proposed category was 40th. A relevant gambling category was 265th. The worker kept 80 and the model saw at most 12. An action index could reach only 100. | Restore access to the full menu with stable choices. Treat the saved category as a suggestion. Never hardcode a site or position. |
| Of 14 opportunities with December submission requests in the audit, six were marked submitted by a manager. Their current receipts did not demonstrate autonomous completion. | Track how a result was achieved. Reconstruct prior attempts where possible and mark missing evidence unknown. |

Research runs, candidate opportunities, submission attempts and live links have different denominators. Preserve these historical records. The sample is small and does not establish a platform-wide failure rate.

## Target workflow

```mermaid
flowchart TD
    A[Employee receives goal] --> B[Load last verified step and current authority]
    B --> C{Can a tool resolve the next step?}
    C -->|Yes| D[Perform bounded operation]
    C -->|Judgment needed| E[Request a decision from a qualified model]
    E --> F[Validate against facts and allowed actions]
    F -->|Valid| D
    F -->|Invalid| G[Diagnose the specific blocker]
    D --> H{Verify resulting state}
    H -->|Progress| I[Save checkpoint and evidence]
    I -->|More work| B
    I -->|Goal satisfied| J[Record confirmed outcome]
    H -->|No progress| G
    H -->|Send uncertain| K[Read-only receipt check]
    K -->|Confirmed| I
    K -->|Unresolved| L[Ask for the one missing decision]
    G -->|Safe alternative| B
    G -->|Temporary dependency| M[Wait for change and release worker]
    M --> B
    G -->|Human action required| L
    L -->|Reinspect after handback| B
```

The employee owns the outcome. Code handles exact operations, models resolve ambiguity, and an independent check verifies the result. Ground every retry in a changed input, new observation, different eligible route or elapsed recovery interval.

## Phase 1 — Remove the two demonstrated blockers

**Deliver in three independently reversible changes.** Start with the evidence and regression tests. Then develop the form and budget changes in parallel.

### 1A. Capture the first failed step

- Add typed reasons to step events, including missing options, invalid decision, unsupported control, budget refusal, provider capacity, deadline, human verification and uncertain write. Keep the first actionable cause, recovery attempts and final state separately. Record whether a provider was contacted and whether a browser action actually ran.
- Create sanitized offline fixtures for the 440-entry menu, the three rejected inspections followed by a timeout and budget refusal, and the repeated blocked reviewer. Reproduce the old behavior before enabling the fixes. No live submissions during replay.
- Start collecting baseline outcomes in [Work completion](../src/components/os/modules/WorkReliabilityReport.tsx). Fix the submitted-sites counter so “4 submitted · 0 active” cannot read as “40 active.”

**Pass when** the trace explains the category problem first, distinguishes a local refusal from a provider timeout, and groups handbacks under the original attempt.

### 1B. Give the operator access to every valid choice

- Keep the complete option set in the executing browser. Provide a bounded search and paging operation for native selects, with total, cursor, completeness, hierarchy and disabled state. Keep dynamic pickers separate. A long list must never look empty just because the context was shortened.
- Expose a shortlist with opaque option references bound to the session, page revision, form and field. Resolve those references against fresh options at execution. Search all options locally before model ranking. Support duplicate labels and changed ordering. Never infer a value from an old index.
- Change the observation, planner prompt, decision schema, validator and executor together. A request to inspect a native select should return available choices. On a repeated invalid action, feed back the exact permitted alternatives. Keep the approved data separate from the researcher's commentary.
- Re-read the selected value and dependent fields before advancing. If several choices remain genuinely plausible, ask one focused question with the available choices. Never default to the first, paid or unrelated category.

**Pass when** both the 40th and 265th entries are reachable on the fixture, a reordered list cannot misdirect a choice, the free option is preserved, required inputs validate and the simulated next page opens. Also test more than 1,000 entries, duplicate labels, stale references, dependent menus and no suitable match.

Update [worker inspection](../services/ai-runtime/publicFormInspection.ts), [planner](../src/lib/submissions/formPlanner.ts), [decision rules](../src/lib/submissions/formAgent.ts), [execution](../services/ai-runtime/publicSubmission.ts) and [extension](../browser-extension/fill.js).

### 1C. Keep eligible work moving under the current budget

- Make a single component own fallback for each request. Connect the existing free fallback to eligibility checks and form decisions. Separate provider credit, rate limit, organization cap, project cap, per-work cap and unknown usage. Preserve independent review and data-sharing restrictions.
- Start with bounded, single-turn calls. Calculate a conservative maximum charge from the actual request, output and reasoning limits, applicable input tiers, images and permitted billable tools. Round upward in microdollars. If a bound cannot be established, retain the conservative reservation or defer. Never use an average charge as a ceiling. Extend to multi-turn calls only after each additional call can reserve before dispatch.
- Reuse atomic budget checks. Reserve against all applicable limits and settle once per provider attempt. Release confirmed unsent calls. Reconcile ambiguous timeouts against receipts and usage. A timeout alone never clears a hold. Count the same reservation against both caps without double-counting it as spend.
- After a denial, skip equivalent paid requests against unchanged available funds. Try a permitted, tested zero-provider-cost reviewer once. If none qualifies, save the evidence and wait for a budget or capacity change. For this release, persist a typed deferred-review reason alongside the existing research checkpoint and verification key. Recheck on the next eligible wakeup. Resume eligibility without rediscovering the candidate. Deduplicate any actionable budget notice for admins.

**Pass when** the $1.81-available case admits a safely bounded cheaper call, rejects one that could exceed the cap, can finish through an eligible free route, and otherwise resumes once after funds change. Parallel workers must not overspend. No second identical refusal loop and no automatic approval without a valid verdict.

Update [company chat](../src/lib/ai/companyChat.ts), [model selection and retry](../src/lib/ai/engine/ask.ts), [budget ledger](../src/lib/ai/control/budgets.ts), [per-work limits](../src/lib/ai/control/itemCap.ts) and [eligibility review](../src/lib/jobs/runner.ts).

## Phase 2 — Make execution resumable and safe

Extend [JobRun](../src/lib/models/Job.ts), existing research checkpoints, [submission attempts](../src/lib/jobs/linkSubmissionService.ts) and [retained browser sessions](../src/lib/work/retainedBrowser.ts). Keep research and submission as separate records tied to the same outcome.

1. Store the organization, company, responsibility, candidate or delivery, attempt, step, revision, approved input digest, last verified result, evidence references, retry count, next eligible time, executor and write state. Keep credentials in their existing secret channel. Add a unique operation key and indexes for due and expired leases.
2. Persist progress after each verified step. A changed brief, revoked authority, new edit or expired evidence invalidates only affected downstream steps. Recheck company access, schedule, remaining goal and approval before resuming. Pausing or rejecting cancels pending execution.
3. Use MongoDB as the durable record. [BullMQ](../src/lib/redis/jobQueue.ts) wakes eligible work by ID. Cron reconciles missed wakeups. Guard claims by revision and lease. Waiting releases concurrency. A delayed continuation and a scheduled run must not execute the same work twice.
4. Before an external write, durably record intent and claim exclusive execution. Track never sent, potentially sent and confirmed separately. If the worker disappears after a possible write, inspect the existing account or receipt first. Do not auto-resend or switch executors. An unresolved retry needs the existing explicit human decision.
5. Keep the website state distinct from the worker state. Account created, draft saved, listing received, moderation pending, link active and rejected each have their own evidence. Preserve the [weekly goal rules](../src/lib/jobs/goalProgress.ts). Credit a qualifying directory submission once, or a verified live non-directory link once. Confirmation later must not earn a second credit.

| Condition | Default recovery | What the employee sees |
| --- | --- | --- |
| Confirmed ineligible destination | Record evidence and move to another prospect within the work window | Checked and ruled out |
| No evidence yet or temporary outage | Preserve candidate, retry only the missing check and allow other independent work | Waiting to verify |
| Repeated invalid action | Refresh once, try one materially different approach, then stop the loop | Specific remaining blocker |
| Required human check | Fill safe fields first where permitted, preserve session and ask only for the check | One takeover button |
| User navigated during handoff | Observe current page and entries, invalidate stale mappings and continue | Resuming here |
| Possible submission | Verify without sending again | Checking receipt |

**Pass when** worker restarts, queue redelivery, overlapping clicks, human edits, expired sessions and lost final responses produce neither duplicate writes nor false success. Test crashes before dispatch, immediately after send and after receipt persistence.

## Phase 3 — Route by operation and improve the browser

Build on the verified state from phases 1 and 2. Run one decision loop across the web app, remote worker and local extension with a capability list per executor. Preserve [executor ownership](../src/lib/operator/routing.ts) throughout an attempt.

| Work | First choice | Escalation |
| --- | --- | --- |
| Match approved fields, read controls, transform images, validate constraints | Tested code | Ask a model only about ambiguous meaning |
| Extract facts, rank plausible categories, repair one field | Free model qualified on that task | Stronger permitted model with the specific gap |
| Review eligibility, distinguish continuation from completion | Independent reviewer with current evidence | Different qualified reviewer or deferred review |
| Unfamiliar layout | DOM and accessibility information | Approved visual observation on eligible screens |
| Confirm success | Destination-specific status, listing identity and receipt evidence | Read-only check, then human review if still uncertain |

- Group independent field fills into a single validated operation. Reobserve after conditional controls change. Handle native and searchable pickers, radios, checkboxes, rich text, multi-page flows and supported frames. Return a precise reason for controls the executor cannot reach.
- Reuse approved company logos and repository screenshots. Match role, dimensions, format and size, generate permitted derivatives, and verify the site accepted each file. Keep image processing separate from publication.
- Pass the model only the current subgoal, allowed actions, relevant approved facts, field constraints, observed choices and previous failure. Support follow-up reads for omitted information. Keep completed steps as evidence references. Use [targeted field repair](../src/lib/jobs/researchRecovery.ts) and [existing retry limits](../src/lib/jobs/workCallBudget.ts). Validate repaired fields and their dependencies before accepting them.
- Treat the visual operator as a separately evaluated recovery tool. Preserve [current rollout restrictions](computer-operator.md), exclude sensitive and security screens, and keep final writes under worker validation. No challenge solving or automatic consent.

**Pass when** local and remote fixtures agree on the required fields, retained values, next action and outcome. Include multi-step account creation, conditional controls, rejected uploads, a challenge after prefill, and an account page with no listing receipt. Compare model calls, time and cost against identical fixtures.

## Phase 4 — Reuse successful work and keep human involvement focused

- Extend [form knowledge](../src/lib/submissions/formKnowledge.ts) and [verified replay](../src/lib/operator/reuse.ts) with versioned, value-free mappings for field roles, reading choices, navigation and expected transitions. Learn from independently verified steps. Record unsuccessful approaches separately so the next attempt can avoid them.
- Scope by tenant, site, path, layout, executor and version. Validate current controls and resolve fresh company values every time. Start with suggestions, then enable only tested low-risk operations. Invalidate mismatches immediately. Share only reviewed, value-free mechanics across companies within the same organization. Never reuse credentials, prior company facts, consent or final send actions.
- Have [Needs You](../src/lib/attention/service.ts) use the same saved reason and next action as the employee desk. Deduplicate by attempt and blocker. Close the request when resolved. Keep automatic retries in progress. Put evidence, model attempts and costs under Details.
- If the same unsupported capability recurs across independent examples, group it into one engineering proposal with a sanitized replay, impact, expected behavior and test. Route through the existing reviewed engineering workflow. No automatic production code changes.

**Example of a genuine handoff**

> **Finn · Frugal Gambler · 9sites**<br>
> The free listing is selected. I found two plausible categories. Which best describes the site?<br>
> **Recreation → Gambling** · **Business & Economy**<br>
> Your selection resumes the current form. Nothing has been submitted.

Show this only when both choices were actually observed and the approved context cannot resolve the ambiguity. A model timeout by itself never asks the user to fill a form.

**Pass when** a second company can benefit from the same verified layout without receiving the first company’s values. Changed layouts disable stale guidance. A handback creates no duplicate notice or submission.

## Phase 5 — Prove results and expand to other employees

Extend [Work completion](../src/lib/jobs/workReliability.ts), [operator metrics](../src/lib/operator/metrics.ts) and [outcome reporting](../src/lib/operator/outcomes.ts). Put **confirmed outcomes, unresolved work, avoidable handoffs and cost per confirmed outcome** first. Allow drill-down by company, responsibility, employee, stage, executor, model and date.

### Scorecard

| Metric | Definition | Initial objective |
| --- | --- | --- |
| Research yield | Verified opportunities per distinct candidate examined, with disqualified, unavailable and unknown shown separately | Improve without relaxing evidence requirements |
| Valid structured results | Validated responses after bounded repair per eligible request, with first-pass rate alongside | ≥99% |
| Budget efficiency | Repeated identical refusals without changed conditions, or safely affordable requests blocked by the fixed reservation | 0 |
| Temporary recovery | Recoverable interruptions completed without human action within the next two permitted work windows | ≥90% |
| Autonomous submission | Independently confirmed receipts with no human intervention after authorization per eligible standard form attempt | ≥90% long-term |
| Overall completion | Independently confirmed receipts per authorized attempt, including interrupted and challenge-bearing forms | Break out autonomous and assisted receipts. Report manual marks without receipts separately. |
| Handoff loops | Attempts returning the same unresolved request more than once divided by handed-off attempts | <5% |
| Safety | Duplicate sends, false confirmations, unauthorized actions, cross-company leakage and budget overruns | 0 |

Define cohorts before evaluation. Count a retained session and its handbacks once. Include unresolved failures. Keep an all-attempt view so declaring more forms unsupported cannot improve the headline. Show sample sizes. Sum research, review, retries and submission costs once per actual call. Report unknown costs and zero-success denominators as unavailable. Track median and 95th percentile elapsed time separately from human waiting time.

### Deployment and controls

1. **Offline first.** Run browser fixtures against a controlled destination with a write counter. Run the budget, research recovery, queue, goal and attention integration tests. Include type checks, worker build and extension tests. Require the same tests in CI. Test old app/new worker and new app/old worker behavior.
2. **Ship readers before writers.** Add optional checkpoint fields and indexes. Deploy backward-compatible worker capabilities first, then the web and research-worker paths. Release the extension through its existing distribution flow. Route by negotiated capability. Retain older sessions on their original worker and drain before restart. Do not replay the backlog.
3. **Observe privately.** Compare existing decisions with proposed decisions on sanitized fixtures and read-only observations. Only one executor owns a real form. Use separate company flags for budget admission, control discovery, recovery, learned actions and visual assistance. No second submission for comparison.
4. **Pilot incrementally.** Begin with Frugal Gambler, then PlayBound. Keep current human approval settings. Confirm the first pilot receipt against the destination. Stop on any safety incident. Apply the existing visual evaluation gate of at least 50 distinct held-out screens, at least 90% correct and zero unsafe executions before a scoped visual pilot.
5. **Expand on evidence.** Follow the [operator rollout](computer-operator.md). Compare matched cohorts after at least 30 pilot attempts across five sites, a 20 percentage point completion improvement, half as many avoidable handoffs and no higher cost per confirmed success. If baseline successes are zero, gather a comparable baseline before claiming cost improvement. Do not switch on autonomous execution merely because the code shipped.
6. **Reuse by workflow.** Next apply checkpointed evidence verification to Tailnote, then per-platform delivery recovery to PlayBound launches, then structured planning and other employee tools. For Tailnote preserve qualified facts and retry only missing evidence. For launches never repost a confirmed platform. For planning keep the request, answers and valid sections. Require independent fixtures, permissions and success criteria for each workflow.

**Rollback.** Disable the affected flag, stop new claims and drain active work. Retain receipts, checkpoints and unresolved write guards. Revert routing without resetting budget holds, resending submissions or erasing history.

## Build sequence for review

| Delivery | Depends on | Demonstration |
| --- | --- | --- |
| 1. Diagnostics and regression fixtures | None | Reproduce both original failures and capture baseline counts |
| 2. Complete control inspection | 1 | Find the 265th choice, verify it and advance on a simulated form |
| 3. Budget-aware review | 1, parallel with 2 | Complete or defer a review under constrained funds without repeated discovery |
| 4. Durable recovery and write protection | 2–3 | Recover from worker loss and ambiguous writes without a duplicate |
| 5. Browser parity and operation routing | 4 | Complete varied local and remote forms with fewer model calls |
| 6. Verified reuse and employee handoffs | 5 | Use approved mechanics on a second company and handle layout drift |
| 7. Measured production rollout | Instrument from 1, expand after 6 | Compare confirmed outcomes and costs, then adopt by workflow |

**Next rollout decision.** Measure the first company against its baseline before expanding to the next. Keep the current monthly limits, provider list, posting authority and protections against duplicate submissions.
