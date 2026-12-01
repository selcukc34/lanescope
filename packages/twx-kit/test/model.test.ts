// Type test of the raw model: a small, hand-written example (made-up names
// and ids, no content from a real export) assigned to the types. The real
// check is `npm run typecheck` (tsconfig.json includes test/): the
// assignments must compile and every @ts-expect-error must be needed. The
// runtime checks only confirm the model is plain JSON.

import { describe, expect, it } from 'vitest';
import type {
  TwxArchive,
  TwxEpv,
  TwxEnvironmentVariableSet,
  TwxEventDefinition,
  TwxLoop,
  TwxMapping,
  TwxNode,
  TwxObjectModel,
  TwxProcess,
  TwxService,
  TwxUca,
  TwxBusinessObject,
} from '../src/index';

const DECIMAL = { raw: 'itm.12.00000000-0000-4000-8000-0000000000d1', id: '12.00000000-0000-4000-8000-0000000000d1' };
const PRICE_ID = '1.00000000-0000-4000-8000-000000000002';
const DISCOUNT_ID = '1.00000000-0000-4000-8000-000000000003';

const archive = {
  path: 'example.twx',
  package: {
    format: { buildId: 'EXAMPLE-0001', buildVersion: '8.6.6', fixPack: '0' },
    project: { id: '2066.example', name: 'Example App', shortName: 'EXA', isToolkit: false, isSystem: false },
    branch: { id: '2063.example', name: 'Main' },
    snapshot: { id: '2064.example', name: '1.0' },
    dependencies: [
      {
        prefix: '00000000-0000-4000-8000-0000000000aa',
        project: { name: 'Example Toolkit', shortName: 'EXT', isToolkit: true, isSystem: false },
        snapshot: { name: '2.0' },
      },
    ],
    objects: [{ id: '25.00000000-0000-4000-8000-000000000001', name: 'Order Example', kind: 'bpd', declaredType: 'bpd', inArchive: true }],
  },
  objects: [
    { id: '25.00000000-0000-4000-8000-000000000001', name: 'Order Example', kind: 'bpd', declaredType: 'bpd', inArchive: true },
    { id: PRICE_ID, name: 'Price Example', kind: 'service', declaredType: 'process', inArchive: true },
    { id: '64.00000000-0000-4000-8000-000000000064', name: 'Example View', kind: 'coachView', inArchive: false },
    { id: '6023.00000000-0000-4000-8000-000000006023', name: 'example.json', kind: 'externalServiceFile', declaredType: 'eSArtifact', inArchive: true },
  ],
  packedToolkits: [{ entry: 'toolkits/example.zip' }],
  issues: [
    { code: 'unknown-element', message: 'An element of an unknown form was kept as it is.', objectId: PRICE_ID },
    { code: 'unknown-child', message: 'Script task "Compute" has a child element that is not read.', objectId: PRICE_ID, elementId: 's:compute', element: 'exampleSetting' },
  ],
} satisfies TwxArchive;

