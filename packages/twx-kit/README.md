# twx-kit

Reads IBM Business Automation Workflow `.twx` exports into a plain, UI-independent model: BPDs, services, scripts, mappings, business objects, exposed process values, environment variables and undercover agents, each with its stable id and name.

It is shared by two tools in this repository:

- **Lanescope**, the read-only diagram viewer (`packages/lanescope`).
- **tw-mock** (planned), a test runner for server-side BAW scripts.

## Status

Used by Lanescope; not published yet, and the API is **not stable**. It reads the archive index and every object kind a test runner needs into the raw model (`src/model.ts`): BPDs, services, business objects, EPVs, environment variable sets and UCAs. Other kinds (participants, coach views, managed assets, ...) are unknown objects, their XML kept on request. See [docs/design.md](docs/design.md).

## What it provides

| Import | What |
| --- | --- |
| `twx-kit` | `openTwx` (the archive index at once, objects on demand), `TwxFile` (`readObject`, `readAll`, `issues`, `resolver`), the raw model types (`TwxArchive`, `TwxProcess`, `TwxService`, `TwxNode`, `TwxBusinessObject`, `TwxEpv`, `TwxEnvironmentVariableSet`, `TwxUca`, ...), `TwxResolver` (callee signatures, type and coach view names), `withNotMapped` and `isLiteralMapping` (mappings joined with a signature), `parseRef`, `localRef`, `SYSTEM_DATA_TYPES`, `TwxReadError`, `TwxLimits`. |
| `twx-kit/archive` | Reads a `.twx` archive under limits (file size, entry count, entry size, total size) into its index (`TwxArchive`): `META-INF/package.xml`, the BPD, service and business object files up front, other objects and the `package.xml` of packed toolkits on demand. `TwxReadError` for unreadable or oversized input. |
| `twx-kit/readers` | The object readers (`readBpd`, `readService`, `readBusinessObject`, `readEpv`, `readEnvironmentVariables`, `readUca`) and the element-level readers they share (scripts, mappings, parameters, variables, loops, diagram data), for consumers that parse object XML themselves. |
| `twx-kit/package-xml` | Reads `META-INF/package.xml`: project, branch, snapshot, toolkit dependencies, declared objects. |
| `twx-kit/zip` | Safe zip reading: the entry count checked before the archive is parsed, entries inflated under a byte budget with a CRC-32 check, unsafe entry names rejected. |
| `twx-kit/xml-guard` | Rejects XML with a DOCTYPE before any parser sees it (no entity expansion, no external entities). |
| `twx-kit/xml` | A small ordered element tree over fast-xml-parser, looked up by local names. |
| `twx-kit/text` | HTML documentation to plain text (`htmlToPlainText`, linear time, no DOM) and `docText` for BAW documentation fields. |
| `twx-kit/text-entries` | Every text file of an archive as path and text (`listTextEntries`, lazy), packed toolkits and other nested zips included (`toolkits/a.zip!/objects/…`, up to 3 levels), binary files skipped, the zip limits over the whole tree. For plain text search; nothing is parsed. |
| `twx-kit/testing` | A synthetic export built in memory (hand-written XML, no content of a real export) for this package's and its consumers' tests. Left out when the package is published. |

## Example

List the nodes of every BPD and how each UCA is started:

```ts
import { openTwx } from 'twx-kit';

const twx = await openTwx('example-app.twx');

for (const model of await twx.readAll()) {
  if (model.kind === 'bpd' && model.hasModel) {
    for (const node of model.nodes) console.log(model.name, '/', node.name, `(${node.kind}, lane ${node.laneId ?? '-'})`);
  }
  if (model.kind === 'uca') console.log(model.name, 'starts on', model.trigger.kind); // "message", "scheduled" or "unknown"
}
console.log(twx.issues.map((i) => i.code)); // e.g. "unknown-child" for an element the reader does not know
```

`twx.readObject(id)` reads one object on first use and caches it.

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
