// The BPD reader on the synthetic export: the diagram (lanes from both
// models, classic positions, sub-process diagram objects), and the "Track
// Shipment" BPD of the `extended` objects (user task settings, pre/post
// assignments, activity conditions, loops in both models, UCA message events,
// correlators, EPV links). The XML is hand-written.

import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import type { TwxNode, TwxProcess } from '../src/model';
import {
  BPD_ID,
  CARRIER_UCA_ID,
  CHECK_STOCK_ID,
  ON_ERROR_ID,
  SHIPPING_EPV_ID,
  SUB_LANE_IDS,
  syntheticTwx,
  syntheticTwxBytes,
  TRACK_BPD_ID,
  TRACK_IDS,
} from '../src/testing/syntheticTwx';
import { openTwx } from '../src/twxFile';

const T = TRACK_IDS;

function node(process: TwxProcess, id: string): TwxNode {
  const n = process.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`node ${id} not found`);
  return n;
}

/** The synthetic export with one object's XML changed. */
async function withObject(id: string, change: (xml: string) => string) {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes({ extended: true }));
  const xml = await zip.file(`objects/${id}.xml`)!.async('string');
  zip.file(`objects/${id}.xml`, change(xml));
  return openTwx(await zip.generateAsync({ type: 'uint8array' }));
}

describe('the diagram of a BPD', () => {
  it('reads lanes, heights, the pool width and the classic positions relative to the lane', async () => {
    const twx = await syntheticTwx();
    const bpd = (await twx.readObject(BPD_ID)) as TwxProcess;
    expect(bpd).toMatchObject({ kind: 'bpd', id: BPD_ID, name: 'Synthetic Order', hasModel: true, bpmnId: BPD_ID });
    expect(bpd.documentation).toBe('Reviews an order and approves or rejects it.');
    expect(bpd.lanes).toEqual({
      poolWidth: 900,
      lanes: [
        { id: 'lane:customer', name: 'Customer', nodeIds: ['node:start', 'node:review'], height: 200, source: 'classic' },
        { id: 'lane:system', name: 'System', nodeIds: ['node:gateway', 'node:done', 'node:rejected'], height: 160, source: 'classic' },
      ],
    });
    expect(node(bpd, 'node:gateway')).toMatchObject({
      kind: 'gateway',
      gatewayType: 'exclusive',
      laneId: 'lane:system',
      defaultFlowId: 'flow:rejected',
      diagram: { visual: { x: 400, y: 60, width: 32, height: 32 }, classic: { kind: 'inLane', laneId: 'lane:system', location: { x: 400, y: 60 } } },
    });
    expect(node(bpd, 'node:review')).toMatchObject({ kind: 'call', activityType: 'ServiceTask', calledElement: { id: '1.00000000-0000-4000-8000-000000000002' } });
    expect(bpd.flows.filter((f) => f.isDefault).map((f) => f.id)).toEqual(['flow:rejected']);
    expect(bpd.flows.find((f) => f.id === 'flow:done')?.condition).toEqual({ kind: 'flowCondition', text: 'tw.local.approved == true' });
    expect(twx.readIssues).toEqual([]);
  });

  it('reads sub-processes: nodes with parentId, and their lanes and positions from the diagram objects', async () => {
    const twx = await syntheticTwx({ subProcess: true });
    const bpd = (await twx.readObject(BPD_ID)) as TwxProcess;
    const check = node(bpd, CHECK_STOCK_ID);
    expect(check).toMatchObject({ kind: 'subProcess', triggeredByEvent: false, laneId: 'lane:system' });
    expect(check.kind === 'subProcess' && check.lanes?.lanes.map((l) => [l.id, l.height, l.source, l.nodeIds])).toEqual([
      [SUB_LANE_IDS.warehouse, 150, 'classic', ['node:check-start', 'node:count', 'node:timeout']],
      [SUB_LANE_IDS.shipping, 120, 'classic', ['node:reserve', 'node:check-end']],
    ]);
    expect(node(bpd, 'node:count')).toMatchObject({
      parentId: CHECK_STOCK_ID,
      laneId: SUB_LANE_IDS.warehouse,
      diagram: { classic: { kind: 'inLane', laneId: SUB_LANE_IDS.warehouse, location: { x: 150, y: 57 } } },
    });
    expect(node(bpd, 'node:timeout').diagram?.classic).toEqual({ kind: 'attached', laneId: SUB_LANE_IDS.warehouse, hostId: 'node:count' });
    // Reserve Items has no diagram object: its nodes have no lane and no position.
    expect(node(bpd, 'node:reserve-start')).not.toHaveProperty('laneId');
    expect(node(bpd, 'node:reserve-start').diagram?.classic).toBeUndefined();
    const onError = node(bpd, ON_ERROR_ID);
    expect(onError.kind === 'subProcess' && [onError.triggeredByEvent, onError.lanes?.lanes.map((l) => l.name)]).toEqual([true, ['All Users', 'Escalation']]);
    // Nodes in document order, a sub-process's nodes right after it.
    expect(bpd.nodes.map((n) => n.id).slice(bpd.nodes.findIndex((n) => n.id === CHECK_STOCK_ID), bpd.nodes.findIndex((n) => n.id === 'node:check-end') + 1)).toEqual([
      CHECK_STOCK_ID, 'node:check-start', 'node:count', 'node:timeout', 'node:reserve', 'node:reserve-start', 'node:reserve-end', 'node:check-end',
    ]);
    // The diagram objects themselves: no model of their own, their parent named.
    expect(await twx.readObject(`25.${CHECK_STOCK_ID}`)).toMatchObject({ kind: 'bpd', hasModel: false, parentBpdId: BPD_ID, nodes: [] });
    expect(twx.readIssues).toEqual([]);
  });
});