const bpd = {
  kind: 'bpd',
  hasModel: true,
  id: '25.00000000-0000-4000-8000-000000000001',
  name: 'Order Example',
  documentation: '<html><body>Reviews an order.</body></html>',
  inputs: [{ id: '2007.in', name: 'order', direction: 'input', isList: false, hasDefault: false, seq: 1, correlator: true }],
  outputs: [],
  variables: [{ id: 'var:approved', name: 'approved', isList: false, hasDefault: true, defaultValue: 'false', tracked: true }],
  epvs: [{ raw: '21.00000000-0000-4000-8000-000000000021', id: '21.00000000-0000-4000-8000-000000000021' }],
  lanes: {
    poolWidth: 900,
    lanes: [
      { id: 'lane:a', name: 'Clerks', nodeIds: ['n:start', 'n:review'], height: 200, source: 'classic' },
      { id: 'lane:b', name: 'Empty Lane', nodeIds: [], height: 100, source: 'bpmn2' },
    ],
  },
  nodes: [
    {
      kind: 'event',
      id: 'n:start',
      name: 'Start',
      element: 'startEvent',
      position: 'start',
      definitions: [],
      laneId: 'lane:a',
      diagram: { visual: { x: 60, y: 80, width: 24, height: 24 }, classic: { kind: 'inLane', laneId: 'lane:a', location: { x: 60, y: 80 } } },
    },
    {
      kind: 'call',
      id: 'n:review',
      name: 'Review Order ',
      element: 'callActivity',
      activityType: 'UserTask',
      calledElement: { raw: PRICE_ID, id: PRICE_ID },
      laneId: 'lane:a',
      userTask: { assignmentType: 'Lane', priority: 'Normal', dueDate: { type: 'TimeCalculation', value: '1', unit: 'Hours' } },
      mappings: {
        inputs: [
          { kind: 'mapped', parameterId: '2055.amount', value: 'tw.local.amount', mappingMode: 'simple', counterpart: 'tw.inputs.amount' },
          { kind: 'mapped', parameterId: '2055.note', value: '""none""', mappingMode: 'literal' },
          { kind: 'notMapped', parameterId: '2055.extra' },
        ],
        outputs: [],
      },
      condition: { enabled: true, script: { kind: 'activityCondition', text: 'tw.local.amount > 0' } },
      preAssignments: [{ target: 'tw.local.status', value: '"open"' }],
      postAssignments: [{ target: 'tw.local.reviewed', value: 'true' }],
      loop: {
        kind: 'multiInstance',
        isSequential: false,
        instances: 'tw.local.orders.listLength',
        flowCondition: 'Complex',
        completionCondition: { kind: 'completionCondition', text: 'tw.local.done' },
        cancelRemainingInstances: true,
      },
    },
    {
      kind: 'event',
      id: 'n:timeout',
      name: 'Timeout',
      element: 'boundaryEvent',
      position: 'boundary',
      attachedToId: 'n:review',
      interrupting: true,
      parallelMultiple: false,
      definitions: [{ kind: 'timer', dateType: 'Now', relativeDirection: 'AfterStart', relativeTime: '3', relativeTimeResolution: 'Minutes' }],
      diagram: { classic: { kind: 'attached', laneId: 'lane:a', hostId: 'n:review' } },
    },
    {
      kind: 'subProcess',
      id: 'n:sub',
      name: 'Check Stock',
      element: 'subProcess',
      triggeredByEvent: false,
      lanes: { lanes: [{ id: 'sublane:a', name: 'Warehouse', nodeIds: ['n:count'], height: 150, source: 'classic' }] },
    },
    {
      kind: 'script',
      id: 'n:count',
      name: 'Count',
      element: 'scriptTask',
      parentId: 'n:sub',
      laneId: 'sublane:a',
      script: { kind: 'server', text: 'tw.local.count = 1;' },
      loop: { kind: 'standard', condition: { kind: 'loopCondition', text: 'tw.local.count < 3' }, maximum: '10' },
    },
    { kind: 'gateway', id: 'n:gw', name: 'Approved?', element: 'exclusiveGateway', gatewayType: 'exclusive', defaultFlowId: 'f:no' },
    { kind: 'gateway', id: 'n:wait', name: 'Wait For', element: 'eventBasedGateway', gatewayType: 'eventBased', eventGatewayType: 'Exclusive', instantiate: false },
    {
      kind: 'event',
      id: 'n:notify',
      name: 'Notify',
      element: 'intermediateThrowEvent',
      position: 'intermediateThrow',
      definitions: [
        {
          kind: 'message',
          uca: { raw: '4.00000000-0000-4000-8000-000000000004', id: '4.00000000-0000-4000-8000-000000000004' },
          consumeMessage: true,
          correlationParameterId: '2055.orderId',
        },
      ],
      outputMappings: [
        { kind: 'mapped', parameterId: '2055.orderId', value: 'tw.local.orderId', valueType: { raw: 'itm.12.00000000-0000-4000-8000-0000000000d2', id: '12.00000000-0000-4000-8000-0000000000d2' } },
      ],
    },
    {
      kind: 'unknown',
      id: 'n:odd',
      name: 'Odd',
      element: 'complexGateway',
      raw: { name: 'complexGateway', attrs: { id: 'n:odd', name: 'Odd' }, text: '', children: [] },
    },
  ],
  flows: [
    { id: 'f:yes', name: 'yes', sourceId: 'n:gw', targetId: 'n:end', isDefault: false, condition: { kind: 'flowCondition', text: 'tw.local.approved\t==\ttrue' } },
    { id: 'f:no', name: 'no', sourceId: 'n:gw', targetId: 'n:end', isDefault: true, visual: { sourcePort: 'bottomCenter', targetPort: 'leftCenter' } },
  ],
} satisfies TwxProcess;

