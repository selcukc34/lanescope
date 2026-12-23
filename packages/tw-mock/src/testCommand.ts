// `tw-mock test [paths...]`: runs the YAML test files (*.tw.yaml).
//
//   paths        files or folders; none: the "tests" folder of
//                tw-mock.config.json (else ./tests), every *.tw.yaml below
//   the export   "twx:" in the file (relative to it); else the one .twx in the
//                "exports" folder of tw-mock.config.json (else ./exports)
//
// Each export is opened once. Each case runs on a tw of its own; a case that
// fails does not stop the others. Output: the cases by file (✓ / ✗ / ○
// skipped) and why
// each failed, in sentences; the line of a script that failed is quoted on
// the terminal only (never in --json, --junit or the results file; in the
// HTML report only with --report-include-code).
// Coverage (coverage.ts) is in the results file, the report and one line of
// the summary: which scripts, pre/post assignments and gateway flows of the
// objects tested ran in at least one case.
// Exit code: 0 every case passed, 1 a case failed, 2 a test file, the
// configuration or an export could not be used.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { loadTwx, SIGNATURE_NOT_READABLE, type TwMockApp } from './app';
import { ASSUMED_LENIENT } from './convert';
import { coverageOf, totalCoverage } from './coverage';
import { TwMockError } from './errors';
import { expandCases, runScenario, type CaseResult, type RanStep, type ScenarioResult } from './scenario';
import { parseSnapshotFile, renderSnapshotFile, type CaseSnapshot } from './snapshot';
import { writeInside } from './paths';
import { renderReport } from './report';
import { coverageLine, RESULTS_SCHEMA, type Coverage, type ObjectCoverage, type ResultsExport, type ResultsSummary, type TestResults } from './results';
import { flowObjectsOf } from './scripts';
import { VERSION } from './version';
import { dataFlow, type DataFlow } from './dataFlow';
import { impactOf, impactSentences, type CaseImpact, type IndexedCase } from './impact';
import { inputsFingerprint, parseScaffoldMeta } from './scaffoldMeta';
import { findByIdentity, type TwMockRef } from './identity';
import { stepsOf, type StepKind } from './scenario';
import { parseScenarioYaml, TwMockScenarioFileError, type ScenarioFile, type ScenarioFileProblem } from './yamlScenario';

export interface TestOptions {
  /** The folder relative paths are read against. */
  cwd: string;
  /** Files or folders; none: the tests folder. */
  paths?: readonly string[];
  /** Run only the cases whose name contains this text (any case). */
  filter?: string;
  /** Write the result as JSON on stdout instead of text. */
  json?: boolean;
  /** Write JUnit XML to this file. */
  junit?: string;
  /** Write the results file here (default .tw-mock/tw-mock-results.json); false: none. */
  results?: string | false;
  /** Write the result of each case without expect as its snapshot. */
  updateSnapshots?: boolean;
  /** A case with neither expect nor a snapshot fails. */
  ci?: boolean;
  /** Logs and warnings of every case. */
  verbose?: boolean;
  /** Write the HTML report to this file. */
  report?: string;
  /** Quote script lines and conditions in the report (as the terminal does). */
  reportIncludeCode?: boolean;
  /** Coverage also lists the services and BPDs of the exports that no test file names (0 %). */
  coverageAll?: boolean;
}

export interface TestIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** The default results file, relative to the current folder. */
export const DEFAULT_RESULTS = path.join('.tw-mock', 'tw-mock-results.json');

export { RESULTS_SCHEMA };

/** tw-mock.config.json. */
export interface Config {
  exports: string;
  tests: string;
}

/** What one test file gave. */
interface FileRun {
  /** Relative to cwd, with "/". */
  file: string;
  twx?: string;
  app?: TwMockApp;
  problems: ScenarioFileProblem[];
  result?: ScenarioResult;
  parsed?: ScenarioFile;
  /** Snapshot file: what was written to it (new snapshots; with --update-snapshots also changed ones and removals). */
  snapshotFile?: string;
  snapshotsWritten?: number;
  snapshotsRemoved?: number;
  /** Stored snapshots no case without expect has the name of (removed with --update-snapshots). */
  obsoleteSnapshots?: string[];
  /** The names of the cases that ran with the inputs scaffold wrote (its sidecar's fingerprint). */
  placeholders?: Set<string>;
  /** Per case name: the steps that read what it changed. */
  impact?: Map<string, CaseImpact[]>;
}

