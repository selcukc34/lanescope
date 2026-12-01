# twx-kit

Reads IBM Business Automation Workflow `.twx` exports into a plain, UI-independent model: BPDs, services, scripts, mappings, business objects, exposed process values, environment variables and undercover agents, each with its stable id and name.

It is shared by two tools in this repository:

- **Lanescope**, the read-only diagram viewer (`packages/lanescope`).
- **tw-mock** (planned), a test runner for server-side BAW scripts.

## Status

Work in progress. The API is **not stable** and the package is not published. It reads the archive index and **services** into the raw model (`src/model.ts`); Lanescope reads exports with it. BPDs, business objects, EPVs, environment variables and UCAs are read as unknown objects until their readers follow. See [docs/design.md](docs/design.md).

## What it provides

| Import | What |
| --- | --- |
| `twx-kit` | `openTwx` (the archive index at once, objects on demand), `TwxFile` (`readObject`, `readAll`, `issues`, `resolver`), the raw model types (`TwxArchive`, `TwxService`, `TwxNode`, ...), `TwxResolver` (callee signatures, type and coach view names), `withNotMapped` and `isLiteralMapping` (mappings joined with a signature), `parseRef`, `localRef`, `SYSTEM_DATA_TYPES`, `TwxReadError`, `TwxLimits`. |
| `twx-kit/archive` | Reads a `.twx` archive under limits (file size, entry count, entry size, total size) into its index (`TwxArchive`): `META-INF/package.xml`, the BPD, service and business object files up front, other objects and the `package.xml` of packed toolkits on demand. `TwxReadError` for unreadable or oversized input. |
| `twx-kit/readers` | Element-level readers (scripts, mappings, parameters, variables, loops, diagram data, a service object) for consumers that walk object XML themselves. |
| `twx-kit/package-xml` | Reads `META-INF/package.xml`: project, branch, snapshot, toolkit dependencies, declared objects. |
| `twx-kit/zip` | Safe zip reading: the entry count checked before the archive is parsed, entries inflated under a byte budget with a CRC-32 check, unsafe entry names rejected. |
| `twx-kit/xml-guard` | Rejects XML with a DOCTYPE before any parser sees it (no entity expansion, no external entities). |
| `twx-kit/xml` | A small ordered element tree over fast-xml-parser, looked up by local names. |
| `twx-kit/text` | HTML documentation to plain text (`htmlToPlainText`, linear time, no DOM) and `docText` for BAW documentation fields. |
| `twx-kit/testing` | A synthetic export built in memory (hand-written XML, no content of a real export) for this package's and its consumers' tests. Left out when the package is published. |

## Example

List the scripts of every service in an export:

```ts
import { openTwx } from 'twx-kit';

const twx = await openTwx('example-app.twx');
console.log(twx.archive.package?.project.name, twx.archive.objects.length);

for (const entry of twx.archive.objects.filter((o) => o.kind === 'service' && o.inArchive)) {
  const service = await twx.readObject(entry.id); // read on first use, then cached
  if (service?.kind !== 'service') continue;
  for (const node of service.nodes) {
    if (node.kind === 'script' && node.script) console.log(service.name, '/', node.name, `(${node.script.kind})`, node.script.text);
    if ('preAssignment' in node && node.preAssignment) console.log(service.name, '/', node.name, '(pre)', node.preAssignment.text);
  }
  for (const flow of service.flows) {
    if (flow.condition) console.log(service.name, '/', flow.name || flow.id, `(condition ${flow.conditionOrder ?? '-'})`, flow.condition.text);
  }
}
console.log(twx.issues.map((i) => i.code)); // e.g. "unknown-child" for an element the reader does not know
```

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
