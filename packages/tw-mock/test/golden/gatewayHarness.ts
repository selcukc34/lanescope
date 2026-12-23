// The gateway flows: Q3, Q4, Q5 and Q20 (design.md) need gateways, not a
// script. Two service flows measure them:
//
// "TW Mock Golden Gateway Case" (linked service flow; input gCase, outputs
// gTaken and gEval): Start -> a router gateway (one flow per case, condition
// tw.local.gCase == <n>) -> the gateway under test -> a mark script that
// writes gTaken -> End. Every case's gateway is drawn once (CASES).
//
// "TW Mock Golden Gateways": the loop of the fatal flow (fatalHarness.ts)
// around a call of the case flow:
//   Start -> Set case -> Call case -> Record gateway -> Next -> gateway (pIdx < pCount) -> Set case | Finish -> End
//   Call case has an error boundary event (Catch all errors) -> Record fatal -> Next
// so a gateway that fails (a condition that does not give a boolean, no flow
// to take) records { fatal } for its case and the other cases still run.

import { HELPERS, PROBE_MARKER } from './harness';
import { buildFatalScripts, header, idList, type LoopFlow } from './fatalHarness';
import type { GoldenVariable } from './variables';

export const GATEWAY_FLOW: LoopFlow = { title: 'TW Mock Golden Gateways', flow: 'gateways' };
export const GATEWAY_CASE_FLOW = 'TW Mock Golden Gateway Case';

/** The variables of "TW Mock Golden Gateway Case". */
export const GATEWAY_CASE_VARIABLES: GoldenVariable[] = [
  { name: 'gCase', kind: 'input', type: 'Integer' },
  { name: 'gTaken', kind: 'output', type: 'String' },
  { name: 'gEval', kind: 'output', type: 'String' },
];

/** A flow out of the gateway under test, in the order it is drawn. */
export interface CaseFlow {
  /** The condition as typed in the gateway's table; '' is left empty; null is the default flow. */
  condition: string | null;
  /** The mark script the flow goes to (MARKS). */
  mark: keyof typeof MARKS;
  /**
   * The flow is the default although it was drawn with a condition or none: Process Designer
   * (BAW 23.0.2) makes the only flow of a gateway its default, and a condition typed on it stays.
   */
  isDefault?: boolean;
  /** Its position in the gateway's condition table (from 1) when that is not the drawing order. */
  order?: number;
}

export interface GatewayCase {
  id: string;
  question: string;
  /** The flows out of the gateway under test, in the order they are drawn. */
  flows: CaseFlow[];
  /** What to do beyond drawing the flows (in the case flow's set-up). */
  setup?: string;
}

/** The mark scripts of the case flow: each writes what the gateway took. */
export const MARKS = {
  'Mark A': "tw.local.gTaken = 'A';",
  'Mark B': "tw.local.gTaken = 'B';",
  'Mark condition': "tw.local.gTaken = 'condition';",
  'Mark default': "tw.local.gTaken = 'default';",
  'Mark empty': "tw.local.gTaken = 'empty';",
} as const;

// A condition that records that it was evaluated (in gEval) and holds.
function evaluated(name: string): string {
  return `(tw.local.gEval = (tw.local.gEval ? tw.local.gEval : '') + '${name};') !== ''`;
}

