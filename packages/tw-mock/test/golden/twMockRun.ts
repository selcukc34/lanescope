// Runs the golden harness in tw-mock as BAW runs it: in a service flow
// "TW Mock Golden" whose inputs, output and private variables are those of
// variables.ts (declared through TwMockService.createTw, defaults included),
// with the business object GoldenItem. No export file is read.

import {
  SYSTEM_DATA_TYPES,
  type TwxBusinessObject,
  type TwxEnvironmentVariableSet,
  type TwxFile,
  type TwxFlow,
  type TwxGatewayNode,
  type TwxParameter,
  type TwxRef,
  type TwxService,
  type TwxVariable,
} from 'twx-kit';
import { decideGateway } from '../../src/gateway';
import { runScript, TwMockApp, TwMockService } from '../../src/index';
import { TwMockFatalError, TwMockScriptError } from '../../src/errors';
import { createRegistry } from '../../src/objects';
import { literalByType } from '../../src/values';
import { buildHarness } from './harness';
import { fatalProbes } from './fatalHarness';
import { CASES, GATEWAY_CASE_FLOW, GATEWAY_CASE_VARIABLES, MARKS, type GatewayCase } from './gatewayHarness';
import { PROBES, type Probe } from './probes';
import { FATAL_FLOW_VARIABLES, GOLDEN_ENV, GOLDEN_EPV, GOLDEN_ITEM, GOLDEN_VARIABLES, type GoldenVariable } from './variables';

const SYSTEM_IDS = new Map(Object.entries(SYSTEM_DATA_TYPES).map(([id, name]) => [name, id]));

function ref(type: string): TwxRef {
  const id = type === 'GoldenItem' ? '12.golden-item' : (SYSTEM_IDS.get(type) ?? `12.golden-${type.toLowerCase()}`);
  return { raw: `/${id}`, id };
}

export const GOLDEN_ITEM_BO: TwxBusinessObject = {
  kind: 'businessObject',
  id: '12.golden-item',
  name: GOLDEN_ITEM.name,
  fields: GOLDEN_ITEM.fields.map((f) => ({ name: f.name, type: ref(f.type), isList: f.isList, required: false, hidden: false })),
};

/** GoldenEPV as tw-mock reads it from an export: each default (the text BAW stores) read by the variable's type, as loadTwx does. */
export function goldenEpvValues(): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const v of GOLDEN_EPV.variables) values[v.name] = literalByType('default' in v ? v.default : undefined, v.type, `EPV ${GOLDEN_EPV.name}.${v.name}`, () => {});
  return { [GOLDEN_EPV.name]: values };
}

const ENVIRONMENT_TYPE_IDS = { development: '2093.0', test: '2093.1', staging: '2093.2', production: '2093.3' } as const;

/** The environment variables of the golden app as twx-kit reads them from an export. */
export function goldenEnvironmentSet(): TwxEnvironmentVariableSet {
  return {
    kind: 'environmentVariables',
    id: '62.golden-env',
    name: 'Environment Variables',
    variables: GOLDEN_ENV.map((v, i) => ({
      id: `golden-env-${i + 1}`,
      name: v.name,
      ...('default' in v ? { defaultValue: v.default } : {}),
      environmentValues: (Object.keys(ENVIRONMENT_TYPE_IDS) as (keyof typeof ENVIRONMENT_TYPE_IDS)[])
        .filter((t) => t in v)
        .map((t) => ({ environmentTypeId: ENVIRONMENT_TYPE_IDS[t], value: (v as Record<string, string>)[t]! })),
    })),
  } as TwxEnvironmentVariableSet;
}

/** The "TW Mock Golden" service flow as tw-mock sees it (or another golden flow, with its variables). */
export function goldenService(variables: readonly GoldenVariable[] = GOLDEN_VARIABLES, name = 'TW Mock Golden', withAppData = false): TwMockService {
  const variable = (v: GoldenVariable): TwxVariable => ({
    id: `golden.${v.name}`,
    name: v.name,
    type: ref(v.type),
    isList: v.isList ?? false,
    hasDefault: v.default !== undefined,
    ...(v.default !== undefined ? { defaultValue: v.default } : {}),
  });
  const parameter = (v: GoldenVariable, direction: 'input' | 'output'): TwxParameter => ({ ...variable(v), direction });
  const model = {
    kind: 'service',
    serviceType: 'serviceFlow',
    id: '1.golden',
    name,
    inputs: variables.filter((v) => v.kind === 'input').map((v) => parameter(v, 'input')),
    outputs: variables.filter((v) => v.kind === 'output').map((v) => parameter(v, 'output')),
    variables: variables.filter((v) => v.kind === 'private').map(variable),
    epvs: [],
    nodes: [],
    flows: [],
    hasModel: true,
  } as unknown as TwxService;
  const app = withAppData
    ? new TwMockApp({} as TwxFile, createRegistry([GOLDEN_ITEM_BO]), goldenEpvValues(), [goldenEnvironmentSet()], [], [], 20000)
    : new TwMockApp({} as TwxFile, createRegistry([GOLDEN_ITEM_BO]), {}, [], [], [], 20000);
  return new TwMockService(app, model, []);
}