/** Runs the test files; returns the exit code. */
export async function runTests(options: TestOptions, io: TestIo): Promise<number> {
  const cwd = options.cwd;
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const config = readConfig(cwd);
  const files = discover(options.paths ?? [], config, cwd);
  const apps = new Map<string, Promise<TwMockApp>>();
  const runs: FileRun[] = [];

  for (const file of files) {
    const run: FileRun = { file: rel(cwd, file), problems: [] };
    runs.push(run);
    try {
      run.parsed = parseScenarioYaml(readFileSync(file, 'utf8'), run.file);
    } catch (err) {
      run.problems.push(...problemsOf(err));
      continue;
    }
    let twxPath: string;
    try {
      twxPath = run.parsed.twx !== undefined ? path.resolve(path.dirname(file), run.parsed.twx) : findExport(config, cwd);
      run.twx = rel(cwd, twxPath);
    } catch (err) {
      run.problems.push({ ...twxAt(run.parsed), message: messageOf(err) });
      continue;
    }
    if (!existsSync(twxPath)) {
      run.problems.push({ ...twxAt(run.parsed), message: `${run.twx}: no such file${run.parsed.twx !== undefined ? ' (twx: is relative to the test file)' : ''}.` });
      continue;
    }
    let app: TwMockApp;
    try {
      if (!apps.has(twxPath)) apps.set(twxPath, loadTwx(twxPath));
      app = await (apps.get(twxPath) as Promise<TwMockApp>);
      run.app = app;
    } catch (err) {
      run.problems.push({ ...twxAt(run.parsed), message: `${run.twx}: ${messageOf(err)}` });
      continue;
    }
    const snapshotPath = snapshotPathOf(file);
    let snapshots: Map<string, CaseSnapshot> | undefined;
    if (existsSync(snapshotPath)) {
      try {
        snapshots = parseSnapshotFile(readFileSync(snapshotPath, 'utf8'), rel(cwd, snapshotPath));
      } catch (err) {
        if (!options.updateSnapshots) {
          run.problems.push({ message: messageOf(err) });
          continue;
        }
      }
    }
    run.result = runScenario(app, run.parsed.scenario, { filter: options.filter, snapshots, updateSnapshots: options.updateSnapshots, ci: options.ci, writeNewSnapshots: !options.ci });
    writeSnapshots(run, snapshotPath, snapshots, options, cwd);
    run.placeholders = placeholderCases(run, path.join(path.dirname(snapshotPath), `${path.basename(file).replace(TEST_FILE, '')}.scaffold.yaml`));
    for (const c of run.result.cases) {
      if (c.status === 'error' && c.errorAt) {
        const pos = run.parsed.positionOf(c.errorAt);
        if (pos) c.failures = c.failures.map((f) => `line ${pos.line}:${pos.column}: ${f}`);
      }
      // A failed expectation names where it is written: "(tests/quote.tw.yaml:14:9)".
      if (c.status === 'failed' && c.failureAt) {
        for (const [i, at] of c.failureAt) {
          const pos = run.parsed.positionOf(['cases', c.index, 'expect', ...at]);
          if (pos && c.failures[i] !== undefined) c.failures[i] = `${c.failures[i]} (${run.file}:${pos.line}:${pos.column})`;
        }
      }
    }
  }

  addImpact(runs);
  const coverage = coverageOfRuns(runs, options.coverageAll === true);
  const durationMs = Date.now() - started;
  const summary = summarize(runs);
  const document = resultsDocument(runs, startedAt, durationMs, summary, coverage);
  if (options.json) io.stdout(`${JSON.stringify(document, null, 2)}\n`);
  else io.stdout(renderText(runs, summary, durationMs, options, coverage));
  if (options.junit !== undefined) writeFile(path.resolve(cwd, options.junit), renderJunit(runs, durationMs));
  if (options.results !== false) writeFile(path.resolve(cwd, options.results ?? DEFAULT_RESULTS), `${JSON.stringify(document, null, 2)}\n`);
  if (options.report !== undefined) {
    const forReport = options.reportIncludeCode ? resultsDocument(runs, startedAt, durationMs, summary, coverage, true) : document;
    writeFile(path.resolve(cwd, options.report), renderReport(forReport, { includeCode: options.reportIncludeCode === true }));
  }
  return summary.fileErrors > 0 || summary.errors > 0 ? 2 : summary.failed > 0 ? 1 : 0;
}

