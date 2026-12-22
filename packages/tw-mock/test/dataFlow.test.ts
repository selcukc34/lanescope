// dataFlow on hand-built service models: which step writes a tw.local path a
// later step reads (linear, a gateway branch, a loop, paths that hold each
// other, dynamic access), call nodes as readers (input expressions) and
// writers (output targets), and chainWay, the way a chain case runs.

import type { TwxProcess, TwxService } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import { chainWay, dataFlow, pathsOverlap, type DataFlow, type DataFlowStep } from '../src/dataFlow';

type Node = Record<string, unknown> & { id: string; name: string; kind: string };

const start: Node = { id: 'start', name: 'Start', kind: 'event', position: 'start' };
const end: Node = { id: 'end', name: 'End', kind: 'event', position: 'end' };
const script = (id: string, text: string): Node => ({ id, name: id, kind: 'script', script: { kind: 'server', text } });
const gateway = (id: string): Node => ({ id, name: id, kind: 'gateway', gatewayType: 'exclusive' });

function service(nodes: Node[], flows: Array<[from: string, to: string, condition?: string]>): TwxService {
  return {
    kind: 'service',
    serviceType: 'serviceFlow',
    id: '1.test',
    name: 'Test',
    inputs: [],
    outputs: [],
    privates: [],
    nodes: [start, ...nodes, end],
    flows: flows.map(([sourceId, targetId, condition], i) => ({ id: `f${i}`, name: `f${i}`, sourceId, targetId, ...(condition ? { condition: { text: condition } } : {}) })),
  } as unknown as TwxService;
}

/** "writer → reader: paths" for every link. */
const links = (flow: DataFlow) => flow.links.map((l) => `${l.writer.node.name} → ${l.reader.node.name}: ${l.paths.join(', ')}`);
const step = (flow: DataFlow, name: string, kind = 'script') => flow.steps.find((s) => s.node.name === name && s.kind === kind) as DataFlowStep;

