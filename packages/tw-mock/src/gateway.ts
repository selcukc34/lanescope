// Which flow an exclusive gateway takes.
//
// Service flows (observed on a BAW server): the conditions are tested in
// conditionOrder (classic SwitchCondition/seq: the row order of the
// gateway's condition table, golden gw-q20-order); the first that holds
// wins, the others are not evaluated. When none holds, the default flow
// (whose own condition is never evaluated). A non-default flow without a
// condition that is reached is fatal on BAW (NullJavaScriptException,
// TwMockFatalError). No default flow and nothing holds: an error.
//
// BPDs: the export gives the conditions no order. Every condition is
// evaluated; when more than one holds, the first in document order is taken
// with an "ambiguous" warning (what BAW does is an open question).
//
// A gateway with a single outgoing flow and no condition takes it (a
// merging gateway; assumed). A condition is one expression; its value is
// tested for truth. An empty condition (seen in exports) counts as none.
// A condition is compiled only when its turn comes: one that does not
// compile (seen in exports) fails then, naming the gateway, the flow and
// its text; when an earlier condition holds, it is never looked at.

import type { TwxFlow, TwxNode, TwxProcess, TwxService } from 'twx-kit';
import { BAW_ERRORS, TwMockError, TwMockFatalError, type TwMockScriptSource } from './errors';
import { quote } from './identity';
import type { Tw } from './tw';
import { compile, execute, type LogEntry, type RunOptions } from './vm';

/** One condition tested. */
export interface FlowTest {
  flowId: string;
  flowName: string;
  targetId: string;
  targetName: string;
  condition: string;
  result: boolean;
}

/** The flow a gateway takes. */
export interface GatewayDecision {
  /** The flow. */
  id: string;
  name: string;
  targetId: string;
  targetName: string;
  /** True when no condition held and the default flow was taken. */
  isDefault: boolean;
  /** The conditions tested, in the order they were tested. */
  tested: FlowTest[];
  logs: LogEntry[];
  /** Lookup warnings, an ambiguous BPD decision, warnings of the conditions. */
  warnings: string[];
}

type Gateway = Extract<TwxNode, { kind: 'gateway' }>;

/** A flow's condition; an empty one (seen in exports) counts as none. */
function conditionOf(flow: TwxFlow): string | undefined {
  return flow.condition && flow.condition.text.trim() !== '' ? flow.condition.text : undefined;
}

export function decideGateway(model: TwxService | TwxProcess, gateway: Gateway, rules: 'service' | 'bpd', tw: Tw, options: RunOptions): GatewayDecision {
  const names = new Map(model.nodes.map((n) => [n.id, n.name]));
  const outgoing = model.flows.filter((f) => f.sourceId === gateway.id);
  const label = `Gateway ${quote(gateway.name || gateway.id)} of ${model.kind === 'service' ? 'service' : 'process'} ${quote(model.name)}`;
  const decision = (flow: TwxFlow, isDefault: boolean, tested: FlowTest[], logs: LogEntry[], warnings: string[]): GatewayDecision => ({
    id: flow.id,
    name: flow.name,
    targetId: flow.targetId,
    targetName: names.get(flow.targetId) ?? '',
    isDefault,
    tested,
    logs,
    warnings,
  });
  const flowText = (f: TwxFlow) => (f.name ? quote(f.name) : `to ${quote(names.get(f.targetId) || f.targetId)}`);
  if (outgoing.length === 0) throw new TwMockError(`${label} has no outgoing flow.`);
  const defaultFlow = outgoing.find((f) => f.isDefault || f.id === gateway.defaultFlowId);
  const others = outgoing.filter((f) => f !== defaultFlow);
  if (outgoing.length === 1 && conditionOf(outgoing[0]) === undefined) return decision(outgoing[0], outgoing[0] === defaultFlow, [], [], []);

  const ordered = rules === 'service' ? [...others].sort((a, b) => (a.conditionOrder ?? Infinity) - (b.conditionOrder ?? Infinity)) : others;
  const tested: FlowTest[] = [];
  const logs: LogEntry[] = [];
  const warnings: string[] = [];
  const held: TwxFlow[] = [];
  for (const flow of ordered) {
    const condition = conditionOf(flow);
    if (condition === undefined) {
      // Fatal on BAW 23.0.2 (golden gw-q04-empty): BAW does not fall back to the default flow.
      throw new TwMockFatalError(
        BAW_ERRORS.nullJavaScript,
        '',
        `${label}: the flow ${flowText(flow)} has no condition and is not the default flow; ${rules === 'service' ? 'BAW stops the gateway' : 'tw-mock treats it as for service flows (unverified for BPDs)'}`,
      );
    }
    const source: TwMockScriptSource = { object: model.name, node: gateway.name || gateway.id, kind: `flowCondition(${flow.name || names.get(flow.targetId) || flow.id})`, condition };
    const run = execute(tw, condition, source, 'expression', options);
    const result = Boolean(run.value);
    tested.push({ flowId: flow.id, flowName: flow.name, targetId: flow.targetId, targetName: names.get(flow.targetId) ?? '', condition, result });
    logs.push(...run.logs);
    warnings.push(...run.warnings);
    if (!result) continue;
    held.push(flow);
    if (rules === 'service') return decision(flow, false, tested, logs, warnings);
  }
  if (held.length > 0) {
    if (held.length > 1) {
      warnings.push(
        `${label}: ${held.length} conditions hold; tw-mock takes the first in document order, ${flowText(held[0])} (ambiguous: also true: ${held
          .slice(1)
          .map(flowText)
          .join(', ')}). What BAW does is unverified.`,
      );
    }
    return decision(held[0], false, tested, logs, warnings);
  }
  if (defaultFlow) return decision(defaultFlow, true, tested, logs, warnings);
  throw new TwMockError(`${label}: no condition holds and the gateway has no default flow.`);
}

/** Compiles the conditions of a gateway's outgoing flows. */
export function gatewayCompile(model: TwxService | TwxProcess, gateway: Gateway): void {
  for (const flow of model.flows) {
    const condition = conditionOf(flow);
    if (flow.sourceId !== gateway.id || condition === undefined) continue;
    compile(condition, { object: model.name, node: gateway.name || gateway.id, kind: `flowCondition(${flow.name || flow.targetId})`, condition }, 'expression');
  }
}