/** Where the file names its export (nothing when it does not). */
function twxAt(parsed: ScenarioFile): { line?: number; column?: number } {
  return parsed.twx !== undefined ? (parsed.positionOf(['twx']) ?? {}) : {};
}

/** tw-mock.config.json in `cwd` (defaults for what it does not set; none: the defaults). */
export function readConfig(cwd: string): Config {
  const file = path.join(cwd, 'tw-mock.config.json');
  const config: Config = { exports: 'exports', tests: 'tests' };
  if (!existsSync(file)) return config;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new TwMockError(`tw-mock.config.json is not valid JSON: ${messageOf(err)}`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new TwMockError('tw-mock.config.json is not a JSON object.');
  for (const key of ['exports', 'tests'] as const) {
    const value = (data as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value === '') throw new TwMockError(`tw-mock.config.json: "${key}" is a folder name (text).`);
    config[key] = value;
  }
  return config;
}

const TEST_FILE = /\.tw\.ya?ml$/i;
const SKIPPED_FOLDERS = new Set(['node_modules', '__snapshots__', '.git', '.tw-mock']);

function discover(paths: readonly string[], config: Config, cwd: string): string[] {
  const roots = paths.length > 0 ? paths : [config.tests];
  const out: string[] = [];
  for (const p of roots) {
    const full = path.resolve(cwd, p);
    if (!existsSync(full)) throw new TwMockError(paths.length > 0 ? `${p}: no such file or folder.` : `no test folder: ${p}/ does not exist (tw-mock init makes it; or give test files).`);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  const unique = [...new Set(out)].sort();
  if (unique.length === 0) throw new TwMockError(`no test files (*.tw.yaml) in ${roots.join(', ')}.`);
  return unique;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return SKIPPED_FOLDERS.has(e.name) ? [] : walk(full);
      return e.isFile() && TEST_FILE.test(e.name) ? [full] : [];
    });
}

function findExport(config: Config, cwd: string): string {
  const dir = path.resolve(cwd, config.exports);
  const found = existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.twx')) : [];
  if (found.length === 1) return path.join(dir, found[0]);
  if (found.length === 0) throw new TwMockError(`no export: give twx: <file> in the test file, or put the one .twx in ${config.exports}/.`);
  throw new TwMockError(`${found.length} exports in ${config.exports}/ (${found.sort().join(', ')}): give twx: <file> in the test file.`);
}

/** <folder of the test>/__snapshots__/<name without .tw.yaml>.snap.yaml */
export function snapshotPathOf(testFile: string): string {
  return path.join(path.dirname(testFile), '__snapshots__', `${path.basename(testFile).replace(TEST_FILE, '')}.snap.yaml`);
}

/**
 * Stores what the run gave: every new snapshot (a case without expect and
 * without one); with --update-snapshots also the changed ones, and the
 * obsolete snapshots are removed (stored names that no case without expect
 * of the file has: a case removed or renamed, or one that now has expect).
 * Without --update-snapshots (or with --filter) an obsolete snapshot is
 * only reported. With --ci nothing is written.
 */
function writeSnapshots(run: FileRun, snapshotPath: string, stored: Map<string, CaseSnapshot> | undefined, options: TestOptions, cwd: string): void {
  const result = run.result as ScenarioResult;
  const scenario = (run.parsed as ScenarioFile).scenario;
  // The names come from the file (every case, filtered out or not), so a --filter run finds the same obsolete snapshots.
  const snapshotCases = new Set(expandCases(scenario).filter((c) => c.expect === undefined).map((c) => c.name));
  const obsolete = [...(stored?.keys() ?? [])].filter((name) => !snapshotCases.has(name));
  if (options.ci) {
    run.obsoleteSnapshots = obsolete;
    return;
  }
  const fresh = new Map(
    result.cases.filter((c) => c.status === 'passed' && (c.snapshotStatus === 'written' || (options.updateSnapshots && c.snapshotStatus !== undefined))).map((c) => [c.name, c.snapshot] as const),
  );
  const keep = new Map(stored ?? []);
  let removed = 0;
  // --update-snapshots removes them, but not with --filter: accepting one case's change touches nothing else.
  if (options.updateSnapshots && !options.filter) {
    for (const name of obsolete) {
      keep.delete(name);
      removed++;
    }
  } else {
    run.obsoleteSnapshots = obsolete;
  }
  for (const [name, snap] of fresh) keep.set(name, snap);
  const changed = result.cases.some((c) => c.snapshotStatus === 'written' || c.snapshotStatus === 'updated') || removed > 0;
  if (!changed) return;
  const order = expandCases(scenario).map((c) => c.name);
  const entries = [...keep.entries()].sort(([a], [b]) => rank(order, a) - rank(order, b));
  writeInside(path.dirname(path.dirname(snapshotPath)), path.join('__snapshots__', path.basename(snapshotPath)), renderSnapshotFile(path.basename(run.file), entries));
  run.snapshotFile = rel(cwd, snapshotPath);
  run.snapshotsWritten = result.cases.filter((c) => c.snapshotStatus === 'written' || c.snapshotStatus === 'updated').length;
  run.snapshotsRemoved = removed;
}