const service = {
  kind: 'service',
  id: PRICE_ID,
  name: 'Price Example',
  serviceType: 'clientSideHumanService',
  processType: '10',
  isShadow: false,
  inputs: [{ id: '2055.amount', name: 'amount', direction: 'input', type: DECIMAL, isList: false, hasDefault: false, seq: 1 }],
  outputs: [{ id: '2055.total', name: 'total', direction: 'output', type: DECIMAL, isList: false, hasDefault: false, seq: 2 }],
  variables: [{ id: '2056.tmp', name: 'tmp', type: DECIMAL, isList: true, hasDefault: false, transient: false }],
  epvs: [],
  hasModel: true,
  startPoint: { x: 40, y: 100 },
  nodes: [
    {
      kind: 'script',
      id: 's:compute',
      name: 'Compute',
      element: 'scriptTask',
      script: { kind: 'clientSide', language: 'text/x-javascript', text: 'tw.local.total = tw.local.amount * 1.2;\n' },
      preAssignment: { kind: 'preAssignment', text: 'tw.local.tmp = [];' },
    },
    {
      kind: 'call',
      id: 's:call',
      name: 'Call Discount',
      element: 'callActivity',
      activityType: 'CalledProcess',
      calledElement: { raw: `/${DISCOUNT_ID}`, id: DISCOUNT_ID },
      mappings: {
        inputs: [{ kind: 'unsupported', parameterId: '2055.x', raw: { name: 'dataInputAssociation', attrs: {}, text: '', children: [] } }],
        outputs: [{ kind: 'mapped', parameterId: '2055.discount', value: 'tw.local.tmp[0]', counterpart: 'tw.outputs.discount' }],
      },
    },
    {
      kind: 'coach',
      id: 's:coach',
      name: 'Enter Amount',
      element: 'formTask',
      controls: [{ id: 'Button1', label: 'OK', binding: 'tw.local.amount', view: { raw: '64.00000000-0000-4000-8000-000000000064', id: '64.00000000-0000-4000-8000-000000000064' } }],
      boundaryEvents: [{ flowId: 's:f:ok', bindingId: 'binding:ok', controlPath: 'Button1' }],
    },
    { kind: 'event', id: 's:stay', name: 'Stay', element: 'intermediateThrowEvent', position: 'intermediateThrow', definitions: [{ kind: 'stayOnPage' }] },
    {
      kind: 'event',
      id: 's:end',
      name: 'End',
      element: 'endEvent',
      position: 'end',
      definitions: [{ kind: 'error', errorCode: 'EXAMPLE_ERROR' }],
      endStateId: 'end-state:1',
      postAssignment: { kind: 'postAssignment', text: '' },
    },
  ],
  flows: [
    { id: 's:f:ok', name: 'OK', sourceId: 's:coach', targetId: 's:end', isDefault: false, coachEvent: { flowId: 's:f:ok', bindingId: 'binding:ok', controlPath: 'Button1' } },
    { id: 's:f:big', name: 'Big', sourceId: 's:gw', targetId: 's:end', isDefault: false, conditionOrder: 1, condition: { kind: 'flowCondition', text: 'tw.local.total > 100' } },
  ],
} satisfies TwxService;

