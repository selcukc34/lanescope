# Lanescope TWX diff

A GitHub Action for repositories that keep IBM Business Automation Workflow `.twx` exports in git. On each pull request it compares the exports the pull request changes with a baseline (by default the target branch) and writes **one** pull request comment, updated on every push: per app, a summary table and a collapsible section per changed object (processes, services, activities, flows, scripts, mappings, toolkits). Each object links into an **interactive HTML report** (diagrams with the changes marked, code diffs, tables), attached to the run as a workflow artifact that opens in the browser. The same summary goes to the job summary.

> This repository is a release mirror of [`packages/lanescope-action`](https://github.com/selcukc34/lanescope/tree/main/packages/lanescope-action) in [selcukc34/lanescope](https://github.com/selcukc34/lanescope); issues and pull requests go there.

![The pull request comment: the report link, a table of added, removed and changed objects per kind, the toolkits, and one collapsible section per changed object](https://raw.githubusercontent.com/selcukc34/lanescope-action/v1.0.0/docs/images/pr-comment.png)

![The HTML report: the summary of an app's changes, the list of changed objects, and a process diagram with the changed activity marked](https://raw.githubusercontent.com/selcukc34/lanescope-action/v1.0.0/docs/images/report.png)

## Usage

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
      - uses: selcukc34/lanescope-action@v1
        with:
          baseline-tag: prod-*   # optional: compare with the newest prod-* tag instead of the target branch
```

No `actions/checkout` step is needed: the action fetches the commits it reads itself. `@v1` follows the latest 1.x release; to pin an exact version, use `@v1.0.0` or the full commit sha of that tag.

## Permissions

| Permission | For |
| --- | --- |
| `contents: read` | `git fetch` of the head and the baseline |
| `pull-requests: write` | the pull request's changed files and its comment |

`issues: write` is not needed. Uploading the reports needs no permission of the token (`actions/upload-artifact` uses the runner's own).

## Inputs

<!-- action-docs:inputs -->
| Input | Default | Required | Description |
| --- | --- | --- | --- |
| `github-token` | `${{ github.token }}` | no | Token for the REST API (the pull request's files and its comment) and for git fetch. Needs contents read and pull-requests write. |
| `paths` | `**/*.twx` | no | Glob patterns of the exports, one per line or comma-separated: `**/` any folders (none too), `*` any characters but `/`, `?` one character. Case-sensitive. |
| `baseline-branch` |  | no | Compare with the tip of this branch instead of the pull request's target branch. |
| `baseline-tag` |  | no | Compare with the newest tag matching this pattern (for example `prod-*`), newest in version order of the tag names. Not together with `baseline-branch`. |
| `include-toolkits` | `false` | no | Also compare the objects inside toolkits whose snapshot changed. |
| `report` | `true` | no | Attach the interactive HTML report (one workflow artifact per app, unzipped). |
| `comment` | `true` | no | Write (and update) the pull request comment. The job summary is written either way. |
| `fail-on-error` | `true` | no | Fail the job when an export cannot be read or compared. When `false`, the error is a warning and in the comment. |
<!-- /action-docs -->

## Outputs

<!-- action-docs:outputs -->
| Output | Description |
| --- | --- |
| `has-changes` | `true` when a compared app differs. |
| `report-path` | The report file (one app) or the folder of the reports (several apps); empty without reports. |
| `report-url` | The URL of each uploaded report, one per line, in the order of the apps. |
| `comment-url` | The URL of the pull request comment; empty when none was written. |
| `result-json` | The path of twx-diff's JSON result (`schemaVersion` 1); empty when nothing was compared. |
<!-- /action-docs -->

## Baseline

| Input | Baseline |
| --- | --- |
| none | The tip of the pull request's target branch. |
| `baseline-branch: prod` | The tip of that branch. |
| `baseline-tag: prod-*` | The newest tag matching the pattern, newest in version order of the tag names (`prod-10` is newer than `prod-9`; tag dates are not used). `*` does not match `/`. No match is an error. |

Both inputs together are an error. The comment's last line names the baseline and the head commit.

## Pairing by app

An export's file name changes with each snapshot (`App - 1.2.twx` → `App - 1.3.twx`). The action pairs the exports of the head and of the baseline by the app in their `package.xml`, not by path, so the two files are one app compared. Toolkit exports pair the same way. Two exports of one changed app on one side are an error that names both files: keep one export per app.

## Pull requests from forks, and `pull_request_target`

**Use `pull_request`, never `pull_request_target`.** `pull_request_target` runs with a token that can write to the repository, while this action reads files of the pull request, which a fork controls. The action refuses to run on `pull_request_target`.

With `pull_request`, a fork's pull request gets a read-only token: the action cannot comment, logs a warning, and the comparison is in the job summary.

## Why the comment holds no code

Scripts and mappings appear by their location and line counts only ("Script: changed (+2 −1 lines)"); the code is in the HTML report. A comment is easy to copy, quote and notify about, and a script can hold endpoints, credentials or customer data that reviewers should open deliberately rather than receive in their notifications.

## The reports

One self-contained HTML file per app (no network request, its own Content Security Policy), uploaded unzipped so the link opens it in the browser (a GitHub login is needed). The first five apps get a report each; reports past the fifth go into one zipped artifact. Artifacts are kept for the repository's retention period.

## Privacy

The action talks only to the GitHub API; exports never leave the runner except as the workflow artifact. It reads the exports with git in the runner's temp folder, sends nothing elsewhere, and the reports load nothing. The token is never logged, written to a file or put on a command line.

## Git LFS

A `.twx` stored with Git LFS is a pointer in git. When `git lfs` is installed (GitHub-hosted runners have it), the action fetches the object with the same token; otherwise the run fails with a message that says what to do.

## Limits

- A pull request lists at most 3,000 changed files through the API; changes past that are not seen.
- A comment holds at most 65,536 characters: object sections are dropped from the end and a line says how many ("12 more objects, see the full report").
- Exports are read with size limits (file, entries, total), so a crafted archive stops early.
- Node.js 22 or later on the runner (GitHub-hosted runners have it); otherwise the action sets up Node.js 24.

## License

Apache-2.0 ([LICENSE](LICENSE)); the bundled packages and their licences are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). Changes: [CHANGELOG.md](CHANGELOG.md). Security: [SECURITY.md](SECURITY.md).

Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