describe('dataFlow', () => {
  it('links a writer to the later steps that read what it wrote (linear)', () => {
    const flow = dataFlow(
      service(
        [script('A', 'tw.local.total = tw.local.amount * 2;'), script('B', 'tw.local.final = tw.local.total + 1;'), script('C', 'tw.local.note = "x";')],
        [['start', 'A'], ['A', 'B'], ['B', 'C'], ['C', 'end']],
      ),
    );
    expect(flow.steps.map((s) => [s.node.name, s.reads, s.writes])).toEqual([
      ['A', ['tw.local.amount'], ['tw.local.total']],
      ['B', ['tw.local.total'], ['tw.local.final']],
      ['C', [], ['tw.local.note']],
    ]);
    expect(links(flow)).toEqual(['A → B: tw.local.total']);
  });

  it('links nothing backwards: a reader before the writer is no reader of it', () => {
    const flow = dataFlow(service([script('A', 'tw.local.y = tw.local.x;'), script('B', 'tw.local.x = 1;')], [['start', 'A'], ['A', 'B'], ['B', 'end']]));
    expect(links(flow)).toEqual([]);
  });

  it('follows both branches of a gateway; the gateway is a reader of what its conditions read', () => {
    const flow = dataFlow(
      service(
        [script('A', 'tw.local.total = 5;'), gateway('G'), script('Yes', 'tw.local.r = tw.local.total;'), script('No', 'tw.local.r = tw.local.total - 1;'), script('Other', 'tw.local.q = tw.local.r;')],
        [['start', 'A'], ['A', 'G'], ['G', 'Yes', 'tw.local.total > 0'], ['G', 'No'], ['Yes', 'Other'], ['No', 'end'], ['Other', 'end']],
      ),
    );
    expect(links(flow)).toEqual(['A → G: tw.local.total', 'A → Yes: tw.local.total', 'A → No: tw.local.total', 'Yes → Other: tw.local.r']);
    expect(step(flow, 'G', 'gateway').reads).toEqual(['tw.local.total']);
    // No does not lead to Other: no link.
    expect(links(flow)).not.toContain('No → Other: tw.local.r');
  });

  it('follows a loop: a step can read what a later step wrote on the round before (each node visited once)', () => {
    const flow = dataFlow(
      service(
        [script('Init', 'tw.local.i = 0;'), script('Body', 'tw.local.sum = tw.local.sum + tw.local.i;'), script('Next', 'tw.local.i = tw.local.i + 1;'), gateway('More?')],
        [['start', 'Init'], ['Init', 'Body'], ['Body', 'Next'], ['Next', 'More?'], ['More?', 'Body', 'tw.local.i < 3'], ['More?', 'end']],
      ),
    );
    expect(links(flow)).toEqual([
      'Init → Body: tw.local.i',
      'Init → Next: tw.local.i',
      'Init → More?: tw.local.i',
      'Next → Body: tw.local.i',
      'Next → More?: tw.local.i',
    ]);
    // A step is no reader of itself (a chain of one step would run the same as its own case).
    const model = service(
      [script('Init', 'tw.local.i = 0;'), script('Body', 'tw.local.sum = tw.local.sum + tw.local.i;'), script('Next', 'tw.local.i = tw.local.i + 1;'), gateway('More?')],
      [['start', 'Init'], ['Init', 'Body'], ['Body', 'Next'], ['Next', 'More?'], ['More?', 'Body', 'tw.local.i < 3'], ['More?', 'end']],
    );
    const loop = dataFlow(model);
    // Next → Body runs round the loop: start, Init, Body, Next, More?, Body.
    expect(chainWay(model, step(loop, 'Next'), step(loop, 'Body'))?.map((n) => n.name)).toEqual(['Start', 'Init', 'Body', 'Next', 'More?', 'Body']);
  });

  it('links paths that hold each other, both ways (tw.local.order and tw.local.order.total)', () => {
    expect(pathsOverlap('tw.local.order', 'tw.local.order.total')).toBe(true);
    expect(pathsOverlap('tw.local.order.total', 'tw.local.order')).toBe(true);
    expect(pathsOverlap('tw.local.order', 'tw.local.orders')).toBe(false);
    const flow = dataFlow(
      service(
        [script('Whole', 'tw.local.order = {};'), script('Part', 'tw.local.order.total = 1;'), script('ReadPart', 'tw.local.a = tw.local.order.total;'), script('ReadWhole', 'tw.local.b = tw.local.order;')],
        [['start', 'Whole'], ['Whole', 'Part'], ['Part', 'ReadPart'], ['ReadPart', 'ReadWhole'], ['ReadWhole', 'end']],
      ),
    );
    expect(links(flow)).toContain('Whole → ReadPart: tw.local.order');
    expect(links(flow)).toContain('Part → ReadWhole: tw.local.order.total');
  });

  it('links nothing for dynamic access (tw.local[name]) and marks the step', () => {
    const flow = dataFlow(
      service(
        [script('A', 'tw.local.x = 1; var n = "x"; tw.local[n] = 2;'), script('B', 'var n = "x"; tw.local.y = tw.local[n];')],
        [['start', 'A'], ['A', 'B'], ['B', 'end']],
      ),
    );
    expect(step(flow, 'A').dynamic).toBe(true);
    expect(step(flow, 'B').dynamic).toBe(true);
    expect(links(flow)).toEqual([]);
  });

  it('orders the steps of one node: pre-assignment, script, post-assignment', () => {
    const flow = dataFlow(
      service(
        [{ ...script('A', 'tw.local.b = tw.local.a;'), preAssignment: { text: 'tw.local.a = 1;' }, postAssignment: { text: 'tw.local.c = tw.local.b;' } }],
        [['start', 'A'], ['A', 'end']],
      ),
    );
    expect(flow.steps.map((s) => s.kind)).toEqual(['preAssignment', 'script', 'postAssignment']);
    expect(links(flow)).toEqual(['A → A: tw.local.a', 'A → A: tw.local.b']);
    expect(flow.links.map((l) => `${l.writer.kind} → ${l.reader.kind}`)).toEqual(['preAssignment → script', 'script → postAssignment']);
  });

  it('a call node reads what its input expressions read (a literal or an unmapped input reads nothing) and writes its output targets', () => {
    const callee = {
      kind: 'service',
      serviceType: 'serviceFlow',
      id: '1.callee',
      name: 'Book Round',
      inputs: [
        { id: '2055.a', name: 'amount' },
        { id: '2055.m', name: 'mode' },
        { id: '2055.n', name: 'note' },
      ],
      outputs: [{ id: '2055.r', name: 'roundId' }],
      privates: [],
      nodes: [],
      flows: [],
    } as unknown as TwxService;
    const call: Node = {
      id: 'Call',
      name: 'Book',
      kind: 'call',
      calledElement: { id: '1.callee' },
      mappings: {
        inputs: [
          { kind: 'mapped', parameterId: '2055.a', value: 'tw.local.total * 2' },
          { kind: 'mapped', parameterId: '2055.m', value: '""express""' },
        ],
        outputs: [{ kind: 'mapped', parameterId: '2055.r', value: 'tw.local.bookingId' }],
      },
    };
    const model = service(
      [script('A', 'tw.local.total = 5;'), call, script('After', 'tw.local.done = tw.local.bookingId;')],
      [['start', 'A'], ['A', 'Call'], ['Call', 'After'], ['After', 'end']],
    );
    const flow = dataFlow(model, { calleeOf: () => callee as unknown as TwxService | TwxProcess });
    const book = step(flow, 'Book', 'call');
    expect(book.reads).toEqual(['tw.local.total']);
    expect(book.writes).toEqual(['tw.local.bookingId']);
    expect(book.inputs).toEqual([
      { name: 'amount', kind: 'expression', reads: ['tw.local.total'] },
      { name: 'mode', kind: 'literal', reads: [] },
      { name: 'note', kind: 'notMapped', reads: [] },
    ]);
    expect(book.outputs).toEqual([{ name: 'roundId', target: 'tw.local.bookingId' }]);
    expect(links(flow)).toEqual(['A → Book: tw.local.total', 'Book → After: tw.local.bookingId']);
    expect(chainWay(model, step(flow, 'A'), book)?.map((n) => n.name)).toEqual(['Start', 'A', 'Book']);
    // Without the callee the names come from the export (here only the parameter ids) and the unmapped input is not known.
    expect(step(dataFlow(model), 'Book', 'call').inputs?.map((i) => [i.name, i.kind])).toEqual([
      ['2055.a', 'expression'],
      ['2055.m', 'literal'],
    ]);
  });
});
