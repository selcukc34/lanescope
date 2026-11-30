# Changelog

## Unreleased

### Added

- Raw model types (`src/model.ts`) for the contents of a `.twx` export, with a design note (`docs/design.md`). No readers yet; the API is not stable.
- Loop and multi-instance settings on calls, tasks, script tasks and sub-processes (`TwxLoop`), and the element name of a reader issue (`TwxIssue.element`, for `unknown-child`).