function rank(order: string[], name: string): number {
  const i = order.indexOf(name);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

function writeFile(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function problemsOf(err: unknown): ScenarioFileProblem[] {
  if (err instanceof TwMockScenarioFileError) return [...err.problems];
  return [{ message: messageOf(err) }];
}

function messageOf(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  if (e?.code === 'ENOENT') return `${path.basename(e.path ?? '')}: no such file.`;
  if (e?.code === 'EACCES') return `${path.basename(e.path ?? '')}: permission denied.`;
  if (e?.code === 'EISDIR') return `${path.basename(e.path ?? '')}: is a folder.`;
  return err instanceof Error ? err.message : String(err);
}

function rel(cwd: string, file: string): string {
  const r = path.relative(cwd, file);
  return (r.startsWith('..') || path.isAbsolute(r) ? path.basename(file) : r).split(path.sep).join('/');
}

type Summary = ResultsSummary;

// --- Placeholders and impact ------------------------------------------------

/** The cases that ran with their inputs as scaffold wrote them (the fingerprint in the scaffold sidecar). */
function placeholderCases(run: FileRun, metaPath: string): Set<string> {
  const out = new Set<string>();
  if (!existsSync(metaPath) || !run.result || !run.parsed) return out;
  let meta;
  try {
    meta = parseScaffoldMeta(readFileSync(metaPath, 'utf8'));
  } catch {
    return out;
  }
  const expanded = new Map(expandCases(run.parsed.scenario).map((c) => [c.name, c]));
  for (const c of run.result.cases) {
    if (c.status !== 'passed' && c.status !== 'failed') continue;
    const entry = meta.get(c.name);
    const e = expanded.get(c.name);
    if (entry && e && inputsFingerprint(e) === entry.inputs) out.add(c.name);
  }
  return out;
}

/**
 * For each case that failed or whose snapshot changed (or was rewritten):
 * the steps of its object that read what its steps wrote, with the case
 * that tests each (in any test file of the run on that object).
 */
function addImpact(runs: FileRun[]): void {
  const affected = (c: CaseResult) => c.status === 'failed' || c.snapshotStatus === 'changed' || c.snapshotStatus === 'updated';
  if (!runs.some((r) => r.result?.cases.some(affected))) return;
  const flows = new Map<string, DataFlow | undefined>();
  const indexes = new Map<string, IndexedCase[]>();
  const keyOf = (run: FileRun) => (run.result?.object && run.twx !== undefined ? `${run.twx}\u0000${run.result.object.kind}\u0000${run.result.object.id}` : undefined);
  const objectOf = (run: FileRun) => {
    const app = run.app as TwMockApp;
    const o = run.result?.object as NonNullable<ScenarioResult['object']>;
    const before = app.warnings.length;
    try {
      return o.kind === 'service' ? app.service({ id: o.id }) : app.process({ id: o.id });
    } catch {
      return undefined;
    } finally {
      app.warnings.length = before;
    }
  };
  for (const run of runs) {
    const key = keyOf(run);
    if (!key || !run.parsed || !run.app) continue;
    const object = objectOf(run);
    if (!object) continue;
    if (!flows.has(key)) flows.set(key, dataFlow(object));
    const list = indexes.get(key) ?? [];
    run.parsed.scenario.cases.forEach((c, i) => {
      const steps = stepsOf(c).flatMap((st) => {
        const [kind, ref] = Object.entries(st)[0] as [StepKind, TwMockRef];
        try {
          const node = findByIdentity(object.model.nodes, ref, 'Node').item;
          return [{ kind, node: { name: node.name, id: node.id } }];
        } catch {
          return [];
        }
      });
      const line = run.parsed?.positionOf(['cases', i])?.line;
      list.push({ file: run.file, ...(line !== undefined ? { line } : {}), name: c.name, steps });
    });
    indexes.set(key, list);
  }
  for (const run of runs) {
    const key = keyOf(run);
    const flow = key ? flows.get(key) : undefined;
    if (!key || !flow || !run.result) continue;
    for (const c of run.result.cases) {
      if (!affected(c)) continue;
      const impact = impactOf(c, flow, indexes.get(key) ?? []);
      if (impact.length > 0) (run.impact ??= new Map()).set(c.name, impact);
    }
  }
}

// --- Coverage -----------------------------------------------------------

/**
 * What the cases ran of each object a test file names (several files on one
 * object add up), in the order the files name them; with `all`, then every
 * other service and BPD of the exports that has something to count
 * (client-side human services and external services left out).
 */
function coverageOfRuns(runs: readonly FileRun[], all: boolean): Coverage {
  const objects = new Map<string, { run: FileRun; ran: RanStep[] }>();
  for (const run of runs) {
    const object = run.result?.object;
    if (!object || !run.app || run.twx === undefined) continue;
    const key = `${run.twx}\u0000${object.kind}\u0000${object.id}`;
    const entry = objects.get(key) ?? { run, ran: [] };
    for (const c of run.result?.cases ?? []) entry.ran.push(...c.ran);
    objects.set(key, entry);
  }
  const out: ObjectCoverage[] = [];
  const seen = new Set<string>();
  for (const [key, { run, ran }] of objects) {
    const app = run.app as TwMockApp;
    const object = run.result?.object as NonNullable<ScenarioResult['object']>;
    const before = app.warnings.length;
    try {
      const found = object.kind === 'service' ? app.service({ id: object.id }) : app.process({ id: object.id });
      out.push({ twx: run.twx as string, kind: object.kind, name: found.name, id: found.id, ...(found.scope !== undefined ? { toolkit: found.scope } : {}), tested: true, ...coverageOf(found.model, ran) });
      seen.add(key);
    } catch {
      // The object was found when the cases ran; it cannot go missing here.
    } finally {
      app.warnings.length = before;
    }
  }
  if (all) {
    const done = new Set<string>();
    for (const run of runs) {
      if (!run.app || run.twx === undefined || done.has(run.twx)) continue;
      done.add(run.twx);
      for (const model of flowObjectsOf(run.app.twx)) {
        if (model.kind === 'service' && (model.serviceType === 'clientSideHumanService' || model.serviceType === 'externalService')) continue;
        const kind = model.kind === 'service' ? 'service' : 'process';
        if (seen.has(`${run.twx}\u0000${kind}\u0000${model.id}`)) continue;
        const c = coverageOf(model, []);
        if (c.scripts.total + c.assignments.total + c.flows.total === 0) continue;
        out.push({ twx: run.twx, kind, name: model.name, id: model.id, tested: false, ...c });
      }
    }
  }
  return totalCoverage(out, all);
}

/** The exports the run opened, by package.xml. */
function exportsOf(runs: readonly FileRun[]): ResultsExport[] {
  const out = new Map<string, ResultsExport>();
  for (const run of runs) {
    if (!run.app || run.twx === undefined || out.has(run.twx)) continue;
    const pkg = run.app.twx.archive.package;
    out.set(run.twx, { file: run.twx, name: pkg?.project.name ?? null, acronym: pkg?.project.shortName ?? null, snapshot: pkg?.snapshot?.name ?? null, branch: pkg?.branch?.name ?? null });
  }
  return [...out.values()];
}

function summarize(runs: readonly FileRun[]): Summary {
  const s: Summary = {
    files: runs.length,
    fileErrors: 0,
    cases: 0,
    passed: 0,
    failed: 0,
    errors: 0,
    skipped: 0,
    filteredOut: 0,
    snapshots: { written: 0, updated: 0, matched: 0, changed: 0, missing: 0, obsolete: 0, removed: 0 },
  };
  for (const run of runs) {
    if (run.problems.length > 0) s.fileErrors++;
    s.snapshots.obsolete = (s.snapshots.obsolete ?? 0) + (run.obsoleteSnapshots?.length ?? 0);
    s.snapshots.removed = (s.snapshots.removed ?? 0) + (run.snapshotsRemoved ?? 0);
    if (!run.result) continue;
    s.cases += run.result.cases.length;
    s.passed += run.result.passed;
    s.failed += run.result.failed;
    s.errors += run.result.errors;
    s.skipped += run.result.skipped;
    s.filteredOut += run.result.filteredOut;
    for (const c of run.result.cases) if (c.snapshotStatus && c.snapshotStatus !== 'unchanged') s.snapshots[c.snapshotStatus]++;
    s.placeholders = (s.placeholders ?? 0) + (run.placeholders?.size ?? 0);
  }
  const readers = new Set<string>();
  let impacted = 0;
  for (const run of runs) {
    for (const impact of run.impact?.values() ?? []) {
      impacted++;
      for (const i of impact) for (const r of i.readers) readers.add(`${run.result?.object?.id}\u0000${r.kind}\u0000${r.node.id}`);
    }
  }
  if (impacted > 0) s.impact = { cases: impacted, steps: readers.size };
  return s;
}

// --- Text ---------------------------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function renderText(runs: readonly FileRun[], s: Summary, durationMs: number, options: TestOptions, coverage: Coverage): string {
  const lines: string[] = [];
  for (const run of runs) {
    const object = run.result?.object;
    if (run.problems.length === 0 && run.result && run.result.cases.length === 0 && run.result.filteredOut > 0) continue;
    lines.push(`${run.file}${object ? ` (${object.kind} ${JSON.stringify(object.name)})` : ''}`);
    for (const p of run.problems) {
      lines.push(`  ✗ ${p.line !== undefined ? `line ${p.line}:${p.column}: ` : ''}${p.message}`);
      for (const l of p.excerpt ?? []) lines.push(`      ${l}`);
      if (options.verbose) for (const l of p.parser ?? []) lines.push(`    parser: ${l}`);
    }
    // Shown without --verbose: the cases ran with the undeclared-name check off.
    if (run.result?.cases.some((c) => c.warnings.some((w) => w.includes(SIGNATURE_NOT_READABLE)))) lines.push(`  note: ${SIGNATURE_NOT_READABLE.replace(/ \(.*$/, '')} (no input and no output read)`);
    for (const c of run.result?.cases ?? []) {
      lines.push(...renderCase(c, options));
      for (const sentence of impactSentences(run.impact?.get(c.name) ?? [])) lines.push(...sentence.split('\n').map((l, k) => (k === 0 ? `    impact: ${l}` : `    ${l}`)));
    }
    if (run.snapshotFile) {
      const removed = run.snapshotsRemoved ? `${run.snapshotsRemoved} obsolete removed` : '';
      lines.push(`  snapshots: ${run.snapshotsWritten ? `${plural(run.snapshotsWritten, 'case')} written${removed ? `, ${removed}` : ''} to` : `${removed} from`} ${run.snapshotFile}`);
    }
    if (options.verbose && run.obsoleteSnapshots?.length) lines.push(`  obsolete snapshots (no case without expect has these names): ${run.obsoleteSnapshots.map((n) => JSON.stringify(n)).join(', ')}`);
    lines.push('');
  }
  const parts = [s.failed > 0 ? `${s.failed} failed` : '', s.errors > 0 ? `${plural(s.errors, 'error')}` : '', `${s.passed} passed`, s.skipped > 0 ? `${s.skipped} skipped` : ''].filter(Boolean);
  lines.push(`Cases: ${parts.join(', ')}, ${s.cases} total${s.filteredOut > 0 ? ` (${s.filteredOut} filtered out)` : ''}`);
  if (s.fileErrors > 0) lines.push(`Files: ${s.fileErrors} of ${s.files} could not be used`);
  const snaps = [
    s.snapshots.written ? `${s.snapshots.written} written` : '',
    s.snapshots.updated ? `${s.snapshots.updated} updated` : '',
    s.snapshots.matched ? `${s.snapshots.matched} matched` : '',
    s.snapshots.changed ? `${s.snapshots.changed} changed` : '',
    s.snapshots.missing ? `${s.snapshots.missing} missing` : '',
    s.snapshots.obsolete ? `${s.snapshots.obsolete} obsolete` : '',
    s.snapshots.removed ? `${s.snapshots.removed} obsolete removed` : '',
  ].filter(Boolean);
  if (snaps.length > 0) lines.push(`Snapshots: ${snaps.join(', ')}`);
  if (s.snapshots.obsolete) {
    const what = `${plural(s.snapshots.obsolete, 'obsolete snapshot')} (a case removed or renamed, or one that now has expect): tw-mock test --update-snapshots removes ${s.snapshots.obsolete === 1 ? 'it' : 'them'}${options.verbose ? '' : `; --verbose names ${s.snapshots.obsolete === 1 ? 'it' : 'them'}`}.`;
    lines.push(options.ci ? `Warning: ${what}` : `  ${what}`);
  }
  if (s.impact) lines.push(`Impact: ${s.impact.cases} changed result${s.impact.cases === 1 ? ' is' : 's are'} read by ${plural(s.impact.steps, 'other step')} (see above).`);
  if (s.placeholders) lines.push(`Placeholders: ${s.placeholders} case${s.placeholders === 1 ? '' : 's'} ran with placeholder values only (as scaffold wrote them): replace them with realistic values; snapshots only catch changes on the paths these values take.`);
  const unread = runs.filter((r) => r.problems.length > 0 && !r.result).length;
  const unreadNote = unread > 0 ? `; ${unread} file${unread === 1 ? '' : 's'} could not be read; ${unread === 1 ? 'its' : 'their'} objects are not counted` : '';
  if (coverage.objects.length > 0 || unread > 0) lines.push(`${coverageLine(coverage)} (${options.report !== undefined ? `details in ${options.report}` : 'run with --report for details'}${unreadNote})`);
  else if (options.report !== undefined) lines.push(`Report: ${options.report}`);
  lines.push(`Time: ${(durationMs / 1000).toFixed(2)} s`, '');
  return lines.join('\n');
}

function renderCase(c: CaseResult, options: TestOptions): string[] {
  if (c.status === 'skipped') return [`  ○ ${c.name} — skipped: ${c.skipReason ?? ''}`];
  const mark = c.status === 'passed' ? '✓' : '✗';
  const tag =
    c.snapshotStatus === 'written'
      ? ' (snapshot written)'
      : c.snapshotStatus === 'updated'
        ? ' (snapshot updated)'
        : c.snapshotStatus === 'matched'
          ? ' (snapshot)'
          : c.status === 'error'
            ? ' (cannot run)'
            : '';
  const lines = [`  ${mark} ${c.name}${tag}`];
  const indent = (text: string, n: number) => text.split('\n').map((l) => `${' '.repeat(n)}${l}`);
  // --verbose: where each snapshot change is (calls of "Book Round"[0].amount).
  const at = (text: string) => {
    const i = c.snapshotChanges?.indexOf(text) ?? -1;
    const where = i >= 0 ? c.snapshotChangeAt?.[i] : undefined;
    return options.verbose && where !== undefined && !text.startsWith(where) ? [`      at ${where}`] : [];
  };
  for (const f of c.failures) lines.push(...indent(f, 4), ...at(f));
  if (c.status !== 'passed') for (const d of c.details) lines.push(...indent(d, 6));
  for (const change of c.status === 'passed' ? (c.snapshotChanges ?? []) : []) lines.push(`    ${change}`, ...at(change));
  for (const n of c.notes) lines.push(`    note: ${n}`);
  if (options.verbose) {
    for (const l of c.logs) lines.push(`    log ${l.level}: ${l.message}`);
    for (const w of c.warnings) lines.push(`    warning: ${w}`);
  } else {
    // Behaviour not measured on BAW is shown without --verbose: the case may pass here and fail there.
    for (const w of c.warnings) if (w.includes(ASSUMED_LENIENT)) lines.push(`    warning: ${w}`);
  }
  return lines;
}

// --- Results file and --json --------------------------------------------

/** The results document; `withCode` adds each case's details with code (for --report-include-code only, never written as JSON). */
function resultsDocument(runs: readonly FileRun[], startedAt: string, durationMs: number, summary: Summary, coverage: Coverage, withCode = false): TestResults {
  return {
    schema: RESULTS_SCHEMA,
    version: VERSION,
    startedAt,
    durationMs: Math.round(durationMs),
    summary,
    exports: exportsOf(runs),
    coverage,
    files: runs.map((run) => ({
      file: run.file,
      twx: run.twx ?? null,
      object: run.result?.object ?? null,
      problems: run.problems.map((p) => ({ ...(p.line !== undefined ? { line: p.line, column: p.column } : {}), message: p.message })),
      ...(run.obsoleteSnapshots?.length ? { obsoleteSnapshots: run.obsoleteSnapshots } : {}),
      cases: (run.result?.cases ?? []).map((c) => ({
        name: c.name,
        status: c.status,
        skipReason: c.skipReason ?? null,
        durationMs: Math.round(c.durationMs * 10) / 10,
        failures: c.failures,
        details: c.plainDetails,
        ...(withCode ? { detailsWithCode: c.details } : {}),
        warnings: c.warnings,
        snapshot: c.snapshotStatus ?? null,
        ran: c.ran,
        thrown: c.thrown ? { code: c.thrown.code, message: c.thrown.message ?? null, node: c.thrown.node ?? null } : null,
        scriptError: c.scriptError ? { object: c.scriptError.object, node: c.scriptError.node, kind: c.scriptError.kind, line: c.scriptError.line ?? null, message: c.scriptError.message } : null,
        calls: countCalls(c),
        ...(run.placeholders?.has(c.name) ? { placeholders: true as const } : {}),
        ...(run.impact?.has(c.name) ? { impact: run.impact.get(c.name) } : {}),
        ...(c.fatal ? { fatal: c.fatal } : {}),
      })),
    })),
  };
}

function countCalls(c: CaseResult): Record<string, number> {
  const out: Record<string, number> = {};
  for (const call of c.calls) out[call.service] = (out[call.service] ?? 0) + 1;
  return out;
}

// --- JUnit --------------------------------------------------------------

/** JUnit XML (Jenkins, GitHub Actions reporters): a suite per file, a test case per case. */
function renderJunit(runs: readonly FileRun[], durationMs: number): string {
  const seconds = (ms: number) => (ms / 1000).toFixed(3);
  const suites = runs.map((run) => {
    const cases = run.result?.cases ?? [];
    const failures = cases.filter((c) => c.status === 'failed').length;
    const errors = cases.filter((c) => c.status === 'error').length + (run.problems.length > 0 ? 1 : 0);
    const skipped = cases.filter((c) => c.status === 'skipped').length;
    const time = cases.reduce((t, c) => t + c.durationMs, 0);
    const classname = run.file.replace(TEST_FILE, '').replace(/[/\\]/g, '.');
    const body = cases.map((c) => {
      const open = `    <testcase name="${xml(c.name)}" classname="${xml(classname)}" time="${seconds(c.durationMs)}"`;
      if (c.status === 'passed') return `${open}/>`;
      if (c.status === 'skipped') return `${open}>\n      <skipped message="${xml(c.skipReason ?? '')}"/>\n    </testcase>`;
      const tag = c.status === 'failed' ? 'failure' : 'error';
      return `${open}>\n      <${tag} message="${xml(c.failures[0] ?? c.status)}" type="${c.status === 'failed' ? 'AssertionError' : 'ScenarioError'}">${xml(c.failures.join('\n'))}</${tag}>\n    </testcase>`;
    });
    if (run.problems.length > 0) {
      const text = run.problems.map((p) => `${p.line !== undefined ? `line ${p.line}:${p.column}: ` : ''}${p.message}`).join('\n');
      body.push(`    <testcase name="(test file)" classname="${xml(classname)}" time="0.000">\n      <error message="${xml(text.split('\n')[0])}" type="TestFileError">${xml(text)}</error>\n    </testcase>`);
    }
    return `  <testsuite name="${xml(run.file)}" tests="${cases.length + (run.problems.length > 0 ? 1 : 0)}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${seconds(time)}">\n${body.join('\n')}\n  </testsuite>`;
  });
  const all = runs.flatMap((r) => r.result?.cases ?? []);
  const tests = all.length + runs.filter((r) => r.problems.length > 0).length;
  const failures = all.filter((c) => c.status === 'failed').length;
  const errors = all.filter((c) => c.status === 'error').length + runs.filter((r) => r.problems.length > 0).length;
  const skipped = all.filter((c) => c.status === 'skipped').length;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="tw-mock" tests="${tests}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${seconds(durationMs)}">\n${suites.join('\n')}\n</testsuites>\n`;
}

/** Text for an XML attribute or element: escaped, characters XML 1.0 does not allow dropped. */
function xml(text: string): string {
  return text
    .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}
