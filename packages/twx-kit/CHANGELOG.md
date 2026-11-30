# Changelog

## Unreleased

### Added

- Raw model types (`src/model.ts`) for the contents of a `.twx` export, with a design note (`docs/design.md`). No readers yet; the API is not stable.
- Loop and multi-instance settings on calls, tasks, script tasks and sub-processes (`TwxLoop`), and the element name of a reader issue (`TwxIssue.element`, for `unknown-child`).
- BPD pre- and post-assignments (`TwxAssignment`), activity conditions with their on/off flag (`TwxActivityCondition`), the type of a mapped value, the correlation parameter of a message event, and per-environment values of environment variables.
- Loops follow BAW's `loopSettings` (standard: condition and maximum; multi-instance: sequential, instances, flow condition, completion condition, cancel remaining); UCA triggers map `schedType` to `message` or `scheduled`; message throw events keep their input mappings.
- The archive infrastructure, moved from Lanescope: TWX archive reading with limits (`twx-kit/archive`), `package.xml` (`twx-kit/package-xml`), safe zip reading (`twx-kit/zip`), the DOCTYPE guard (`twx-kit/xml-guard`), the XML element tree (`twx-kit/xml`) and HTML to plain text (`twx-kit/text`), with their tests.
- Model checked against a catalog of the TWX format: service-flow condition order (`TwxFlow.conditionOrder`), BPD instance correlators, complex and event-based gateway settings, shadow services and business objects, heritage human services (processType 3), managed files (`TwxManagedAsset`), more object kinds and the export's `buildId`.