/** The cases, in the order the loop runs them: case n is CASES[n - 1] (router condition tw.local.gCase == n). */
export const CASES: readonly GatewayCase[] = [
  {
    id: 'gw-q20-order',
    question: 'Q20 and "several conditions hold": two conditions that both hold, drawn A then B, moved to B then A in the table; which is evaluated and which is taken.',
    flows: [
      { condition: evaluated('A'), mark: 'Mark A', order: 2 },
      { condition: evaluated('B'), mark: 'Mark B', order: 1 },
      { condition: null, mark: 'Mark default' },
    ],
    setup: 'Draw the flow to Mark A first, then the flow to Mark B; then move B above A in the gateway\'s condition table.',
  },
  {
    id: 'gw-q03-single',
    question: 'Q3: a gateway with a single outgoing flow and no condition.',
    flows: [{ condition: '', mark: 'Mark condition', isDefault: true }],
    setup: 'One flow only, no condition. Process Designer makes it the default flow by itself.',
  },
  {
    id: 'gw-q04-empty',
    question: 'Q4: an empty condition next to a default flow.',
    flows: [
      { condition: '', mark: 'Mark empty' },
      { condition: null, mark: 'Mark default' },
    ],
  },
  {
    // Planned as "no condition holds and there is no default flow": Process Designer (BAW 23.0.2)
    // cannot draw a gateway without a default flow, it makes the only flow the default.
    id: 'gw-default-with-condition',
    question: 'The default flow has a condition that does not hold (false): is it taken anyway?',
    flows: [{ condition: 'false', mark: 'Mark condition', isDefault: true }],
    setup: 'One flow with the condition false. Process Designer makes it the default flow by itself; the condition stays on it.',
  },
  ...(
    [
      ['false', 'false'],
      ['zero', '0'],
      ['one', '1'],
      ['empty-string', "''"],
      ['false-string', "'false'"],
      ['null', 'null'],
    ] as const
  ).map(
    ([name, condition]): GatewayCase => ({
      id: `gw-q05-${name}`,
      question: `Q5: the condition ${condition} next to a default flow.`,
      flows: [
        { condition, mark: 'Mark condition' },
        { condition: null, mark: 'Mark default' },
      ],
    }),
  ),
];

export interface GatewayScripts {
  /** The script task "Set case" of the loop. */
  setCase: string;
  /** The script task "Record gateway" (after Call case). */
  recordGateway: string;
  /** "Record fatal", "Next" and "Finish": the fatal flow's scripts with the case ids. */
  record: string;
  next: string;
  finish: string;
}

export function buildGatewayScripts(cases: readonly GatewayCase[] = CASES): GatewayScripts {
  const ids = idList(cases);
  const loop = buildFatalScripts(
    cases.map((c) => ({ id: c.id, code: 'return null;' })),
    GATEWAY_FLOW,
  );
  const setCase = String.raw`${header('Set case', GATEWAY_FLOW)}
${ids}
if (tw.local.pIdx === undefined || tw.local.pIdx === null) { tw.local.pIdx = 0; }
if (tw.local.pResults === undefined || tw.local.pResults === null) { tw.local.pResults = new tw.object.listOf.String(); }
tw.local.pCount = ids.length;
var index = Number(tw.local.pIdx);
// Case n of "${GATEWAY_CASE_FLOW}" (its router: tw.local.gCase == n).
tw.local.gCase = index + 1;
tw.local.gTaken = null;
tw.local.gEval = null;
if (typeof log !== 'undefined' && log !== null) { log.info('${PROBE_MARKER} ' + index + ' ' + ids[index]); }
`;
  const recordGateway = String.raw`${header('Record gateway', GATEWAY_FLOW)}
${HELPERS}${ids}
// Call case ended normally: gTaken names the mark script the gateway led to
// (null: none), gEval the conditions that were evaluated, in order.
var index = Number(tw.local.pIdx);
var taken = tw.local.gTaken === undefined || tw.local.gTaken === null ? null : String(tw.local.gTaken);
var evaluatedText = tw.local.gEval === undefined || tw.local.gEval === null ? '' : String(tw.local.gEval);
tw.local.pResults[index] = G.json({ ok: { taken: taken, evaluated: evaluatedText } }, 0);
`;
  return { setCase, recordGateway, record: loop.record, next: loop.next, finish: loop.finish };
}

function describeCondition(flow: CaseFlow): string {
  if (flow.condition === null) return 'default flow';
  const text = flow.condition === '' ? 'no condition (left empty)' : '`' + flow.condition.replace(/\|/g, '\\|') + '`';
  return text + (flow.isDefault ? ', made the default by Process Designer' : '') + (flow.order !== undefined ? `, row ${flow.order} of the condition table` : '');
}

/** The table of ROUND2.md: case number, id, the flows of the gateway under test, set-up (a test keeps them equal). */
export function renderCaseTable(cases: readonly GatewayCase[] = CASES): string {
  const rows = cases.map((c, i) => {
    const flows = c.flows.map((f, k) => `${k + 1}. ${describeCondition(f)} → ${f.mark}`).join('<br>');
    return `| ${i + 1} | \`${c.id}\` | ${flows} | ${c.setup ?? ''} |`;
  });
  return ['| Case (`gCase ==`) | Id | Flows of the gateway under test, in drawing order | Set-up |', '| --- | --- | --- | --- |', ...rows].join('\n');
}
