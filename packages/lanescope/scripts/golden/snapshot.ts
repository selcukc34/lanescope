// Behaviour snapshot of Lanescope's reading pipeline, for refactorings that
// must not change what the viewer shows (see ../golden.mjs, which bundles and
// runs this file).
//
// For every .twx under <repo root>/local/fixtures/ (subfolders included) and
// every Bob file of test/fixtures/synthetic/bob/, writes one JSON file with:
//   - the ProcessPackage the reader builds (processes, data types, warnings,
//     source; paths relative to the repository root),
//   - for a TWX, what its callee diagram source gives: the service list, and
//     for each service its openability and the diagram read on demand,
//   - the BPMN DI XML of every process, sub-process level and callee diagram
//     after layout (or the error the layout reports).
// And one JSON file per pair of versions (compare__<pair>.json): what the
// comparison gives for every process of the newer one (the Changes tab).
// Object keys are sorted, arrays keep their order and ids are written as read,
// so the same input gives the same bytes. Writes only to the output folder it
// is given (under local/).

import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { readProcessPackage } from '../../src/bpmn/bpmnReader';
import { toDiagramXml } from '../../src/bpmn/diagram';
import { readBpmnPackage } from '../../src/input/bpmnInput';
import { comparedProcess, compareVersions, type VersionNames } from '../../src/diff/compare';
import type { Process, ProcessPackage } from 'lanescope-core/model';
import { subProcessDiagram, subProcessLevelId } from 'lanescope-core/sub-process';
import { readTwxPackage } from '../../src/twx/twxFile';

/** Options of the diagram export (src/views/viewerSession.ts) with "Hide generated flow labels" off: every label and lane is kept. */
const DIAGRAM_OPTIONS = { hideGeneratedFlowLabels: false, hideEmptyLanes: false } as const;

/** JSON with sorted object keys; undefined values are left out, Maps become sorted objects. */
export function stableJson(value: unknown): string {
  const normalise = (v: unknown): unknown => {
    if (v instanceof Map) return normalise(Object.fromEntries([...v.entries()].map(([k, x]) => [String(k), x])));
    if (Array.isArray(v)) return v.map(normalise);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[key];
        if (x !== undefined && typeof x !== 'function') out[key] = normalise(x);
      }
      return out;
    }
    return v;
  };
  return `${JSON.stringify(normalise(value), null, 2)}\n`;
}

function errorText(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** BPMN DI XML of a process and of each of its sub-process levels, by level id. */
async function diagrams(process: Process, prefix: string, out: Record<string, unknown>): Promise<void> {
  const write = async (key: string, p: Process) => {
    try {
      const { xml, warnings } = await toDiagramXml(p, DIAGRAM_OPTIONS);
      out[key] = { warnings, xml };
    } catch (err) {
      out[key] = { error: errorText(err) };
    }
  };
  await write(prefix, process);
  for (const node of process.nodes) {
    if (node.kind !== 'subProcess') continue;
    const levelId = subProcessLevelId(node);
    const sub = subProcessDiagram(process, levelId);
    if (sub) await write(`${prefix} > ${levelId}`, sub);
  }
}

async function snapshot(pkg: ProcessPackage, repoRoot: string): Promise<unknown> {
  const { calleeDiagrams, ...rest } = pkg;
  const source = { ...rest.source, path: path.relative(repoRoot, rest.source.path).split(path.sep).join('/') };
  const out: Record<string, unknown> = { package: { ...rest, source } };
  const xml: Record<string, unknown> = {};
  for (const process of pkg.processes) await diagrams(process, `process ${process.id}`, xml);
  if (calleeDiagrams) {
    const list = calleeDiagrams.list();
    const services: Record<string, unknown> = {};
    for (const entry of list) {
      const openability = calleeDiagrams.openability(entry.id);
      let diagram: unknown;
      try {
        diagram = await calleeDiagrams.read(entry.id);
      } catch (err) {
        diagram = { error: errorText(err) };
      }
      services[entry.id] = { diagram, key: calleeDiagrams.key(entry.id), name: calleeDiagrams.name(entry.id), openability };
      const process = (diagram as { process?: Process } | undefined)?.process;
      if (process) await diagrams(process, `callee ${entry.id}`, xml);
    }
    out.callees = { list, services };
  }
  out.diagramXml = xml;
  return out;
}

function twxFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return twxFiles(full);
    return e.isFile() && e.name.toLowerCase().endsWith('.twx') ? [full] : [];
  });
}

