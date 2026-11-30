# Company and work navigation

The Company workspace has four primary destinations: Overview, Work, Team, and Library. Company details, Connections, and Activity & receipts sit under Settings. Existing About, Setup, Connections, Activity, and Team links remain compatible. The Office and native launcher are unchanged.

## Creating work

Give work has three steps: describe the outcome, confirm the suggested approach, and prepare the agreement. Suggestions use the existing planning route with the company profile, approved strategy, connected systems, and active employees. If the planner is unavailable, the form identifies its fallback as defaults. It never invents target pages or starts external actions.

Preparation retains the existing authorization boundaries. A recurring assignment still requires approval of its detailed plan and sample before the schedule becomes enabled. Ongoing page work requires its budget and activation; approving a draft does not count as verifying the live page. Passing live assessments retain the 30-day rest period. Code and creative work continue to use their dedicated editors.

## Reviewing work

`WorkPanel` and `WorkSurface` provide one result/evidence/settings hierarchy for company, employee, Inbox, and legacy job entry points. Work lists keep ongoing responsibilities together with one-off and recurring assignments. Child jobs for individual responsibility targets appear inside that responsibility rather than duplicating it in the list.

Work & result shows the deliverable and the next decision. Evidence & history contains sources, quality checks, model paths, prior drafts, and paginated run history. Work settings contains owner, brief, cadence, result policy, publishing/submission controls, and a link to the shared AI budgets. Schedule enabled is separate from Working, Needs review, or a failed attempt.

Generic text results support Markdown editing and preview. Dedicated Voice, marketing plan, social publishing, casino intake, and other specialist editors retain their native behavior. Result edits preserve source links and the original model output/review. They invalidate the previous review and require a new human decision. Saves and decisions compare the run's editor revision; stale or concurrent edits receive a conflict. History retains the original model result plus recent revisions, capped at 20 snapshots per run. The run-history index returns 20 summaries at a time; full results and snapshots are fetched on demand, with tenant and company access checks.

## Navigation and performance

Visited screens retain unsaved drafts, filters, and scroll positions using React Activity. Hidden screens suspend effects and polling. Work lists poll only while visible, and only active work uses the faster detail refresh. Historical notification targets retain their native run, delivery, and opportunity IDs. Review screens remain inline, including on phones; the Library uses a compact selector on small screens.

## Validation

Regression coverage includes scoped access, draft revision conflicts, stale approvals, history pagination, schedule reapproval, responsibility budgets, attention routing, proposal fallback, and legacy deep links. Local browser fixtures exercise retained edits, save/approve, guided creation, and desktop/mobile layouts without model calls or production writes.
