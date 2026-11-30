# twx-kit

Reads IBM Business Automation Workflow `.twx` exports into a plain, UI-independent model: BPDs, services, scripts, mappings, business objects, exposed process values, environment variables and undercover agents, each with its stable id and name.

It is shared by two tools in this repository:

- **Lanescope**, the read-only diagram viewer (`packages/lanescope`).
- **tw-mock** (planned), a test runner for server-side BAW scripts.

## Status

Work in progress. The API is **not stable** and the package is not published. Today it holds the raw model types (`src/model.ts`) and the archive infrastructure Lanescope reads exports with; the readers into the raw model follow. See [docs/design.md](docs/design.md) for the plan.

## What it provides

| Import | What |
| --- | --- |
| `twx-kit` | Raw model types (`TwxArchive`, `TwxProcess`, `TwxService`, `TwxNode`, ...). Types only. |
| `twx-kit/archive` | Reads a `.twx` archive under limits (file size, entry count, entry size, total size): `META-INF/package.xml`, the BPD, service and business object files up front, other objects and the `package.xml` of packed toolkits on demand. `TwxReadError` for unreadable or oversized input. |
| `twx-kit/package-xml` | Reads `META-INF/package.xml`: project, branch, snapshot, toolkit dependencies, declared objects. |
| `twx-kit/zip` | Safe zip reading: the entry count checked before the archive is parsed, entries inflated under a byte budget with a CRC-32 check, unsafe entry names rejected. |
| `twx-kit/xml-guard` | Rejects XML with a DOCTYPE before any parser sees it (no entity expansion, no external entities). |
| `twx-kit/xml` | A small ordered element tree over fast-xml-parser, looked up by local names. |
| `twx-kit/text` | HTML documentation to plain text (`htmlToPlainText`, linear time, no DOM) and `docText` for BAW documentation fields. |

## Example

```ts
import { readTwxFile } from 'twx-kit/archive';
import { readPackageXml } from 'twx-kit/package-xml';

const archive = await readTwxFile('example-app.twx');
const info = archive.packageXml ? readPackageXml(archive.packageXml) : undefined;
console.log(info?.project.name, info?.dependencies.length, archive.objects.size);
```

## License

Apache-2.0. Not affiliated with, endorsed by or sponsored by IBM. IBM and Business Automation Workflow are trademarks of International Business Machines Corporation.