/** What the Changes tab gets for one pair of versions: the comparison of every process of `current` with `base` (src/diff/compare), showScripts on. */
async function comparisonSnapshot(base: ProcessPackage, current: ProcessPackage, names: VersionNames): Promise<unknown> {
  const versions = await compareVersions(base, current, names);
  const out: Record<string, unknown> = {};
  for (const process of current.processes) {
    const d = comparedProcess(versions, base, current, process, { showScripts: true });
    out[process.id] = d ?? { note: 'no matching process' };
  }
  return out;
}

/** Pairs of versions compared: the committed Bob versions, and the real exports that are there (base first). */
function comparisonPairs(repoRoot: string, bobDir: string): Array<{ name: string; base: string; current: string }> {
  const local = (name: string) => path.join(repoRoot, 'local', 'fixtures', name);
  const bob = (name: string) => path.join(bobDir, name);
  const pairs = [
    { name: 'bob-v1-v2', base: bob('order-delivery-process.zip'), current: bob('order-delivery-process.v2.zip') },
    { name: 'bob-v2-v1', base: bob('order-delivery-process.v2.zip'), current: bob('order-delivery-process.zip') },
    { name: 'twx-diff-base-head', base: local('pairs/diff-base.twx'), current: local('pairs/diff-head.twx') },
    { name: 'twx-diff-head-base', base: local('pairs/diff-head.twx'), current: local('pairs/diff-base.twx') },
    { name: 'twx-no-toolkits-full', base: local('order-delivery-process.no-toolkits.twx'), current: local('order-delivery-process.twx') },
    { name: 'mixed-bob-twx', base: bob('order-delivery-process.zip'), current: local('order-delivery-process.no-toolkits.twx') },
  ];
  return pairs.filter((p) => existsSync(p.base) && existsSync(p.current));
}

const readAny = async (file: string): Promise<ProcessPackage> =>
  file.toLowerCase().endsWith('.twx') ? readTwxPackage(file) : readProcessPackage(await readBpmnPackage(file));

/** Writes the snapshots into outDir (emptied first); returns the files written. */
export async function writeSnapshots(repoRoot: string, packageDir: string, outDir: string): Promise<string[]> {
  const fixtures = path.join(repoRoot, 'local', 'fixtures');
  const bobDir = path.join(packageDir, 'test', 'fixtures', 'synthetic', 'bob');
  const inputs = [
    ...twxFiles(fixtures).sort().map((file) => ({ file, kind: 'twx' as const })),
    ...readdirSync(bobDir)
      .filter((n) => /\.(bpmn|zip)$/i.test(n))
      .sort()
      .map((n) => ({ file: path.join(bobDir, n), kind: 'bob' as const })),
  ];
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const written: string[] = [];
  for (const { file, kind } of inputs) {
    const rel = path.relative(repoRoot, file).split(path.sep).join('/');
    let content: unknown;
    try {
      const pkg = kind === 'twx' ? await readTwxPackage(file) : await readProcessPackage(await readBpmnPackage(file));
      content = { input: rel, ...(await snapshot(pkg, repoRoot) as object) };
    } catch (err) {
      content = { error: errorText(err), input: rel };
    }
    const name = `${rel.replace(/^local\/fixtures\//, '').replace(/[/\\]/g, '__')}.json`;
    writeFileSync(path.join(outDir, name), stableJson(content));
    written.push(name);
    console.log(`golden: ${rel}`);
  }
  for (const pair of comparisonPairs(repoRoot, bobDir)) {
    let content: unknown;
    try {
      content = await comparisonSnapshot(await readAny(pair.base), await readAny(pair.current), { base: path.basename(pair.base), current: path.basename(pair.current) });
    } catch (err) {
      content = { error: errorText(err) };
    }
    const name = `compare__${pair.name}.json`;
    writeFileSync(path.join(outDir, name), stableJson(content));
    written.push(name);
    console.log(`golden: compare ${pair.name}`);
  }
  return written;
}