export interface HarnessOutput {
  harness: number;
  count: number;
  results: Record<string, unknown>;
}

/** The harness output in tw-mock (probes marked notOnBaw are left out, as on BAW). */
export function runHarnessInTwMock(probes: readonly Probe[] = PROBES): HarnessOutput {
  const tw = goldenService().createTw();
  runScript(tw, buildHarness(probes), { name: 'TW Mock Golden', timeout: 20000 });
  return JSON.parse(tw.local.resultJson as string) as HarnessOutput;
}

/**
 * The probes of the fatal flow in tw-mock, as the fatal flow runs them on BAW:
 * one probe per pass, in a service with the fatal flow's variables. A probe
 * that raises a fatal error (TwMockFatalError: its try/catch does not catch
 * it) records { fatal: "<class>: <message>" }, as the error boundary event
 * does on BAW; the others { ok } or { threw }.
 */
export function runFatalProbesInTwMock(): HarnessOutput {
  const results: Record<string, unknown> = {};
  for (const p of fatalProbes()) {
    // Debug on BAW 23.0.2 ran in the Development environment (q17-env gave GOLDEN_ENV's Development value).
    const tw = goldenService(FATAL_FLOW_VARIABLES, 'TW Mock Golden Fatal', true).createTw({ environment: 'development' });
    try {
      runScript(tw, buildHarness([{ id: p.id, question: p.question, code: p.code }]), { name: 'TW Mock Golden Fatal', timeout: 20000 });
      results[p.id] = (JSON.parse(tw.local.resultJson as string) as HarnessOutput).results[p.id];
    } catch (e) {
      const fatal = e instanceof TwMockScriptError ? e.fatal : e instanceof TwMockFatalError ? e : undefined;
      if (!fatal) throw e;
      results[p.id] = { fatal: `${fatal.bawClass}: ${fatal.bawMessage}` };
    }
  }
  return { harness: 1, count: Object.keys(results).length, results };
}

const MARK_TAKEN: Record<keyof typeof MARKS, string> = { 'Mark A': 'A', 'Mark B': 'B', 'Mark condition': 'condition', 'Mark default': 'default', 'Mark empty': 'empty' };

/** The model of one case's gateway as the export would hold it: a condition on every flow drawn with one, the default flag, conditionOrder from the table. */
export function caseModel(c: GatewayCase): { model: TwxService; gateway: TwxGatewayNode } {
  const gateway = { kind: 'gateway', id: 'gateway', name: c.id, gatewayType: 'exclusive' } as unknown as TwxGatewayNode;
  const marks = [...new Set(c.flows.map((f) => f.mark))].map((m) => ({ kind: 'script', id: m, name: m }));
  const flows: TwxFlow[] = c.flows.map((f, i) => {
    const isDefault = f.condition === null || f.isDefault === true;
    return {
      id: `flow${i + 1}`,
      name: '',
      sourceId: 'gateway',
      targetId: f.mark,
      ...(f.condition !== null && f.condition !== '' ? { condition: { kind: 'flowCondition', text: f.condition } } : {}),
      isDefault,
      ...(isDefault ? {} : { conditionOrder: f.order ?? i + 1 }),
    };
  });
  const model = {
    kind: 'service',
    serviceType: 'serviceFlow',
    id: '1.golden-case',
    name: GATEWAY_CASE_FLOW,
    inputs: [],
    outputs: [],
    variables: [],
    epvs: [],
    nodes: [gateway, ...marks],
    flows,
    hasModel: true,
  } as unknown as TwxService;
  return { model, gateway };
}

/** The gateway cases in tw-mock: the flow decideGateway takes ({ ok: { taken, evaluated } }), or { fatal } when it throws. */
export function runGatewaysInTwMock(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of CASES) {
    const { model, gateway } = caseModel(c);
    const tw = goldenService(GATEWAY_CASE_VARIABLES, GATEWAY_CASE_FLOW).createTw();
    try {
      const decision = decideGateway(model, gateway, 'service', tw, {});
      const evaluated = tw.local.gEval;
      out[c.id] = { ok: { taken: MARK_TAKEN[decision.targetId as keyof typeof MARKS], evaluated: evaluated === undefined || evaluated === null ? '' : String(evaluated) } };
    } catch (e) {
      out[c.id] = { fatal: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}