describe('the Track Shipment BPD', () => {
  let bpd: TwxProcess;
  let issues: unknown[];

  beforeAll(async () => {
    const twx = await syntheticTwx({ extended: true });
    bpd = (await twx.readObject(TRACK_BPD_ID)) as TwxProcess;
    issues = twx.readIssues.filter((i) => i.objectId === TRACK_BPD_ID);
  });

  it('reads it without issues', () => {
    expect(issues).toEqual([]);
  });

  it('adds the empty lane only the BPMN2 laneSet has, with its height', () => {
    expect(bpd.lanes?.lanes.map((l) => [l.name, l.source, l.height, l.nodeIds.length])).toEqual([
      ['Clerk', 'classic', 300, 10],
      ['System', 'bpmn2', 100, 0],
    ]);
  });

  it('reads the user task settings, pre/post assignments (target from <from>) in order and the activity condition', () => {
    expect(node(bpd, T.approve)).toMatchObject({
      kind: 'call',
      activityType: 'InlineUserTask',
      userTask: {
        assignmentType: 'Lane',
        priority: 'High',
        dueDate: { type: 'TimeCalculation', value: '2', unit: 'Hours', timeOfDay: '09:00' },
        subject: 'Approve <#= tw.local.status #>',
      },
      preAssignments: [
        { target: 'tw.local.status', value: '"open"' },
        { target: 'tw.local.count', value: '0' },
      ],
      postAssignments: [{ target: 'tw.local.status', value: '"approved"' }],
      condition: { enabled: true, script: { kind: 'activityCondition', text: 'tw.local.status != "done"' } },
    });
  });

  it('takes pre-assignments from the classic model when BPMN2 has none', () => {
    expect(node(bpd, T.rate)).toMatchObject({ preAssignments: [{ target: 'tw.local.status', value: '"rating"' }] });
    expect(node(bpd, T.rate)).not.toHaveProperty('postAssignments');
  });

  it('reads loops: BPMN2 loopSettings, else the classic coded fields', () => {
    expect(node(bpd, T.count)).toMatchObject({ loop: { kind: 'standard', condition: { kind: 'loopCondition', text: 'tw.local.count < 3' }, maximum: '5' } });
    expect(node(bpd, T.rate)).toMatchObject({
      loop: {
        kind: 'multiInstance',
        isSequential: false,
        instances: 'tw.local.parcels.listLength',
        flowCondition: 'Complex',
        completionCondition: { kind: 'completionCondition', text: 'tw.local.status == "rated"' },
        cancelRemainingInstances: true,
      },
    });
    expect(node(bpd, T.notify)).toMatchObject({ loop: { kind: 'multiInstance', isSequential: true, instances: '4', flowCondition: 'All', cancelRemainingInstances: false } });
    expect(node(bpd, T.approve)).not.toHaveProperty('loop');
  });

  it('reads timer and error boundary events', () => {
    expect(node(bpd, T.approveTimer)).toMatchObject({
      kind: 'event',
      position: 'boundary',
      attachedToId: T.approve,
      interrupting: false,
      parallelMultiple: true,
      definitions: [{ kind: 'timer', dateType: 'Now', relativeDirection: 'AfterStart', relativeTime: '30', relativeTimeResolution: 'Minutes' }],
      diagram: { classic: { kind: 'attached', laneId: T.clerkLane, hostId: T.approve } },
    });
    expect(node(bpd, T.rateError)).toMatchObject({ definitions: [{ kind: 'error', catchAll: true }], interrupting: true });
  });

  it('reads UCA message events: the catch with correlation and output mappings, the throw with input mappings', () => {
    expect(node(bpd, T.wait)).toMatchObject({
      position: 'intermediateCatch',
      defaultFlowId: 'track:f7',
      definitions: [
        {
          kind: 'message',
          uca: { id: CARRIER_UCA_ID },
          eventId: 'track:wait:event',
          consumeMessage: true,
          durableSubscription: false,
          correlationParameterId: '2055.carrier-order',
          script: { kind: 'messageEvent', text: 'log.info("carrier update");' },
        },
      ],
      outputMappings: [{ kind: 'mapped', parameterId: '2055.carrier-status', value: 'tw.local.status' }],
    });
    expect(node(bpd, T.tell)).toMatchObject({
      position: 'intermediateThrow',
      definitions: [{ kind: 'message', uca: { id: CARRIER_UCA_ID } }],
      inputMappings: [{ kind: 'mapped', parameterId: '2055.carrier-order', value: 'tw.local.orderId' }],
    });
    const tell = node(bpd, T.tell);
    expect(tell.kind === 'event' && tell.definitions[0]).not.toHaveProperty('script');
  });

  it('marks the default flow of an event (extensionElements/default)', () => {
    expect(bpd.flows.filter((f) => f.isDefault).map((f) => f.id)).toEqual(['track:f1', 'track:f7']);
  });

  it('reads inputs with the correlator flag, variables with the classic default and tracking, EPV links', () => {
    expect(bpd.inputs).toEqual([
      {
        id: T.order,
        name: 'orderId',
        direction: 'input',
        isList: false,
        hasDefault: false,
        type: { raw: 'itm.12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022' },
        seq: 1,
        correlator: true,
      },
    ]);
    expect(bpd.variables.map((v) => [v.name, v.isList, v.hasDefault, v.defaultValue, v.tracked])).toEqual([
      ['status', false, true, '"new"', true],
      ['parcels', true, false, undefined, undefined],
    ]);
    expect(bpd.epvs.map((e) => e.id)).toEqual([SHIPPING_EPV_ID]);
    expect(bpd.description).toBe('<p>Classic description.</p>');
  });

  it('is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(bpd))).toEqual(bpd);
  });
});