const external = {
  kind: 'service',
  id: '1.00000000-0000-4000-8000-000000000011',
  name: 'Example REST',
  serviceType: 'externalService',
  processType: '11',
  inputs: [],
  outputs: [],
  variables: [],
  epvs: [],
  nodes: [
    {
      kind: 'integration',
      id: 'r:get',
      name: 'Get Rate',
      element: 'serviceTask',
      externalService: { raw: '/1.00000000-0000-4000-8000-000000000011', id: '1.00000000-0000-4000-8000-000000000011' },
      operationRef: 'ns:getRate',
      mappings: { inputs: [], outputs: [] },
    },
  ],
  flows: [],
  hasModel: false,
  operations: [{ id: 'getRate', name: 'getRate', inputs: [], outputs: [{ id: 'out', name: 'rate', direction: 'output', isList: false, hasDefault: false }] }],
} satisfies TwxService;

const businessObject = {
  kind: 'businessObject',
  id: '12.00000000-0000-4000-8000-000000000012',
  name: 'OrderExample',
  isShadow: false,
  fields: [{ name: 'lines', type: DECIMAL, isList: true, required: false, hidden: false }],
} satisfies TwxBusinessObject;

const epv = {
  kind: 'epv',
  id: '21.00000000-0000-4000-8000-000000000021',
  name: 'Settings',
  variables: [{ id: '2077.a', name: 'minutes', type: DECIMAL, defaultValue: '5', seq: 0 }],
} satisfies TwxEpv;

const env = {
  kind: 'environmentVariables',
  id: '62.00000000-0000-4000-8000-000000000062',
  name: 'Environment Variables',
  variables: [
    {
      id: '2025.e',
      name: 'baseUrl',
      defaultValue: 'https://example.invalid',
      environmentValues: [{ environmentTypeId: '1', value: 'https://dev.example.invalid' }, { environmentTypeId: '4' }],
    },
  ],
} satisfies TwxEnvironmentVariableSet;

const messageUca = {
  kind: 'uca',
  id: '4.00000000-0000-4000-8000-000000000005',
  name: 'Parcel Scanned',
  enabled: true,
  trigger: { kind: 'message', eventName: '00000000-0000-4000-8000-0000000000e1' },
} satisfies TwxUca;

const sendNode = {
  kind: 'event',
  id: 'n:send',
  name: 'Send Parcel',
  element: 'intermediateThrowEvent',
  position: 'intermediateThrow',
  definitions: [{ kind: 'message', uca: { raw: messageUca.id, id: messageUca.id } }],
  inputMappings: [{ kind: 'mapped', parameterId: '2055.parcelId', value: 'tw.local.parcelId' }],
} satisfies TwxNode;

const uca = {
  kind: 'uca',
  id: '4.00000000-0000-4000-8000-000000000004',
  name: 'Order Arrived',
  enabled: true,
  service: { raw: '/1.00000000-0000-4000-8000-000000000009', id: '1.00000000-0000-4000-8000-000000000009' },
  trigger: { kind: 'scheduled', frequency: '1', minutes: '30' },
} satisfies TwxUca;

const objects: TwxObjectModel[] = [
  bpd,
  service,
  external,
  businessObject,
  epv,
  env,
  uca,
  messageUca,
  { kind: 'managedAsset', id: '61.00000000-0000-4000-8000-000000000061', name: 'helpers.js', assetType: 'J', mimeType: 'text/javascript', path: 'files/61.00000000-0000-4000-8000-000000000061/00000000-0000-4000-8000-0000000000f1' },
  { kind: 'unknown', objectKind: 'coachView', id: '64.00000000-0000-4000-8000-000000000064', name: 'Example View', element: 'coachView' },
];

