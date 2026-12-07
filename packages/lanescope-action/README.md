# lanescope-action

A GitHub Action for repositories that keep IBM Business Automation Workflow `.twx` exports in git (to deploy them): on each pull request it compares the exports the pull request changes with a baseline (by default the pull request's target branch) and

- writes **one** pull request comment, updated on every push: per app, [twx-diff](../twx-diff)'s summary table and one collapsible section per changed object, each object and element linked into the report;
- attaches an **interactive HTML report** per app ([twx-diff-report](../twx-diff-report): diagrams with the changes marked, code diffs, tables) as a workflow artifact, uploaded unzipped so it opens in the browser;
- writes the same markdown to the **job summary**, always.

## Status

Private, version `0.0.0`, not published: no Marketplace listing and no release yet. Developed in this monorepo; `dist/` is built by `npm run build` and is not committed here. Until a release exists, build it from a checkout of this repository and use it by path (see [Development](#development)).

## Example workflow

```yaml
name: TWX diff
on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  twx-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: <the action>          # a release, or ./path/to/packages/lanescope-action once built
        with:
          baseline-tag: prod-*      # optional: compare with the newest prod-* tag instead of the target branch
```

No `actions/checkout` step is needed: the action fetches the commits it reads itself.

**Use `pull_request`, never `pull_request_target`.** `pull_request_target` runs with a token that can write to the repository and with the workflow of the target branch, while this action reads files of the pull request, which a fork controls; a crafted export would then be read with write access in reach. The action refuses to run on `pull_request_target`. With `pull_request`, a fork's pull request gets a read-only token: the action cannot comment, logs a warning, and the comparison is in the job summary.

## Permissions

| Permission | For |
| --- | --- |
| `contents: read` | `git fetch` of the head and the baseline |
| `pull-requests: write` | the pull request's files (`GET /repos/{owner}/{repo}/pulls/{pull_number}/files`, read) and its comment (`GET`, `POST /repos/{owner}/{repo}/issues/{issue_number}/comments`, `PATCH /repos/{owner}/{repo}/issues/comments/{comment_id}`) |

GitHub's [permissions for fine-grained tokens](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens) list the comment endpoints under both "Issues" and "Pull requests" (write): `pull-requests: write` is enough, `issues: write` is not needed. Uploading the reports needs no permission of the token (`actions/upload-artifact` uses the runner's own).

## Inputs

| Input | Default | What |
| --- | --- | --- |
| `github-token` | `${{ github.token }}` | For the REST API and `git fetch`. |
| `paths` | `**/*.twx` | Glob patterns of the exports, one per line or comma-separated: `**/` any folders (none too), `*` any characters but `/`, `?` one character. Case-sensitive. |
| `baseline-branch` | | Compare with the tip of this branch instead of the target branch. |
| `baseline-tag` | | Compare with the newest tag matching this pattern (`prod-*`). |
| `include-toolkits` | `false` | Also compare the objects inside toolkits whose snapshot changed (twx-diff's `includeToolkitContents`). |
| `report` | `true` | Attach the HTML reports. |
| `comment` | `true` | Write and update the comment. The job summary is written either way. |
| `fail-on-error` | `true` | Fail the job when an export cannot be read or compared. When `false` the error is a warning (and in the comment). |

## Outputs

| Output | What |
| --- | --- |
| `has-changes` | `true` when a compared app differs. |
| `report-path` | The report file (one app) or the folder of the reports (several); empty without reports. |
| `report-url` | The URL of each uploaded report, one per line, in the order of the apps. |
| `comment-url` | The comment's URL; empty when none was written. |
| `result-json` | The path of twx-diff's JSON result (`schemaVersion` 1); empty when nothing was compared. |

## What is compared

- **Which apps.** The pull request's changed files (with the old path of a rename) that match `paths` name the apps to report: every app or toolkit that a changed export holds, on either side. Nothing else is reported: a pull request that changes other exports only does not mention an app it did not touch.
- **Pairing by app, not by path.** An export's file name changes with each snapshot (`App - 1.2.twx` → `App - 1.3.twx`); git shows that as a removal and an addition. For each reported app, every export of the head and of the baseline is paired by the project in its `package.xml` (twx-diff's `appKey`), so the two files are one app compared. Toolkit exports pair the same way, as apps of their own. An app only the head has is added, one only the baseline has removed.
- **Two exports of one reported app on one side** are an error that names both files ("The head holds two exports of Loans (LOANS): Loans - 1.2.twx and Loans - 1.3.twx. Keep one export per app."): delete the old one in the same pull request. An export that the pull request does not change and that cannot be read is skipped with a warning.

## Baseline

| Input | Baseline |
| --- | --- |
| none | The tip of the pull request's target branch (`main` in GitHub Flow, for example `prod` in Git Flow). |
| `baseline-branch: prod` | The tip of that branch. |
| `baseline-tag: prod-*` | The newest tag matching the pattern, newest **in version order of the tag names**: runs of digits compare as numbers, so `prod-10` is newer than `prod-9` and `prod-2026.12.1` newer than `prod-2026.11.30`, as `git tag --sort=version:refname` sorts them. Tag dates are not used (a tag moved later would otherwise win). `*` does not match `/`. Annotated tags are followed to their commit. No match is an error. |

Both inputs together are an error. The comment's last line names the baseline: `baseline: tag prod-10 (1a2b3c4) · head: 5d6e7f8`.

## The comment

- One comment, found again by the hidden marker `<!-- lanescope-action -->` at its start and updated on every push (a bot's comment with the marker first). Several apps are sections of the same comment.
- First the report links ("Open the interactive report"), then twx-diff's markdown, then the versions and the baseline. GitHub removes `target="_blank"` from links in comments, so a link cannot be made to open a new tab; the line under the report links suggests Cmd/Ctrl+click.
- **No code.** Scripts and mappings appear by their location and line counts only ("Script: changed (+2 −1 lines)"); the code is in the HTML report. A comment is easy to copy, quote and notify about, and a script can hold endpoints, credentials or customer data that the reviewers of a pull request should open deliberately, not get in their notifications; it also keeps the comment short.
- Object titles, element lines, calls and callers link into the report: `<report url>#object=<object id>&node=<element id>` (twx-diff-report's deep links). Without a report (`report: false`, or an app past the fifth) they link to the sections inside the comment.
- At most 65,536 characters (GitHub's limit): object sections are dropped from the end, in their stable order, and a line says how many ("12 more objects, see the full report").
- Every name from an export goes through twx-diff's escaping (markdown and HTML; `@` and `#` cannot mention or link).
- When the pull request no longer changes an export, an earlier comment is replaced by "No TWX changes in this PR anymore."; without an earlier comment none is written.
- When an export cannot be read or compared, the comment says why ("The TWX comparison failed: …").

## The reports

One self-contained HTML file per app (no network request, its own Content Security Policy), uploaded with `actions/upload-artifact` v7 and `archive: false`: GitHub then serves the file itself, so the link opens it in the browser (a GitHub login is needed). `archive: false` takes one file per upload, so `action.yml` has one upload step for each of the first five apps; reports past the fifth go into one zipped artifact (`twx-diff-reports-more`), which the comment links as a download. Artifacts are kept for the repository's retention period.

## Git and Git LFS

The action does not rely on the job's checkout or its depth: it makes a repository of its own in the runner's temp folder and fetches the head and the baseline with `git fetch --depth=1` (the token as an HTTP header in git's environment, never on a command line). Files are read as bytes with `git cat-file`, up to twx-kit's file size limit.

A `.twx` stored with **Git LFS** is a pointer in git. When `git lfs` is installed (GitHub-hosted runners have it), the action replaces the pointer by the object (`git lfs smudge`, the same token); otherwise the run fails with "… is a Git LFS pointer and git-lfs is not installed on the runner", and what to do.

## Security and limits

- The token is never logged, written to a file or put on a command line. Inputs reach the action's scripts through the environment, never inside a `run:` script.
- Network: the GitHub REST API (`GITHUB_API_URL`) and git to `GITHUB_SERVER_URL`, nothing else; the reports load nothing.
- twx-kit's limits apply unchanged (file size, entries, entry size, total size, so a zip bomb stops; a DOCTYPE in `package.xml` is refused).
- A pull request lists at most 3,000 files through the API; changes past that are not seen.
- Node.js 20 or later on the runner's PATH (GitHub-hosted runners have it); otherwise the action sets up Node.js 24 with `actions/setup-node`.

## Architecture

| Part | What |
| --- | --- |
| `action.yml` | A composite action: `prepare` (compare, write the reports and `result.json`), `actions/upload-artifact` per report, `finish` (comment, summary, outputs). The bundle runs twice because only `actions/upload-artifact` uploads an unzipped artifact and gives its URL, which the comment needs. |
| `src/core/` | Platform-independent: finding and pairing exports, the comparison (twx-diff), the reports (twx-diff-report), the comment text, reading git (`git.ts`). It talks to a platform through `PlatformAdapter` (`src/core/types.ts`): `head`, `resolveBaseline`, `changedFiles`, `listFiles`, `readFile`, `upsertComment`, `writeSummary`, `setOutput`, `log`. ESLint keeps `src/core` from importing an adapter. |
| `src/github/` | The GitHub adapter: the `pull_request` event, the REST API (a small `fetch` client, no dependency), git with the token, `$GITHUB_OUTPUT`, `$GITHUB_STEP_SUMMARY` and workflow commands. `dryRun.ts`: the same without the API, writing to files. |
| `src/main.ts` | The command line of the bundle: `lanescope-action prepare\|finish [--platform github] [--dry-run <folder>]`. |

Bitbucket Data Center is planned as another adapter (`--platform bitbucket-dc`): its pull request's changed files and comment through its REST API, the same git reading, a report published as a build artifact, run from a CI step instead of `action.yml`.

## Development

```sh
npm run build -w lanescope-action      # dist/lanescope-action.cjs (one file, ~4.4 MB, the report page inside)
npm test -w lanescope-action
```

Tests (`npm test` at the root) build small git repositories in temp folders (the "remote" fetched over `file://`) with twx-diff's synthetic exports, and run both halves against a fake GitHub API on a local HTTP server: pairing by app identity, baseline branch and tags, the comment updated and not duplicated, two apps, the length limit, a read-only token, Git LFS with and without git-lfs (a fake `git-lfs`), unreadable exports and a zip bomb. `test/local.test.ts` builds the bundle and runs it with `--dry-run` on the real pair under `<repo root>/local/fixtures/pairs` (skipped without it); the comment, summary, outputs and report go to `local/output/lanescope-action/dry-run/`.

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
