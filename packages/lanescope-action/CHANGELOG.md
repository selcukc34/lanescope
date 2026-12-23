# Changelog

## Unreleased

### Changed

- Needs Node.js 22 or later on the runner (was 20; Node.js 20 reached end-of-life in April 2026): with an older Node.js on `PATH`, the action sets up Node.js 24. The bundle is built for `node22`.

## 1.0.0 - 2026-12-19

First release.

### Added

- On `pull_request`, compares the `.twx` exports a pull request changes with a baseline: the target branch, another branch (`baseline-branch`), or the newest tag matching a pattern in version order (`baseline-tag`). Exports are paired by app, not by path, so the next snapshot of an app under a new file name is compared with the previous one.
- One pull request comment, updated on each push: per app, a summary table and one collapsible section per changed object, each object and element linked into the report; no code (scripts and mappings by their line counts only); at most 65,536 characters. "No TWX changes in this PR anymore." when a pull request stops changing exports.
- One self-contained interactive HTML report per app (diagrams with the changes marked, code diffs, tables), attached unzipped as a workflow artifact so it opens in the browser; reports past the fifth app in one zipped artifact. The same summary in the job summary, always.
- Inputs `github-token`, `paths`, `baseline-branch`, `baseline-tag`, `include-toolkits`, `report`, `comment`, `fail-on-error`; outputs `has-changes`, `report-path`, `report-url`, `comment-url`, `result-json`.
- No checkout step needed (the action fetches the commits it reads); exports stored with Git LFS are read through `git lfs`.
- A fork's pull request (read-only token) is a warning, not a failure; `pull_request_target` is refused.
- `THIRD_PARTY_NOTICES.txt`: the packages bundled in the action, with their licences.
