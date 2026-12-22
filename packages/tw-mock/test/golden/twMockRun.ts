// Runs the golden harness in tw-mock as BAW runs it: in a service flow
// "TW Mock Golden" whose inputs, output and private variables are those of
// variables.ts (declared through TwMockService.createTw, defaults included),
// with the business object GoldenItem. No export file is read.

import { SYSTEM_DATA_TYPES, type TwxBusinessObject, type TwxFile, type TwxParameter, type TwxRef, type TwxService, type TwxVariable } from 'twx-kit';
import { runScript, TwMockApp, TwMockService } from '../../src/index';
import { createRegistry } from '../../src/objects';
import { buildHarness } from './harness';
import { PROBES, type Probe } from './probes';
import { GOLDEN_ITEM, GOLDEN_VARIABLES } from './variables';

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

/** The "TW Mock Golden" service flow as tw-mock sees it. */
export function goldenService(): TwMockService {
  const variable = (v: (typeof GOLDEN_VARIABLES)[number]): TwxVariable => ({
    id: `golden.${v.name}`,
    name: v.name,
    type: ref(v.type),
    isList: v.isList ?? false,
    hasDefault: v.default !== undefined,
    ...(v.default !== undefined ? { defaultValue: v.default } : {}),
  });
  const parameter = (v: (typeof GOLDEN_VARIABLES)[number], direction: 'input' | 'output'): TwxParameter => ({ ...variable(v), direction });
  const model = {
    kind: 'service',
    serviceType: 'serviceFlow',
    id: '1.golden',
    name: 'TW Mock Golden',
    inputs: GOLDEN_VARIABLES.filter((v) => v.kind === 'input').map((v) => parameter(v, 'input')),
    outputs: GOLDEN_VARIABLES.filter((v) => v.kind === 'output').map((v) => parameter(v, 'output')),
    variables: GOLDEN_VARIABLES.filter((v) => v.kind === 'private').map(variable),
    epvs: [],
    nodes: [],
    flows: [],
    hasModel: true,
  } as unknown as TwxService;
  const app = new TwMockApp({} as TwxFile, createRegistry([GOLDEN_ITEM_BO]), {}, [], [], [], 20000);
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
