// The service reader on the synthetic export's `extended` objects: every
// step form, the fields a runner needs, and the reader rule (nothing is lost
// silently).

import { beforeAll, describe, expect, it } from 'vitest';
import type { TwxFile } from '../src/twxFile';
import type { TwxNode, TwxService } from '../src/model';
import { CARRIER_SERVICE_ID, EDIT_SERVICE_ID, PRICE_SERVICE_ID, ROUTE_EPV_ID, ROUTE_SERVICE_ID, syntheticTwx } from '../src/testing/syntheticTwx';

let twx: TwxFile;
let route: TwxService;
let edit: TwxService;

const service = async (id: string) => {
  const model = await twx.readObject(id);
  if (model?.kind !== 'service') throw new Error(`${id} is not a service`);
  return model;
};
const node = (s: TwxService, name: string): TwxNode => {
  const n = s.nodes.find((x) => x.name === name);
  if (!n) throw new Error(`node "${name}" not found`);
  return n;
};

beforeAll(async () => {
  twx = await syntheticTwx({ extended: true });
  route = await service(ROUTE_SERVICE_ID);
  edit = await service(EDIT_SERVICE_ID);
});

describe('service flow', () => {
  it('reads the object: type, documentation, description, start point, EPV links', () => {
    expect(route).toMatchObject({
      kind: 'service',
      id: ROUTE_SERVICE_ID,
      name: 'Route Shipment',
      serviceType: 'serviceFlow',
      processType: '12',
      hasModel: true,
      documentation: '<p>Routes a shipment.</p>',
      description: '<p>Chooses a carrier.</p>',
      startPoint: { x: 10, y: 90 },
    });
    expect(route.epvs).toEqual([{ raw: `/${ROUTE_EPV_ID}`, id: ROUTE_EPV_ID }]);
  });

  it('merges classic parameters and variables into the BPMN2 ones by id: seq and defaults from the classic model', () => {
    expect(route.inputs.map((p) => [p.name, p.seq, p.hasDefault, p.defaultValue, p.type?.id])).toEqual([
      ['express', 1, false, undefined, '12.db884a3c-c533-44b7-bb2d-47bec8ad4022'],
      ['weight', 2, true, '0', '12.536b2aa5-a30f-4eca-87fa-3a28066753ee'],
    ]);
    expect(route.outputs.map((p) => [p.name, p.direction, p.seq])).toEqual([['carrier', 'output', 3]]);
    expect(route.variables).toEqual([
      {
        id: '2056.zone',
        name: 'zone',
        isList: false,
        type: { raw: 'itm.12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022' },
        hasDefault: true,
        defaultValue: '"north"',
        transient: true,
      },
    ]);
  });

  it('reads every step in document order; an element it does not know is an unknown node, kept whole', () => {
    expect(route.nodes.map((n) => [n.kind, n.name || n.element])).toEqual([
      ['unknown', 'future'],
      ['event', 'Start'],
      ['script', 'Pick Zone'],
      ['gateway', 'Heavy?'],
      ['call', 'Call Price'],
      ['event', 'Price Error'],
      ['integration', 'Book Carrier'],
      ['event', 'Shipped'],
      ['event', 'Failed'],
    ]);
    const unknown = node(route, 'future');
    expect(unknown.kind === 'unknown' && unknown.raw.name).toBe('property');
  });

  it('keeps script text exactly as parsed (the XML parser turns CRLF into LF; tabs stay), with its kind and language, and the pre/post scripts', () => {
    const pick = node(route, 'Pick Zone');
    expect(pick).toMatchObject({
      kind: 'script',
      script: { kind: 'server', language: 'text/x-javascript', text: 'if (tw.local.weight > 10) {\n\ttw.local.zone = "south";\n}' },
      preAssignment: { kind: 'preAssignment', text: 'tw.local.zone = null;' },
      postAssignment: { kind: 'postAssignment', text: 'log.info(tw.local.zone);' },
      diagram: { classic: { kind: 'absolute', location: { x: 100, y: 70 } } },
    });
    // Only the classic processPrePosts holds this one.
    expect(node(route, 'Call Price')).toMatchObject({ postAssignment: { kind: 'postAssignment', text: 'tw.local.priced = true;' } });
  });

  it('reads mappings as written: a literal keeps its quotes and mode; the other side and the value type are kept', () => {
    const call = node(route, 'Call Price');
    if (call.kind !== 'call') throw new Error('not a call');
    expect(call.activityType).toBe('CalledProcess');
    expect(call.calledElement).toEqual({ raw: PRICE_SERVICE_ID, id: PRICE_SERVICE_ID });
    expect(call.mappings).toEqual({
      inputs: [
        { kind: 'mapped', parameterId: '2055.amount', value: '""10""', mappingMode: 'literal', counterpart: 'tw.inputs.amount' },
        { kind: 'mapped', parameterId: '2055.gone', value: 'tw.local.weight * 2', counterpart: 'tw.inputs.gone' },
      ],
      outputs: [
        {
          kind: 'mapped',
          parameterId: '2055.total',
          value: 'tw.local.price',
          counterpart: 'tw.outputs.total',
          valueType: { raw: '12.536b2aa5-a30f-4eca-87fa-3a28066753ee', id: '12.536b2aa5-a30f-4eca-87fa-3a28066753ee' },
        },
      ],
    });
  });

  it('numbers the conditions of a gateway in the classic test order; the default flow has none', () => {
    const fromGateway = route.flows.filter((f) => f.sourceId === 'route:heavy');
    expect(fromGateway.map((f) => [f.name, f.condition?.text, f.conditionOrder, f.isDefault])).toEqual([
      ['light', 'tw.local.weight\t<=\t10', 2, false],
      ['heavy', 'tw.local.weight\t>\t10', 1, false],
      ['', undefined, undefined, true],
    ]);
    expect(fromGateway[0].condition).toMatchObject({ kind: 'flowCondition', language: 'text/x-javascript' });
    expect(node(route, 'Heavy?')).toMatchObject({ kind: 'gateway', gatewayType: 'exclusive', defaultFlowId: 'route:flow:other' });
  });

  it('reads events: an error boundary, an error end event, an end state', () => {
    expect(node(route, 'Price Error')).toMatchObject({
      kind: 'event',
      position: 'boundary',
      attachedToId: 'route:call',
      interrupting: true,
      definitions: [{ kind: 'error', catchAll: true }],
    });
    expect(node(route, 'Failed')).toMatchObject({ position: 'end', definitions: [{ kind: 'error', catchAll: false, errorCode: 'NO_CARRIER' }] });
    expect(node(route, 'Shipped')).toMatchObject({ position: 'end', definitions: [], endStateId: 'guid:shipped' });
  });

  it('reads an integration step and the operations of the external service it calls', async () => {
    expect(node(route, 'Book Carrier')).toMatchObject({
      kind: 'integration',
      externalService: { raw: `/${CARRIER_SERVICE_ID}`, id: CARRIER_SERVICE_ID },
      externalServiceRef: 'carrier:service',
      operationRef: 'carrier:op:book',
      mappings: { inputs: [{ kind: 'mapped', parameterId: 'carrier:in:weight', value: 'tw.local.weight' }], outputs: [] },
    });
    const carrier = await service(CARRIER_SERVICE_ID);
    expect(carrier).toMatchObject({ serviceType: 'externalService', hasModel: false, nodes: [] });
    expect(carrier.operations).toEqual([
      {
        id: 'book',
        name: 'book',
        inputs: [{ id: 'carrier:in:weight', name: 'weight', direction: 'input', isList: false, hasDefault: false, type: { raw: '/12.536b2aa5-a30f-4eca-87fa-3a28066753ee', id: '12.536b2aa5-a30f-4eca-87fa-3a28066753ee' } }],
        outputs: [{ id: 'carrier:out:code', name: 'code', direction: 'output', isList: false, hasDefault: false, type: { raw: '/12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022' } }],
      },
    ]);
  });

  it('reports a child it does not know (unknown-child) and goes on', () => {
    expect(twx.readIssues.filter((i) => i.objectId === ROUTE_SERVICE_ID)).toEqual([
      {
        code: 'unknown-child',
        message: '<scriptTask> has a child <futureSetting> the reader does not know; it is not read.',
        objectId: ROUTE_SERVICE_ID,
        elementId: 'route:pick',
        element: 'futureSetting',
      },
    ]);
  });
});

