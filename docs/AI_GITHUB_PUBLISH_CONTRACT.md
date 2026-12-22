# GitHub publish contract

How Nucleas changes a linked GitHub repository. GitHub is the sync point: local machines stay current with `git pull` after a merge.

## Data model

Collection: `AiProjectRepository` (scoped by `organizationId` + `projectId`).

| Field | Notes |
| --- | --- |
| `host` | `'github'` |
| `owner`, `repo`, `defaultBranch` | Binding path |
| `installationId` | Nullable until GitHub App install is connected |
| `publishMode` | `'pull_request'` |

Do not overload Project social `github` links or `devUrl`.

## Repository binding

- `GET/PUT /api/projects/[id]/ai/repository` reads and updates the binding (PUT requires a project manager). Validation is `projectRepositorySchema` in [`src/lib/ai/githubPublish.ts`](../src/lib/ai/githubPublish.ts).
- The project AI panel shows owner, repo, default branch and connection status (`configured`, `awaiting_app_install` or `github_not_configured`).

## IDE direct push (Phase 1)

The Nucleas IDE can **commit and push to `defaultBranch`** after one human confirmation:

- `POST /api/projects/[id]/ai/ide/publish` with `{ confirm: true, message, files[] }`
- Requires project manager, repository binding, `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY`, and `installationId`
- Fail-closed: never invents commit SHAs or URLs
- See [`docs/IDE_UI.md`](./IDE_UI.md)

## Server secrets (env)

Documented for deployment; never sent to the browser:

- `GITHUB_APP_ID`
- `GITHUB_APP_PRIVATE_KEY`
- (future) webhook secret as needed

## Building auto-confirm (opt-in, per company)

Building → pick a company → **Auto-confirm: open and merge when checks pass**. Managers only. When it is on:

- A build approved after the switch was turned on carries `autoConfirm: true`.
- When that build finishes, it opens its own pull request. The cron sweep retries one whose request was lost.
- `advanceAutoMerges` squash-merges the pull request once all of these hold: GitHub reports it `clean`, every check run and commit status has finished green, at least one exists, and it has been open for five minutes. Rules: `src/lib/building/mergeDecision.ts`.
- A failed check, a conflict, a closed pull request, or no checks after an hour hands it back to a person (`pullRequest.autoMerge: false`).
- Automated callers can pass `autoApprove` to `startCodeChange`. The Game integrator does this to request dedicated server recipes. Their plan is queued as soon as it passes review, but only when the company has auto-confirm on.
