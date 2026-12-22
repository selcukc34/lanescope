// The words of an impact warning (see impact.ts), for the terminal and the
// HTML report alike: one block per path and writer, a head line, one line
// per reader, and what to do. Node-free and without imports at run time, so
// the report can use it.
//
//   tw.local.total (written by Compute Total) is also read by:
//     - Apply Discount (tests/data-flow-order.tw.yaml:74), runs with it in "chain: Compute Total → Apply Discount"
//     - Has Total? (gateway, no case)
//   Their cases run with their own fixed input; check them, or add a chain case.

import type { CaseImpact, ImpactReader } from './impact';

/** One warning: the head line, a line per reader, the advice. */
export interface ImpactBlock {
  head: string;
  readers: string[];
  advice: string;
}

const quoted = (s: string) => JSON.stringify(s);
const where = (x: { file: string; line: number | null }) => `${x.file}${x.line !== null ? `:${x.line}` : ''}`;

/** A step as the warning names it. */
function stepName(s: { kind: string; node: { name: string; id: string } }): string {
  const name = s.node.name || s.node.id;
  return s.kind === 'preAssignment' ? `${name} (pre-assignment)` : s.kind === 'postAssignment' ? `${name} (post-assignment)` : name;
}

/** One reader: its name, what it is and its own case, then the case that runs it with the writer. */
export function readerLine(r: ImpactReader): string {
  const inputs = r.inputs && r.inputs.length > 0 ? `${r.inputs.length === 1 ? 'input' : 'inputs'} ${r.inputs.map((i) => `'${i}'`).join(', ')}` : '';
  const own = r.case ? where(r.case) : 'no case';
  const inside = [r.kind === 'gateway' ? 'gateway' : '', inputs, own].filter(Boolean).join(', ');
  return `${stepName(r)} (${inside})${r.with ? `, runs with it in ${quoted(r.with.name)}` : ''}`;
}

/** The warnings of a case's impact: one per path and writer for the steps that read it, one for the calls it is passed to. */
export function impactBlocks(impact: readonly CaseImpact[]): ImpactBlock[] {
  const out: ImpactBlock[] = [];
  for (const i of impact) {
    const head = `${i.path} (written by ${stepName(i.writer)})`;
    const read = i.readers.filter((r) => r.kind !== 'call');
    const passed = i.readers.filter((r) => r.kind === 'call');
    if (read.length > 0) {
      out.push({
        head: `${head} is also read by:`,
        readers: read.map(readerLine),
        advice: `${read.length === 1 ? 'Its case runs with its own fixed input; check it' : 'Their cases run with their own fixed input; check them'}, or add a chain case.`,
      });
    }
    if (passed.length > 0) {
      out.push({
        head: `${head} is passed to:`,
        readers: passed.map(readerLine),
        advice: `The call${passed.length === 1 ? ' gets' : 's get'} another value; check ${passed.length === 1 ? 'its' : 'their'} case, or add a chain case.`,
      });
    }
  }
  return out;
}

/** The warnings as text: the head, then "  - reader" lines, then "  advice" (lines joined with "\n"). */
export function impactSentences(impact: readonly CaseImpact[]): string[] {
  return impactBlocks(impact).map((b) => [b.head, ...b.readers.map((r) => `  - ${r}`), `  ${b.advice}`].join('\n'));
}
