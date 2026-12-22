// Impact warnings of `tw-mock test`: when a case fails, or its snapshot
// changed (or was rewritten with --update-snapshots), the steps that read
// what its steps wrote. Each of those has a case of its own that runs with
// its own fixed input, so it stays green while the value it reads in a real
// run changed: the warning names it, with its case, or "(no case)".
//
//   which paths   a snapshot change: the tw.local paths that changed; a
//                 failed expect.local: the paths it names; any other failure
//                 (a script error, a path, a BPM error): every path written
//   which steps   the data flow's links (dataFlow.ts) from a step the case
//                 ran to a step it did not run

import { pathsOverlap, sameStep, type DataFlow, type DataFlowStep } from './dataFlow';
import type { CaseResult, StepKind } from './scenario';

/** A case of a test file, for naming where a step is tested. */
export interface IndexedCase {
  file: string;
  line?: number;
  name: string;
  /** Its steps, resolved to nodes (a step not found is left out). */
  steps: Array<{ kind: StepKind; node: { name: string; id: string } }>;
}

export interface ImpactReader {
  kind: StepKind;
  node: { name: string; id: string };
  /** A call: the inputs that pass the path on. */
  inputs?: string[];
  /** Its own case: one that runs this step alone. */
  case: { file: string; line: number | null; name: string } | null;
  /** A case that runs the writer and then this step (a chain or a gateway case). */
  with: { file: string; line: number | null; name: string } | null;
}

/** One path a case's step wrote, and the other steps that read it. */
export interface CaseImpact {
  path: string;
  writer: { kind: StepKind; node: { name: string; id: string } };
  readers: ImpactReader[];
}

/** The tw.local paths a case changed, as far as its result says; undefined: every path its steps write. */
export function changedPaths(c: CaseResult): string[] | undefined {
  if (c.snapshotStatus === 'changed' || c.snapshotStatus === 'updated') {
    const out: string[] = [];
    for (const change of c.snapshotChanges ?? []) {
      const m = /^(tw\.local(?:\.[A-Za-z_$][\w$]*)*)/.exec(change);
      if (m && m[1] !== 'tw.local') out.push(m[1]);
      else if (m) return undefined;
    }
    return out;
  }
  if (c.status !== 'failed') return [];
  const local: string[] = [];
  let other = false;
  c.failures.forEach((_, i) => {
    const at = c.failureAt?.get(i);
    if (at && at[0] === 'local' && at.length > 1) local.push(['tw', 'local', ...at.slice(1).filter((x): x is string => typeof x === 'string')].join('.'));
    else other = true;
  });
  return other ? undefined : local;
}

/** The impact of one case on the other steps of its object. */
export function impactOf(c: CaseResult, flow: DataFlow, cases: readonly IndexedCase[]): CaseImpact[] {
  if (c.status === 'error' || c.status === 'skipped') return [];
  const changed = changedPaths(c);
  if (changed !== undefined && changed.length === 0) return [];
  const ran = c.ran;
  const out = new Map<string, CaseImpact>();
  for (const link of flow.links) {
    if (!ran.some((r) => sameStep(r, link.writer))) continue;
    if (ran.some((r) => sameStep(r, link.reader))) continue;
    const paths = changed === undefined ? link.paths : link.paths.filter((p) => changed.some((x) => pathsOverlap(p, x)));
    for (const p of paths) {
      const key = `${p}\u0000${link.writer.kind}\u0000${link.writer.node.id}`;
      const entry = out.get(key) ?? { path: p, writer: { kind: link.writer.kind, node: link.writer.node }, readers: [] };
      if (!entry.readers.some((r) => sameStep(r, link.reader))) entry.readers.push(readerOf(link.reader, link.writer, p, cases));
      out.set(key, entry);
    }
  }
  return [...out.values()];
}

function readerOf(reader: DataFlowStep, writer: DataFlowStep, path: string, cases: readonly IndexedCase[]): ImpactReader {
  const at = (x: IndexedCase) => ({ file: x.file, line: x.line ?? null, name: x.name });
  const own = cases.find((x) => x.steps.length === 1 && sameStep(x.steps[0], reader));
  const together = cases.find((x) => {
    const w = x.steps.findIndex((s) => sameStep(s, writer));
    return w >= 0 && x.steps.slice(w + 1).some((s) => sameStep(s, reader));
  });
  const inputs = reader.kind === 'call' ? (reader.inputs ?? []).filter((i) => i.reads.some((r) => pathsOverlap(r, path))).map((i) => i.name) : undefined;
  return { kind: reader.kind, node: reader.node, ...(inputs ? { inputs } : {}), case: own ? at(own) : null, with: together ? at(together) : null };
}

const quoted = (s: string) => JSON.stringify(s);
const where = (x: { file: string; line: number | null }) => `${x.file}${x.line !== null ? `:${x.line}` : ''}`;

/** A step as the warning names it. */
function stepName(s: { kind: StepKind; node: { name: string; id: string } }): string {
  const name = s.node.name || s.node.id;
  return s.kind === 'preAssignment' ? `${name} (pre-assignment)` : s.kind === 'postAssignment' ? `${name} (post-assignment)` : name;
}

function readerText(r: ImpactReader): string {
  const parts = [r.kind === 'gateway' ? 'gateway' : '', r.case ? where(r.case) : 'no case', r.with ? `runs with it in ${quoted(r.with.name)} (${where(r.with)})` : ''].filter(Boolean);
  const inputs = r.inputs && r.inputs.length > 0 ? ` (input ${r.inputs.map((i) => `'${i}'`).join(', ')})` : '';
  return `${stepName(r)}${inputs} (${parts.join('; ')})`;
}

/** The warning sentences of a case's impact (one per path and writer; calls apart). */
export function impactSentences(impact: readonly CaseImpact[]): string[] {
  const out: string[] = [];
  for (const i of impact) {
    const head = `${i.path} (written by ${stepName(i.writer)})`;
    const read = i.readers.filter((r) => r.kind !== 'call');
    const passed = i.readers.filter((r) => r.kind === 'call');
    if (read.length > 0) {
      const one = read.length === 1;
      out.push(`${head} is also read by: ${read.map(readerText).join(', ')}. ${one ? 'Its case runs with its own fixed input; check it' : 'Their cases run with their own fixed input; check them'}, or add a chain case.`);
    }
    if (passed.length > 0) out.push(`${head} is passed to ${passed.map(readerText).join(', ')}: the call gets another value; check ${passed.length === 1 ? 'its' : 'their'} case, or add a chain case.`);
  }
  return out;
}
