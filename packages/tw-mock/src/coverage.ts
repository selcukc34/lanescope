// Coverage: which server scripts, pre/post assignments and gateway flows of
// a service or BPD at least one case ran, and which none did.
//
//   scripts       the server script tasks (stepScriptsOf: not empty; the
//                 empty ones are listed apart, `empty`, and not counted)
//   assignments   a service's pre/post scripts, a BPD activity's assignment
//                 lists (one item per node and side)
//   flows         the flows of each exclusive gateway with at least one
//                 condition (gatewaysOf) that a decision can take: a flow
//                 with a condition, and the default flow; not a non-default
//                 flow without a condition (BAW throws when a gateway
//                 reaches it), nor the default flow of a gateway that has one
//                 (the decision never gets to its default)
//
// A script counts as run when a case ran it, whatever its outcome (a script
// that failed ran); a flow counts when a gateway decision took it. Skipped
// cases run nothing. Node-free.

import type { TwxProcess, TwxService } from 'twx-kit';
import type { Coverage, CoverageCount, ObjectCoverage, UncoveredFlow, UncoveredScript } from './results';
import type { RanStep } from './scenario';
import { emptyScriptsOf } from './scripts';
import { gatewaysOf, stepScriptsOf } from './summary';

/** The flows of an object's conditional exclusive gateways that a decision can take. */
export function coverableFlowsOf(model: TwxService | TwxProcess): UncoveredFlow[] {
  const out: UncoveredFlow[] = [];
  for (const g of gatewaysOf(model)) {
    const unconditional = g.flows.some((f) => !f.isDefault && f.condition === undefined);
    for (const f of g.flows) {
      if (f.isDefault ? unconditional : f.condition === undefined) continue;
      out.push({ gateway: { name: g.name, id: g.id }, flow: { name: f.name, id: f.id, targetName: f.targetName, targetId: f.targetId, isDefault: f.isDefault } });
    }
  }
  return out;
}

/** What `ran` (the steps of every case that named the object) covered of it. */
export function coverageOf(model: TwxService | TwxProcess, ran: Iterable<RanStep>): Pick<ObjectCoverage, 'scripts' | 'assignments' | 'flows' | 'notRun' | 'notTaken' | 'empty'> {
  const runSteps = new Set<string>();
  const taken = new Set<string>();
  for (const step of ran) {
    if (step.kind === 'gateway') {
      if (step.flow) taken.add(`${step.node.id}\u0000${step.flow.id}`);
    } else {
      runSteps.add(`${step.kind}\u0000${step.node.id}`);
    }
  }
  const scripts = { covered: 0, total: 0 };
  const assignments = { covered: 0, total: 0 };
  const notRun: UncoveredScript[] = [];
  for (const s of stepScriptsOf(model)) {
    const count = s.kind === 'script' ? scripts : assignments;
    count.total++;
    if (runSteps.has(`${s.kind}\u0000${s.node.id}`)) count.covered++;
    else notRun.push({ kind: s.kind, node: s.node });
  }
  const flows = { covered: 0, total: 0 };
  const notTaken: UncoveredFlow[] = [];
  for (const f of coverableFlowsOf(model)) {
    flows.total++;
    if (taken.has(`${f.gateway.id}\u0000${f.flow.id}`)) flows.covered++;
    else notTaken.push(f);
  }
  const empty = emptyScriptsOf(model).map((e) => ({ node: { name: e.holder, id: e.holderId } }));
  return { scripts, assignments, flows, notRun, notTaken, empty };
}

const add = (a: CoverageCount, b: CoverageCount): CoverageCount => ({ covered: a.covered + b.covered, total: a.total + b.total });

/** The totals over objects. */
export function totalCoverage(objects: readonly ObjectCoverage[], all = false): Coverage {
  const zero = { covered: 0, total: 0 };
  return {
    all,
    scripts: objects.reduce((t, o) => add(t, o.scripts), zero),
    assignments: objects.reduce((t, o) => add(t, o.assignments), zero),
    flows: objects.reduce((t, o) => add(t, o.flows), zero),
    objects: [...objects],
  };
}
