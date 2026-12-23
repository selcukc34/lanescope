// The results document of `tw-mock test` (the results file and --json):
// its types, without Node, so that renderReport (report.ts) and later
// readers (a GitHub Action, the browser extension, Lanescope's "Run with
// mock" overlay) can take it without testCommand.ts. See docs/design.md,
// "The results file".
//
// It holds no script text and no condition text: failure sentences hold
// the values of the test, `details` only the details that quote no code.

import type { RanStep } from './scenario';

/** The JSON schema name of the results file (and of --json). */
export const RESULTS_SCHEMA = 'tw-mock-results/2';

/** covered of total. */
export interface CoverageCount {
  covered: number;
  total: number;
}

/** A server script, pre/post script or BPD assignment list that no case ran. */
export interface UncoveredScript {
  kind: 'script' | 'preAssignment' | 'postAssignment';
  node: { name: string; id: string };
}

/** A flow of an exclusive gateway that no case took. */
export interface UncoveredFlow {
  gateway: { name: string; id: string };
  flow: { name: string; id: string; targetName: string; targetId: string; isDefault: boolean };
}

/** What the cases ran of one service or BPD. */
export interface ObjectCoverage {
  /** The export, as the files give it (relative to the current folder). */
  twx: string;
  kind: 'service' | 'process';
  name: string;
  id: string;
  /** The acronym of the packed toolkit it is in; undefined for the export's own objects. */
  toolkit?: string;
  /** A test file names it (false: listed by --coverage-all only). */
  tested: boolean;
  /** Server script tasks. */
  scripts: CoverageCount;
  /** Pre- and post-assignments (a service's pre/post script, a BPD activity's assignment list). */
  assignments: CoverageCount;
  /** Flows of exclusive gateways with a condition that a decision can take. */
  flows: CoverageCount;
  notRun: UncoveredScript[];
  notTaken: UncoveredFlow[];
  /** Server script tasks with no script: listed apart, not counted (version 2, added later; may be missing in older files). */
  empty?: Array<{ node: { name: string; id: string } }>;
}

/** Coverage of a run: totals and each object. */
export interface Coverage {
  /** --coverage-all: the objects of the exports that no test file names are listed too. */
  all: boolean;
  scripts: CoverageCount;
  assignments: CoverageCount;
  flows: CoverageCount;
  objects: ObjectCoverage[];
}

/** An export the run opened. */
export interface ResultsExport {
  file: string;
  /** The process app or toolkit (package.xml project). */
  name: string | null;
  acronym: string | null;
  snapshot: string | null;
  branch: string | null;
}

export interface ResultsSummary {
  files: number;
  fileErrors: number;
  cases: number;
  passed: number;
  failed: number;
  errors: number;
  skipped: number;
  filteredOut: number;
  snapshots: {
    written: number;
    updated: number;
    matched: number;
    changed: number;
    missing: number;
    /** Stored snapshots no case without expect has the name of (added later in version 2). */
    obsolete?: number;
    /** Obsolete snapshots --update-snapshots removed (added later in version 2). */
    removed?: number;
  };
  /** Cases that ran with the inputs scaffold wrote, never changed (added later in version 2). */
  placeholders?: number;
  /** Cases whose change other steps read, and how many steps (added later in version 2). */
  impact?: { cases: number; steps: number };
}

/** A step that reads what a failed or changed case's step wrote (added later in version 2). */
export interface ResultsImpact {
  path: string;
  writer: { kind: RanStep['kind']; node: { name: string; id: string } };
  readers: Array<{
    kind: RanStep['kind'];
    node: { name: string; id: string };
    /** A call: the inputs that pass the path on. */
    inputs?: string[];
    /** The case that runs the step alone, by file, line and name; null: none. */
    case: { file: string; line: number | null; name: string } | null;
    /** A case that runs the writer and then the step (a chain or a gateway case); null: none. */
    with: { file: string; line: number | null; name: string } | null;
  }>;
}

export interface ResultsCase {
  name: string;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  skipReason: string | null;
  durationMs: number;
  /** Why it failed, in sentences (as on the terminal). */
  failures: string[];
  /** The details below the failures that quote no script or condition text. */
  details: string[];
  /**
   * Every detail, the quoted script lines and conditions too. Only in the
   * document renderReport gets with --report-include-code; never in the
   * results file or --json.
   */
  detailsWithCode?: string[];
  warnings: string[];
  snapshot: 'matched' | 'changed' | 'missing' | 'written' | 'updated' | 'unchanged' | null;
  ran: RanStep[];
  thrown: { code: string; message: string | null; node: string | null } | null;
  scriptError: { object: string; node: string; kind: string; line: number | null; message: string } | null;
  calls: Record<string, number>;
  /** The case ran with its inputs as scaffold wrote them (added later in version 2; only when true). */
  placeholders?: true;
  /** The steps that read what this failed or changed case wrote (added later in version 2; only when there are some). */
  impact?: ResultsImpact[];
  /** The error that stopped the case and stops the script on BAW too, where try/catch does not catch it (added later in version 2; only when there is one). */
  fatal?: { bawClass: string; message: string };
}

export interface ResultsFile {
  file: string;
  twx: string | null;
  object: { kind: 'service' | 'process'; name: string; id: string } | null;
  problems: Array<{ line?: number; column?: number; message: string }>;
  cases: ResultsCase[];
  /** The names of the file's obsolete snapshots (added later in version 2). */
  obsoleteSnapshots?: string[];
}

/** The results document. */
export interface TestResults {
  schema: typeof RESULTS_SCHEMA;
  /** tw-mock's version. */
  version: string;
  startedAt: string;
  durationMs: number;
  summary: ResultsSummary;
  exports: ResultsExport[];
  coverage: Coverage;
  files: ResultsFile[];
}

/** The coverage line of the terminal summary: "Coverage: 14/20 scripts, 9/15 gateway flows". Scripts count server scripts and pre/post assignments together. */
export function coverageLine(coverage: Coverage): string {
  const scripts = { covered: coverage.scripts.covered + coverage.assignments.covered, total: coverage.scripts.total + coverage.assignments.total };
  return `Coverage: ${scripts.covered}/${scripts.total} scripts, ${coverage.flows.covered}/${coverage.flows.total} gateway flows`;
}

/** Everything of an object counted, covered or not: scripts, assignments and flows. */
export function itemsOf(o: Pick<ObjectCoverage, 'scripts' | 'assignments' | 'flows'>): CoverageCount {
  return addCounts(addCounts(o.scripts, o.assignments), o.flows);
}

/** A percentage, rounded down (so that 99.6 % is never shown as 100 %); null when there is nothing to count. */
export function percent(count: CoverageCount): number | null {
  if (count.total === 0) return null;
  return Math.floor((count.covered * 100) / count.total);
}

const addCounts = (a: CoverageCount, b: CoverageCount): CoverageCount => ({ covered: a.covered + b.covered, total: a.total + b.total });