describe('client-side human service', () => {
  it('reads the signature from the globalUserTask, client-side scripts and isShadow', () => {
    expect(edit).toMatchObject({ serviceType: 'clientSideHumanService', isShadow: false, hasModel: true });
    expect(edit.outputs.map((p) => p.name)).toEqual(['note']);
    expect(node(edit, 'Prepare')).toMatchObject({ kind: 'script', script: { kind: 'clientSide', text: 'tw.local.note = "";' } });
    expect(node(edit, 'Stay')).toMatchObject({ kind: 'event', position: 'intermediateThrow', definitions: [{ kind: 'stayOnPage' }] });
  });

  it('reads a coach: its controls (nested ones included) and the boundary events its buttons fire', () => {
    const form = node(edit, 'Shipment Form');
    expect(form).toMatchObject({
      kind: 'coach',
      validationStayOnPagePaths: 'okbutton',
      controls: [
        { id: 'Note1', label: 'Note', view: { raw: '/64.00000000-0000-4000-8000-000000000008', id: '64.00000000-0000-4000-8000-000000000008' }, binding: 'tw.local.note' },
        { id: 'Section1' },
        { id: 'okbutton', label: 'OK' },
      ],
      boundaryEvents: [{ flowId: 'edit:flow:ok', bindingId: 'binding:ok', controlPath: 'okbutton' }],
    });
    expect(edit.flows.find((f) => f.id === 'edit:flow:ok')?.coachEvent).toEqual({ flowId: 'edit:flow:ok', bindingId: 'binding:ok', controlPath: 'okbutton' });
    expect(twx.readIssues.filter((i) => i.objectId === EDIT_SERVICE_ID)).toEqual([]);
  });
});

describe('the services of the base export', () => {
  it('reads Price Order: positions from nodeVisualInfo, a call without mappings', async () => {
    const price = await service(PRICE_SERVICE_ID);
    expect(price.nodes.map((n) => n.kind)).toEqual(['event', 'script', 'call', 'gateway', 'event', 'event']);
    expect(node(price, 'Compute Total').diagram).toEqual({ visual: { x: 120, y: 80, width: 95, height: 70 } });
    expect(node(price, 'Call Discount')).toMatchObject({ mappings: { inputs: [], outputs: [] } });
    expect(price.flows.map((f) => f.conditionOrder)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('reports classic parameters without a BPMN2 counterpart (Price Order has no ioSpecification)', async () => {
    await service(PRICE_SERVICE_ID);
    expect(twx.readIssues.filter((i) => i.objectId === PRICE_SERVICE_ID).map((i) => [i.code, i.elementId])).toEqual([
      ['model-mismatch', '2055.amount'],
      ['model-mismatch', '2055.total'],
    ]);
  });
});
