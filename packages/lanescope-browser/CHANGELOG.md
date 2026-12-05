# Changelog

## 0.1.0 — Unreleased

### Added

- Side panel for Chrome and Edge (Manifest V3) next to BAW Process Designer: reads the branch open in Designer from the tab's URL, asks for that BAW origin on a click, finds the branch's process app and downloads the branch tip with the browser session (progress, Cancel, Refresh). Nothing is downloaded when no single app holds the branch, and an export whose `package.xml` names another app or branch is dropped.
- Messages for a missing session (401 / 403), 404, 406, server and network errors, with the technical part under Details.
- **Open a .twx file…** reads an export from disk the same way.
- **Raw XML search** over every file of the export, packed toolkits included (Match case, Whole word, XML entities decoded, at most 2000 matches), grouped by file and named after the objects; a result opens a read-only XML view at its line.