describe('BPD reader issues', () => {
  it('reports a difference between the classic and the BPMN2 assignments and loops; BPMN2 wins', async () => {
    const twx = await withObject(TRACK_BPD_ID, (xml) =>
      xml
        .replace('<loopMaximum>5</loopMaximum>', '<loopMaximum>9</loopMaximum>')
        .replace(`<attachedEvent id="${T.approveTimer}"/>`, `<attachedEvent id="${T.approveTimer}"/><assignment><assignTime>2</assignTime><to>"x"</to><from>tw.local.status</from></assignment>`),
    );
    const bpd = (await twx.readObject(TRACK_BPD_ID)) as TwxProcess;
    expect(twx.readIssues.map((i) => [i.code, i.elementId])).toEqual([
      ['model-mismatch', T.approve],
      ['model-mismatch', T.count],
    ]);
    expect(node(bpd, T.count)).toMatchObject({ loop: { maximum: '5' } });
    expect(node(bpd, T.approve)).toMatchObject({ postAssignments: [{ target: 'tw.local.status', value: '"approved"' }] });
  });

  it('reports a child the reader does not know, and reads the rest', async () => {
    const twx = await withObject(TRACK_BPD_ID, (xml) =>
      xml.replace('&lt;bpmn:script&gt;tw.local.count++;', '&lt;ext:futureChild/&gt;&lt;bpmn:script&gt;tw.local.count++;'),
    );
    await twx.readObject(TRACK_BPD_ID);
    expect(twx.readIssues.map((i) => [i.code, i.elementId, i.element])).toEqual([['unknown-child', T.count, 'futureChild']]);
  });

  it.each([
    ['no-model', (xml: string) => xml.replace(/<bpmn2Data>[\s\S]*<\/bpmn2Data>/, '<bpmn2Data isNull="true"/>')],
    ['doctype', (xml: string) => xml.replace('&lt;bpmn:definitions', '&lt;!DOCTYPE x&gt;&lt;bpmn:definitions')],
    ['unreadable-model', (xml: string) => xml.replace(/<bpmn2Data>[\s\S]*<\/bpmn2Data>/, '<bpmn2Data>no model</bpmn2Data>')],
    ['no-process', (xml: string) => xml.replace(/&lt;bpmn:process [\s\S]*&lt;\/bpmn:process&gt;/, '')],
  ])('keeps a BPD without a readable BPMN2 model, with the issue %s', async (code, change) => {
    const twx = await withObject(TRACK_BPD_ID, change);
    const bpd = await twx.readObject(TRACK_BPD_ID);
    expect(bpd).toMatchObject({ kind: 'bpd', id: TRACK_BPD_ID, name: 'Track Shipment', hasModel: false, nodes: [] });
    expect(twx.readIssues.map((i) => [i.code, i.objectId])).toEqual([[code, TRACK_BPD_ID]]);
    // Issue messages never quote the object's content.
    expect(twx.readIssues[0].message).not.toContain('DOCTYPE x');
  });
});
