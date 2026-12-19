# Changelog

## 1.0.0 (unreleased)

### Added

- First version of the GitHub Action (composite): on `pull_request` it compares the `.twx` exports a pull request changes with a baseline (the target branch, `baseline-branch`, or the newest tag matching `baseline-tag` in version order), paired by app identity, not by path.
- One pull request comment, found by a hidden marker and updated on each push: twx-diff's markdown without code, objects and elements linked into the report (`#object=…&node=…`), the report links first (with a Cmd/Ctrl+click tip for a new tab), twx-diff's version and the baseline last, within 65,536 characters. "No TWX changes in this PR anymore." when a pull request stops changing exports.
- One self-contained HTML report per app (twx-diff-report) uploaded unzipped (`actions/upload-artifact` v7, `archive: false`), the sixth and later in one zipped artifact; the same markdown in the job summary, always.
- Inputs `github-token`, `paths`, `baseline-branch`, `baseline-tag`, `include-toolkits`, `report`, `comment`, `fail-on-error`; outputs `has-changes`, `report-path`, `report-url`, `comment-url`, `result-json`.
- Reading git without the job's checkout (`git fetch --depth=1`, `git cat-file`), Git LFS pointers through `git lfs smudge` or a clear error; a read-only token (a fork) is a warning, not a failure; `pull_request_target` is refused.
- A platform-independent core (`src/core`, `PlatformAdapter`) and the GitHub adapter (`src/github`), with a dry run (`--dry-run`) that writes the comment to a file.
- `THIRD_PARTY_NOTICES.txt`: the npm packages inside the bundle, with their licences.
