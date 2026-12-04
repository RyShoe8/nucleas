# Desktop interaction and visual conventions

The floating bar is the visual reference: graphite-green materials, mint accents, clear icons, tactile controls, short hover feedback. Share controls, not entire layouts.

## Screen responsibilities

- Work: company queue → selected result → decision. Evidence/history and settings stay one click away. Preserve selected run and unsaved drafts when changing views.
- Needs You: personal requests first. Snooze sits with each request; email preferences stay collapsed until requested. Counts and access rules come from the existing attention service.
- Company: company/section switcher in the title area; overview for business health, analytics for exploration, work for decisions, team for ownership, library for source material, settings for setup. Keep status tied to saved records, not inferred from successful runs.
- Ask: readable conversation and a distinct composer. Questions and answers have different treatments. Model/evidence detail remains secondary to the answer.
- Comms: accounts → message list → reader. Preserve unread/read/replied shading, adjustable columns, HTML email isolation, and account permissions.
- Tools: choose Capture or Create, then use that tool's purpose-built editor. A recording in progress remains reachable. Creative editors retain their specialized controls.
- Settings: persistent categories for routing, budgets, spend; compact tabs in narrow windows. Keep existing charts and data definitions.

## Shared controls

`src/styles/nucleas-tokens.css` owns tokens. The desktop packaging script copies it to the native renderer; do not independently maintain that generated copy. Legacy global tokens remain unchanged; the new material is scoped to `body.nucleas-os`.

`nucleas-apps.css` owns shared app controls. Primary buttons identify the next action; neutral buttons are alternatives; danger buttons identify destructive or rejection actions. Avoid wrapping every piece of text in a card. Use tabular numerals for tables and preserve the existing graph components.

`SurfaceIcon` supplies small code-native SVGs. `SurfaceMenu` portals to the document body, clamps to the viewport, supports Escape, arrow keys, Home/End, and returns focus on selection. Do not position new menus inside a clipped scrolling container.

No continuous animation or polling is added for decoration. Use short state/hover transitions, and honor reduced motion. Existing hidden-window lifecycle behavior remains in control of rendering and subscriptions.

## Verification

Check both native-sized and narrow windows, keyboard navigation, retained drafts, and menu edges. Exercise real actions separately from visual fixtures; fixtures do not verify live account data or external writes.

## Deep editing flows

- Marketing strategy uses Strategy, Search, AI citations, Social, and Review & use sections. Priority pages have named URL, purpose, and keyword fields rather than requiring JSON editing.
- Employee profiles separate Identity, Guidance, and Review & assignment. Hidden required fields reveal their section when validation fails; switching sections does not discard edits.
- Brand Voice puts the editable persona first, with writing samples, generation, and sources in disclosures. Approval and saving keep their existing persistence and authorization behavior.
- Articles have Write and Preview views. Save and Copy stay visible; secondary actions use the shared menu.
- Submission packets stay inside the work result, with readable fields and individual copy actions. The retained browser remains the place to handle interruptions; a public link does not restore that session.
- Audio, video, and animation retain their specialized canvases and timelines with shared studio framing. Embedded third-party editor internals are not replaced by generic forms.

The local browser fixture verified desktop and 390px layouts, section draft retention, structured priority-page editing, required-field recovery, and the absence of runtime errors. This is not an authenticated end-to-end verification of every company or provider workflow.

## Connections and meetings

Analytics setup supports multiple GA4 properties from a single Google account. The selection is saved atomically, protected against taking another company's resources, and retained on reauthorization. Changing properties clears obsolete Analytics observations and starts a historical refresh. Reports sum property-level daily values, retain host breakdowns, and explain that users are not deduplicated between properties. Failed properties invalidate the report rather than silently reducing totals.

GAM revenue sources stay accessible even when no observations exist. Revenue includes an explicit per-channel reporting status, checked date range, selected websites, and refresh action. This makes an empty report distinguishable from a failed or never-run report; visibility alone does not verify earnings.

Meeting setup starts with the agenda, followed by participants and a single start action. The plan and discussion use distinct surfaces. Narrow meeting windows stack the panels based on the window's content width, not the desktop viewport.

## Office surroundings and operational screens

The office canvas, world layout, sprites, actor movement and recreation mechanics are preserved. Only surrounding DOM controls changed: Apps menu, destination menu, selection inspector, management form styling and zoom capsule. Selection panels fit their content and become bottom panels on mobile. Menus use the viewport-clamped portal and keyboard navigation shared with other apps.

Company browsing has a searchable directory and one Add menu, preserving owned/client distinctions and permissions. Build review exposes allowed decisions and errors before plan details; the underlying approval and pull-request actions remain unchanged. Budgets present remaining funds and spending controls before voice usage detail, keeping provider balances and alerts intact.

Office controls were checked against a local fixture with the scene intentionally omitted, plus camera, interaction, office-state and architecture regression tests. This is not a visual reapproval of the production scene or a check of live office data.

## Completed surface audit

The registered module entry points have been audited. Visible launchers and saved deep links use the shared desktop materials; compatibility entries (Needs You, Mail, Growth, Marketing, Brand Voice and Team) continue to route to their existing specialized surfaces. Today and Talk keep their focused layouts with updated controls. The scene renderer remains untouched.

Model settings lead with cost levels and actual routing. Quality checks and benchmark/catalog tools are disclosures rather than long introductory screens. Spending retains the standard daily chart, exposes the top five rows per breakdown, and offers Show all without truncating the remaining data. Content navigation uses the shared keyboard-accessible, draft-retaining tabs. Company knowledge and files retain their own editors with consistent reading surfaces. Primary-accent buttons and badges use dark text for contrast, including connection dialogs and communication composers.

Validation: full TypeScript check; lint of modified UI files (one pre-existing image-element warning); 31 route/window/answer/analytics/schedule tests; desktop test suite; browser fixtures for menus, retained drafts, deep editors, office controls, spending expansion and model-setting disclosures at desktop and narrow sizes. No authenticated production writes or new packaged desktop release were performed. Third-party embedded creative editors retain their own internal UI, with Nucleas framing around them.

### Work detail completion

Run history now has concise result rows, separate status badges, explicit loading/empty states and direct navigation to the saved run. Timing settings separate schedule mode, outcome target and permitted work hours; seven-day controls fit narrow windows. Result editing has its own readable writing surface and formatting toolbar. Reference attachments display complete wrapped filenames. Scheduling schema behavior and historical-run navigation remain unchanged. Targeted schedule tests, lint, TypeScript and a 390px browser interaction fixture passed.

## One chart standard

All desktop time-series graphs use `TimeSeriesChart`, including Company Overview, Analytics summaries/details and AI Spend. Do not add miniature SVG trends or hide chart controls at small heights. Keep Trend/Bars, date inspection, exact values, missing-data gaps and source-aware formatting. Metric-card grids adapt to the containing window with a readable minimum width rather than desktop viewport breakpoints.