/** Every node kind is handled: adding one to TwxNode without a case here fails the typecheck. */
function describeNode(node: TwxNode): string {
  switch (node.kind) {
    case 'event':
      return `${node.position} event`;
    case 'gateway':
      return `${node.gatewayType} gateway`;
    case 'script':
      return node.script?.kind ?? 'empty script';
    case 'call':
      return node.calledElement?.id ?? 'inline';
    case 'task':
      return node.element;
    case 'integration':
      return node.externalService.id;
    case 'coach':
      return `${node.boundaryEvents.length} boundary events`;
    case 'subProcess':
      return node.triggeredByEvent ? 'event sub-process' : 'sub-process';
    case 'unknown':
      return node.raw.name;
    default: {
      const never: never = node;
      return never;
    }
  }
}

/** Every loop kind is handled. */
function describeLoop(loop: TwxLoop): string {
  switch (loop.kind) {
    case 'standard':
      return loop.maximum ? 'bounded' : 'unbounded';
    case 'multiInstance':
      return loop.isSequential ? 'sequential' : 'parallel';
    case 'unknown':
      return loop.raw.name;
    default: {
      const never: never = loop;
      return never;
    }
  }
}

function describeDefinition(d: TwxEventDefinition): string {
  switch (d.kind) {
    case 'timer':
    case 'error':
    case 'message':
    case 'stayOnPage':
    case 'postponeTask':
    case 'terminate':
    case 'unknown':
      return d.kind;
    default: {
      const never: never = d;
      return never;
    }
  }
}

// Forms the types must reject. Each line below fails to compile without the
// directive above it, and a directive that is not needed fails `npm run typecheck`.
// @ts-expect-error a mapped value needs its parameter id and value
const badMapping: TwxMapping = { kind: 'mapped' };
// @ts-expect-error a gateway has no script
const badGateway: TwxNode = { kind: 'gateway', id: 'g', name: '', element: 'exclusiveGateway', gatewayType: 'exclusive', script: { kind: 'server', text: '' } };
// @ts-expect-error script kinds are a closed list
const badScript: TwxNode = { kind: 'script', id: 's', name: '', element: 'scriptTask', script: { kind: 'python', text: '' } };
// @ts-expect-error a gateway does not loop
const badLoop: TwxNode = { kind: 'gateway', id: 'g', name: '', element: 'exclusiveGateway', gatewayType: 'exclusive', loop: { kind: 'standard' } };
// @ts-expect-error an unknown node keeps its source element
const badUnknown: TwxNode = { kind: 'unknown', id: 'u', name: '', element: 'x' };

describe('raw model types', () => {
  it('accepts a hand-written example of every object kind', () => {
    expect(objects.map((o) => o.kind)).toEqual(['bpd', 'service', 'service', 'businessObject', 'epv', 'environmentVariables', 'uca', 'uca', 'managedAsset', 'unknown']);
    expect(describeNode(sendNode)).toBe('intermediateThrow event');
    expect(archive.objects).toHaveLength(4);
    expect([...bpd.nodes, ...service.nodes, ...external.nodes].map(describeNode)).toContain('exclusive gateway');
    expect(bpd.nodes.flatMap((n) => ('loop' in n && n.loop ? [describeLoop(n.loop)] : []))).toEqual(['parallel', 'bounded']);
    expect(service.nodes.flatMap((n): TwxEventDefinition[] => (n.kind === 'event' ? n.definitions : [])).map(describeDefinition)).toEqual(['stayOnPage', 'error']);
    expect([badMapping, badGateway, badScript, badUnknown, badLoop]).toHaveLength(5);
  });

  it('is plain JSON: a round trip changes nothing', () => {
    const model = { archive, objects };
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });
});
