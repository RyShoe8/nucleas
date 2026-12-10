# AI GitHub publish contract

Fail-closed contract for linking a Nucleas project to a GitHub repository and opening a pull request from an accepted, sandbox-verified artifact.

## Product rules

- Remote sandbox (when available) produces the change; **GitHub is the sync point**. Local machines stay current with `git pull` after merge.
- User action this stretch: **Accept** (artifact) then **Open pull request** (one click). Building has an opt-in per-company **auto-confirm** (below) that opens and merges on green; artifact publishing does not.
- Publish mode is **`pull_request` only**.
- No pull request from unverified artifacts (`executionVerified !== true`).
- Accepting a review **does not** open a PR by itself.

## Data model

Collection: `AiProjectRepository` (scoped by `organizationId` + `projectId`).

| Field | Notes |
| --- | --- |
| `host` | `'github'` |
| `owner`, `repo`, `defaultBranch` | Binding path |
| `installationId` | Nullable until GitHub App install is connected |
| `publishMode` | `'pull_request'` |

Do not overload Project social `github` links or `devUrl`.

## APIs

- `GET/PUT /api/projects/[id]/ai/repository` — read/update binding (PUT requires project manager). Validation via `projectRepositorySchema` in [`src/lib/ai/githubPublish.ts`](../src/lib/ai/githubPublish.ts).
- `POST /api/projects/[id]/ai/reviews/[reviewId]/publish` — attempt publish.

### Publish preconditions (ordered)

1. Review accepted
2. Artifact `executionVerified`
3. Repository binding present
4. Server GitHub App credentials configured (`GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY`)
5. `installationId` connected for the binding

Otherwise the handler returns **blocked** with a sanitized reason and **`pullRequestUrl: null`**. It never invents a PR URL.

When all gates pass but Octokit create-ref / create-PR is not wired yet, status remains blocked with `publish_unavailable`.

## IDE direct push (Phase 1)

Separately from artifact PR publish, the Nucleas IDE can **commit and push to `defaultBranch`** after one human confirmation:

- `POST /api/projects/[id]/ai/ide/publish` with `{ confirm: true, message, files[] }`
- Requires project manager, repository binding, `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY`, and `installationId`
- Fail-closed: never invents commit SHAs or URLs
- See [`docs/IDE_UI.md`](./IDE_UI.md)

Artifact **Open pull request** remains gated by acceptance + `executionVerified` as above.

## Server secrets (env)

Documented for deployment; never sent to the browser:

- `GITHUB_APP_ID`
- `GITHUB_APP_PRIVATE_KEY`
- (future) webhook secret as needed

## UI

- Project AI panel: repository owner/repo/default branch + connection status (`configured` / `awaiting_app_install` / `github_not_configured`).
- Artifact detail: **Open pull request** after acceptance; surfaces the blocked reason when publish cannot succeed.
- IDE: review diff → **Approve commit & push** to default branch (see IDE direct push above).

## Building auto-confirm (opt-in, per company)

Building → pick a company → **Auto-confirm: open and merge when checks pass**. Managers only. When it is on:

- A build approved after the switch was turned on carries `autoConfirm: true`.
- When that build finishes, it opens its own pull request. The cron sweep retries one whose request was lost.
- `advanceAutoMerges` squash-merges the pull request once all of these hold: GitHub reports it `clean`, every check run and commit status has finished green, at least one exists, and it has been open for five minutes. Rules: `src/lib/building/mergeDecision.ts`.
- A failed check, a conflict, a closed pull request, or no checks after an hour hands it back to a person (`pullRequest.autoMerge: false`).
- Automated callers can pass `autoApprove` to `startCodeChange`. The Game integrator does this to request dedicated server recipes. Their plan is queued as soon as it passes review, but only when the company has auto-confirm on.
