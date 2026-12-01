# Changelog

## Unreleased

### Added

- Readers and API: `openTwx(path | bytes, options)` reads the archive index (`TwxArchive`, with every declared or present object) at once; `TwxFile.readObject(id)` reads an object into the raw model on first use and caches it, `readAll()` reads every object, `issues` collects what the readers report. Services are read into `TwxService` (steps, flows, scripts with their kind, pre/post scripts, mappings as written, gateway condition order, error events, integration steps and external service operations, coach controls and boundary events, classic positions, EPV links); other object kinds are `TwxUnknownObject` for now (their raw XML on request).
- `TwxResolver` (callee signatures, type names, coach view names) and the activity readers, moved from Lanescope and turned into raw model readers; `withNotMapped` joins mappings with a callee's signature; `isLiteralMapping`.
- Reader rule: a child element that is neither read nor skipped on purpose is an `unknown-child` issue; a container element that is not a known step is a `TwxUnknownNode`; classic and BPMN2 parameters and variables are merged by id (`model-mismatch` issue when they disagree).
- `twx-kit/testing`: the synthetic export, moved from Lanescope, with new services for the raw model readers; `twx-kit/readers` for the element-level readers.

- Raw model types (`src/model.ts`) for the contents of a `.twx` export, with a design note (`docs/design.md`). No readers yet; the API is not stable.
- Loop and multi-instance settings on calls, tasks, script tasks and sub-processes (`TwxLoop`), and the element name of a reader issue (`TwxIssue.element`, for `unknown-child`).
- BPD pre- and post-assignments (`TwxAssignment`), activity conditions with their on/off flag (`TwxActivityCondition`), the type of a mapped value, the correlation parameter of a message event, and per-environment values of environment variables.
- Loops follow BAW's `loopSettings` (standard: condition and maximum; multi-instance: sequential, instances, flow condition, completion condition, cancel remaining); UCA triggers map `schedType` to `message` or `scheduled`; message throw events keep their input mappings.
- The archive infrastructure, moved from Lanescope (the archive reader now produces `TwxArchive` and `TwxPackageInfo` directly): TWX archive reading with limits (`twx-kit/archive`), `package.xml` (`twx-kit/package-xml`), safe zip reading (`twx-kit/zip`), the DOCTYPE guard (`twx-kit/xml-guard`), the XML element tree (`twx-kit/xml`) and HTML to plain text (`twx-kit/text`), with their tests.
- Model checked against a catalog of the TWX format: service-flow condition order (`TwxFlow.conditionOrder`), BPD instance correlators, complex and event-based gateway settings, shadow services and business objects, heritage human services (processType 3), managed files (`TwxManagedAsset`), more object kinds and the export's `buildId`.
