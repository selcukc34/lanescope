// The data of the Explorer trees (src/views/treeData): the Contents tree
// (groups, diagram order, sub-processes, services, business objects, the
// way back from a selection, change marks) and the Calls tree (roots, both
// modes, cycles, the depth limit, toolkit and unresolved calls). Synthetic
// data everywhere; the local exports only for counts.

import { describe, expect, it } from 'vitest';
import { readBpmnPackage } from '../../src/input/bpmnInput';
import { readProcessPackage } from '../../src/bpmn/bpmnReader';
import { buildCallGraph } from '../../src/model/callGraph';
import type { CalleeDiagramSource, FlowNode, Process, ProcessPackage, ServiceEntry } from '../../src/model/model';
import { readTwxPackage } from '../../src/twx/twxImport';
import { MAX_PATH_DEPTH } from '../../src/views/navigation';
import { CallsTree, changeDecoration, ContentsTree, diagramOrder, type TreeItemData } from '../../src/views/treeData';
import { hasLocalTwx, localTwx } from '../localFixtures';
import { BOB_ZIP } from '../paths';
import { BPD_ID, CARRIER_SERVICE_ID, DISCOUNT_SERVICE_ID, PRICE_SERVICE_ID, ROUTE_SERVICE_ID, syntheticTwxPackage, TRACK_BPD_ID } from '../syntheticPackage';

type Tree = { children(item: TreeItemData): TreeItemData[] | Promise<TreeItemData[]> };

/** The child of `item` with this label. */
async function child(tree: Tree, item: TreeItemData, label: string): Promise<TreeItemData> {
  const found = (await tree.children(item)).find((c) => c.label === label);
  if (!found) throw new Error(`no child "${label}" under "${item.label}"`);
  return found;
}

const labels = async (tree: Tree, item: TreeItemData) => (await tree.children(item)).map((c) => c.label);

/** Every item below `items`, depth first. */
async function walk(tree: Tree, items: TreeItemData[], out: TreeItemData[] = []): Promise<TreeItemData[]> {
  for (const item of items) {
    out.push(item);
    if (item.expandable) await walk(tree, await tree.children(item), out);
  }
  return out;
}

async function contentsOf(pkg: ProcessPackage, changes?: ConstructorParameters<typeof ContentsTree>[0]['changes']) {
  const tree = new ContentsTree({ fileName: 'order.twx', pkg, ...(changes ? { changes } : {}) });
  const [root] = tree.roots();
  return { tree, root };
}

const synthetic = () => syntheticTwxPackage({ subProcess: true, extended: true });
const processIdOf = (pkg: ProcessPackage, levelId: string) => pkg.processes.find((p) => (p.originalId ?? p.id) === levelId)!.id;

describe('Contents tree', () => {
  it('has the file as its root and a group per kind of object, with its count', async () => {
    const { tree, root } = await contentsOf(await synthetic());
    expect(root).toMatchObject({ id: 'contents', label: 'order.twx', icon: 'file', expandable: true, expanded: true });
    expect((await tree.children(root)).map((g) => [g.label, g.description, g.expanded === true])).toEqual([
      ['Processes', '2', true],
      ['Services', '5', false],
      ['Business objects', '1', false],
    ]);
  });

  it('leaves out an empty group (Bob output has no services)', async () => {
    const { tree, root } = await contentsOf(await readProcessPackage(await readBpmnPackage(BOB_ZIP)));
    expect(await labels(tree, root)).toEqual(['Processes', 'Business objects']);
  });

  it('lists a process flat, in diagram order, with gateways and without flows; a sub-process holds its inside', async () => {
    const pkg = await synthetic();
    const { tree, root } = await contentsOf(pkg);
    const order = await child(tree, await child(tree, root, 'Processes'), 'Synthetic Order');
    expect(order).toMatchObject({ icon: 'process', expandable: true, target: { kind: 'level', processId: processIdOf(pkg, BPD_ID), levelId: BPD_ID, below: [] } });
    expect(await labels(tree, order)).toEqual(['Start', 'On Error', 'Review Order', 'Check Stock', 'Approved?', 'Done', 'Rejected']);
    const flowIds = new Set(pkg.processes[0].flows.map((f) => f.id));
    expect((await walk(tree, [order])).some((i) => flowIds.has(i.target?.kind === 'level' ? (i.target.nodeId ?? '') : ''))).toBe(false);

    const check = await child(tree, order, 'Check Stock');
    expect(check).toMatchObject({ icon: 'subProcess', expandable: true });
    expect(await labels(tree, check)).toEqual(['Check Start', 'Timeout', 'Count Items', 'Reserve Items', 'Check End']);
    // A node inside: the level of its sub-process opens, then it is selected.
    const count = await child(tree, check, 'Count Items');
    const sub = check.target?.kind === 'level' ? check.target.nodeId : undefined;
    expect(count).toMatchObject({ icon: 'scriptTask', expandable: false });
    expect(count.target).toMatchObject({ kind: 'level', levelId: BPD_ID, below: [`sub:${pkg.processes[0].nodes.find((n) => n.id === sub)!.originalId ?? sub}`] });
    // A nested sub-process: one more level.
    const reserve = await child(tree, check, 'Reserve Items');
    expect(await labels(tree, reserve)).toEqual(['Reserve Start', 'Reserve End']);
    const reserveStart = await child(tree, reserve, 'Reserve Start');
    expect(reserveStart.target?.kind === 'level' && reserveStart.target.below).toHaveLength(2);
    expect(tree.parent(reserveStart)?.id).toBe(reserve.id);
    expect(tree.parent(check)?.id).toBe(order.id);
  });

  it('draws each kind with its icon and marks a loop with a short label', async () => {
    const { tree, root } = await contentsOf(await synthetic());
    const track = await child(tree, await child(tree, root, 'Processes'), 'Track Shipment');
    const items = await tree.children(track);
    const byLabel = Object.fromEntries(items.map((i) => [i.label, [i.icon, i.description]]));
    expect(byLabel).toMatchObject({
      Start: ['event', undefined],
      'Approve Shipment': ['userTask', undefined],
      'Count Parcels': ['scriptTask', 'loop'],
      'Rate Parcels': ['callActivity', 'multi-instance'],
      Notify: ['task', 'multi-instance'],
    });
    expect(items.find((i) => i.label === 'Count Parcels')!.tooltip).toBe('Script task: Count Parcels (Standard loop)');
  });

  it('lists services with their kind; a service with a diagram holds its steps, one without has no click', async () => {
    const { tree, root } = await contentsOf(await synthetic());
    const services = await child(tree, root, 'Services');
    expect((await tree.children(services)).map((s) => [s.label, s.description, s.expandable])).toEqual([
      ['Apply Discount', 'Service flow', true],
      ['Carrier API', 'External service', false],
      ['Edit Shipment', 'Client-side human service', true],
      ['Price Order', 'Service flow', true],
      ['Route Shipment', 'Service flow', true],
    ]);
    const carrier = await child(tree, services, 'Carrier API');
    expect(carrier.target).toBeUndefined();
    const price = await child(tree, services, 'Price Order');
    expect(price.target).toEqual({ kind: 'level', serviceId: PRICE_SERVICE_ID, levelId: PRICE_SERVICE_ID, below: [] });
    expect(await labels(tree, price)).toEqual(['Start', 'Compute Total', 'Call Discount', 'Has Total?', 'Priced', 'Unpriced']);
    expect((await child(tree, price, 'Call Discount')).target).toEqual({ kind: 'level', serviceId: PRICE_SERVICE_ID, levelId: PRICE_SERVICE_ID, below: [], nodeId: 'svc_call' });
    // A boundary event right after the step it is attached to.
    const route = await labels(tree, await child(tree, services, 'Route Shipment'));
    expect(route.indexOf('Price Error')).toBe(route.indexOf('Call Price') + 1);
  });

  it('lists business objects by name only; a click opens the Data tab', async () => {
    const { tree, root } = await contentsOf(await synthetic());
    const types = await tree.children(await child(tree, root, 'Business objects'));
    expect(types).toEqual([{ id: 'contents/t/Parcel', label: 'Parcel', icon: 'businessObject', expandable: false, tooltip: 'Business object: Parcel', target: { kind: 'dataType', name: 'Parcel' } }]);
  });

  it('never shows script text: only names, kinds and loop labels', async () => {
    const pkg = await synthetic();
    const { tree, root } = await contentsOf(pkg);
    const text = (await walk(tree, [root])).map((i) => `${i.label} ${i.description ?? ''} ${i.tooltip ?? ''}`).join('\n');
    const scripts = pkg.processes.flatMap((p) => p.nodes).flatMap((n) => (n.script ? [n.script.text.trim()] : []));
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(text).not.toContain(script);
  });

  it('keeps item ids across a new read of the same file', async () => {
    const ids = async () => {
      const { tree, root } = await contentsOf(await synthetic());
      return (await walk(tree, [root])).map((i) => i.id);
    };
    const first = await ids();
    expect(new Set(first).size).toBe(first.length);
    expect(await ids()).toEqual(first);
  });

  it('finds the item of a selection: a node inside sub-processes, a step of a service opened below a process, an object', async () => {
    const pkg = await synthetic();
    const { tree } = await contentsOf(pkg);
    const order = pkg.processes.find((p) => (p.originalId ?? p.id) === BPD_ID)!;
    const check = order.nodes.find((n) => n.name === 'Check Stock')!;
    const count = order.nodes.find((n) => n.name === 'Count Items')!;
    const found = await tree.find([BPD_ID, `sub:${check.originalId ?? check.id}`], count.id);
    expect(found?.label).toBe('Count Items');
    const chain: string[] = [];
    for (let at = found; at; at = tree.parent(at)) chain.unshift(at.label);
    expect(chain).toEqual(['order.twx', 'Processes', 'Synthetic Order', 'Check Stock', 'Count Items']);

    // A service opened from the process: the step of that service.
    expect((await tree.find([BPD_ID, PRICE_SERVICE_ID], 'svc_call'))?.id).toBe(`contents/s/${PRICE_SERVICE_ID}/n/svc_call`);
    // No node: the object shown; an unknown node: the object too.
    expect((await tree.find([BPD_ID]))?.label).toBe('Synthetic Order');
    expect((await tree.find([TRACK_BPD_ID], 'nothing'))?.label).toBe('Track Shipment');
    expect(await tree.find(['25.unknown'])).toBeUndefined();
  });

  it('marks the added and changed nodes of the compared process, and the process itself; nothing elsewhere', async () => {
    const pkg = await synthetic();
    const order = pkg.processes.find((p) => (p.originalId ?? p.id) === BPD_ID)!;
    const review = order.nodes.find((n) => n.name === 'Review Order')!.id;
    const done = order.nodes.find((n) => n.name === 'Done')!.id;
    const { tree, root } = await contentsOf(pkg, { processId: order.id, marks: { [review]: 'changed', [done]: 'added' } });
    const processes = await child(tree, root, 'Processes');
    const orderItem = await child(tree, processes, 'Synthetic Order');
    expect(orderItem.change).toBe('changed');
    expect((await child(tree, orderItem, 'Review Order')).change).toBe('changed');
    expect((await child(tree, orderItem, 'Done')).change).toBe('added');
    expect((await child(tree, orderItem, 'Start')).change).toBeUndefined();
    expect((await child(tree, processes, 'Track Shipment')).change).toBeUndefined();
    // Without marks (no comparison, or highlighting off): nothing.
    const plain = await contentsOf(pkg);
    expect((await walk(plain.tree, [plain.root])).some((i) => i.change !== undefined)).toBe(false);
  });

  it('decorates a mark as the Source Control view does: A in the added colour, M in the modified colour', () => {
    expect(changeDecoration('added')).toEqual({ badge: 'A', color: 'gitDecoration.addedResourceForeground', tooltip: 'Added' });
    expect(changeDecoration('changed')).toEqual({ badge: 'M', color: 'gitDecoration.modifiedResourceForeground', tooltip: 'Changed' });
    expect(changeDecoration(undefined)).toBeUndefined();
  });
});

describe('diagram order', () => {
  const node = (id: string, extra: Partial<FlowNode> = {}): FlowNode => ({ id, name: id, kind: 'task', originalType: 'task', inputs: [], outputs: [], ...extra });
  const process = (nodes: FlowNode[], flows: Array<[string, string]>): Process => ({
    id: 'p',
    name: 'P',
    documentation: '',
    lanes: [],
    nodes,
    flows: flows.map(([s, t], i) => ({ id: `f${i}`, name: '', sourceId: s, targetId: t, isDefault: false })),
  });

  it('goes by the bounds, left to right then top to bottom, when every node has them', () => {
    const at = (x: number, y: number) => ({ bounds: { x, y, width: 10, height: 10 } });
    const p = process([node('c', at(200, 0)), node('b', at(100, 50)), node('a', at(100, 0)), node('d', at(0, 300))], []);
    expect(diagramOrder(p).map((n) => n.id)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('goes by the flows without bounds: from the nodes nothing leads to, then the unreached ones in document order', () => {
    const p = process([node('end'), node('loose'), node('task'), node('start'), node('gw')], [
      ['start', 'task'],
      ['task', 'gw'],
      ['gw', 'end'],
      ['gw', 'task'],
    ]);
    // "loose" has no incoming flow either: a start like "start", in document order.
    expect(diagramOrder(p).map((n) => n.id)).toEqual(['loose', 'start', 'task', 'gw', 'end']);
  });

  it('puts a boundary event right after the activity it is attached to', () => {
    const p = process([node('timer', { kind: 'intermediateEvent', attachedToId: 'task' }), node('start'), node('task')], [['start', 'task']]);
    expect(diagramOrder(p).map((n) => n.id)).toEqual(['start', 'task', 'timer']);
  });
});

// ---- Calls ------------------------------------------------------------------

function callNode(id: string, name: string, calls?: string, parentId?: string): FlowNode {
  return {
    id,
    name,
    kind: calls ? 'callActivity' : 'task',
    originalType: 'task',
    inputs: [],
    outputs: [],
    ...(calls ? { calledElement: { id: calls } } : {}),
    ...(parentId ? { parentId } : {}),
  };
}

function callProcess(id: string, name: string, nodes: FlowNode[], originalId?: string): Process {
  return { id, ...(originalId ? { originalId } : {}), name, documentation: '', lanes: [], nodes, flows: [] };
}

/**
 * A package held in memory: P calls Q (a linked process), the service A
 * (from inside a sub-process), a toolkit's service (packed: "1.tk"; by
 * prefix: "pfx/1.other") and something that is nowhere ("1.zzz"); Q calls P
 * back; A calls B, B calls A; C calls itself; D is called by nothing; E and
 * F only call each other.
 */
function callPackage(extra: Record<string, { entry: ServiceEntry; diagram?: Process }> = {}): ProcessPackage {
  const p = callProcess('p', 'P', [
    callNode('sub', 'Sub'),
    callNode('callQ', 'Call Q', '25.q'),
    callNode('callA', 'Approve order', '1.a', 'sub'),
    callNode('callTk', 'Use toolkit', '1.tk'),
    callNode('callPfx', 'Use prefixed', 'pfx/1.other'),
    callNode('callMissing', 'Call Missing', '1.zzz'),
    callNode('callSys', 'Use System Data', '1.sys'),
  ], '25.p');
  p.nodes[0].kind = 'subProcess';
  const q = callProcess('q', 'Q', [callNode('callP', 'Call P', '25.p')], '25.q');
  const services: Record<string, { entry: ServiceEntry; diagram?: Process }> = {
    '1.a': { entry: { id: '1.a', name: 'A', kind: 'Service flow' }, diagram: callProcess('1.a', 'A', [callNode('a1', 'Call B', '1.b')]) },
    '1.b': { entry: { id: '1.b', name: 'B', kind: 'Service flow' }, diagram: callProcess('1.b', 'B', [callNode('b1', 'Call A', '1.a')]) },
    '1.c': { entry: { id: '1.c', name: 'C', kind: 'Service flow' }, diagram: callProcess('1.c', 'C', [callNode('c1', 'Again', '1.c')]) },
    '1.d': { entry: { id: '1.d', name: 'D', kind: 'External service' } },
    '1.e': { entry: { id: '1.e', name: 'E', kind: 'Service flow' }, diagram: callProcess('1.e', 'E', [callNode('e1', 'Call F', '1.f')]) },
    '1.f': { entry: { id: '1.f', name: 'F', kind: 'Service flow' }, diagram: callProcess('1.f', 'F', [callNode('f1', 'Call E', '1.e')]) },
    ...extra,
  };
  const source: CalleeDiagramSource = {
    name: (id) => services[id]?.entry.name,
    openability: (id) => (services[id]?.diagram ? { openable: true } : { openable: false, reason: 'External service' }),
    read: async (id) => (services[id]?.diagram ? { process: services[id].diagram!, warnings: [] } : undefined),
    list: () => Object.values(services).map((s) => s.entry),
    key: (ref) => ref.slice(ref.lastIndexOf('/') + 1),
    locate: async (ref) =>
      ref === '1.tk'
        ? { key: 'toolkits/tk.zip#1.tk', id: '1.tk', name: 'Toolkit Service', objectKind: 'service', inArchive: false, toolkit: { entry: 'toolkits/tk.zip', name: 'Kit', shortName: 'KIT' } }
        : ref === '1.sys'
          ? { key: 'toolkits/sys.zip#1.sys', id: '1.sys', name: 'System Service', objectKind: 'service', inArchive: false, toolkit: { entry: 'toolkits/sys.zip', name: 'System Data', shortName: 'TWSYS' } }
          : undefined,
  };
  return { source: { path: '/work/x.twx', format: 'twx', bpmnFile: '', xsdFiles: [] }, processes: [p, q], dataTypes: [], warnings: [], calleeDiagrams: source };
}

async function callsOf(pkg: ProcessPackage, mode: 'calls' | 'calledBy') {
  return new CallsTree({ graph: await buildCallGraph(pkg, undefined, { toolkits: true }), mode });
}

describe('Calls tree', () => {
  it('starts from the processes nothing calls; services nothing calls are in "Not called"', async () => {
    const pkg = await synthetic();
    const tree = await callsOf(pkg, 'calls');
    const roots = tree.roots();
    expect(roots.map((r) => [r.label, r.icon, r.description])).toEqual([
      ['Synthetic Order', 'process', undefined],
      ['Track Shipment', 'process', undefined],
      ['Not called', 'notCalled', '1'],
    ]);
    expect(await labels(tree, roots[2])).toEqual(['Carrier API']);
    expect(roots[0].target).toEqual({ kind: 'level', processId: processIdOf(pkg, BPD_ID), levelId: BPD_ID, below: [] });
    // A service without a diagram does not open.
    expect((await child(tree, roots[2], 'Carrier API')).target).toBeUndefined();
    expect(CARRIER_SERVICE_ID).toMatch(/^1\./);
  });

  it('lists under each node what it calls, the calling activity in the description; a click selects that activity', async () => {
    const pkg = await synthetic();
    const tree = await callsOf(pkg, 'calls');
    const track = tree.roots()[1];
    expect((await tree.children(track)).map((c) => [c.label, c.description])).toEqual([
      ['Edit Shipment', 'via Approve Shipment'],
      ['Route Shipment', 'via Rate Parcels'],
      ['Apply Discount', 'via Notify'],
    ]);
    const route = await child(tree, track, 'Route Shipment');
    expect(route.target).toEqual({ kind: 'level', processId: processIdOf(pkg, TRACK_BPD_ID), levelId: TRACK_BPD_ID, below: [], nodeId: 'track_rate' });
    const price = await child(tree, route, 'Price Order');
    expect(price).toMatchObject({ description: 'via Call Price', target: { kind: 'level', serviceId: ROUTE_SERVICE_ID, levelId: ROUTE_SERVICE_ID, below: [], nodeId: 'route_call' } });
    expect(await labels(tree, price)).toEqual(['Apply Discount']);
  });

  it('"Called by" starts from every process and service and lists what calls each (the Callers list)', async () => {
    const tree = await callsOf(await synthetic(), 'calledBy');
    const roots = tree.roots();
    expect(roots.map((r) => [r.label, r.expandable])).toEqual([
      ['Synthetic Order', false],
      ['Track Shipment', false],
      ['Apply Discount', true],
      ['Carrier API', false],
      ['Edit Shipment', true],
      ['Price Order', true],
      ['Route Shipment', true],
    ]);
    const discount = roots.find((r) => r.label === 'Apply Discount')!;
    expect(discount.target).toEqual({ kind: 'level', serviceId: DISCOUNT_SERVICE_ID, levelId: DISCOUNT_SERVICE_ID, below: [] });
    expect((await tree.children(discount)).map((c) => [c.label, c.description])).toEqual([
      ['Track Shipment', 'via Notify'],
      ['Price Order', 'via Call Discount'],
    ]);
    const price = await child(tree, discount, 'Price Order');
    expect(price.target).toEqual({ kind: 'level', serviceId: PRICE_SERVICE_ID, levelId: PRICE_SERVICE_ID, below: [], nodeId: 'svc_call' });
    expect(await labels(tree, price)).toEqual(['Synthetic Order', 'Route Shipment']);
  });

  it('stops a cycle at a "(cycle)" leaf; a group that only calls itself still shows up', async () => {
    const tree = await callsOf(callPackage(), 'calls');
    const roots = tree.roots();
    // Nothing calls D; P and Q call each other, E and F too, and nothing outside reaches them.
    expect(roots.map((r) => r.label)).toEqual(['P', 'Not called']);
    expect(await labels(tree, roots[1])).toEqual(['C', 'D', 'E']);
    const p = roots[0];
    const q = await child(tree, p, 'Q');
    expect((await tree.children(q)).map((c) => [c.label, c.description, c.icon, c.expandable])).toEqual([['P', '(cycle) via Call P', 'cycle', false]]);
    const a = await child(tree, p, 'A');
    expect(a.description).toBe('via Approve order');
    // The activity sits in a sub-process: its level opens first.
    expect(a.target).toEqual({ kind: 'level', processId: 'p', levelId: '25.p', below: ['sub:sub'], nodeId: 'callA' });
    const b = await child(tree, a, 'B');
    expect((await tree.children(b)).map((c) => [c.label, c.description])).toEqual([['A', '(cycle) via Call A']]);
    const c = await child(tree, roots[1], 'C');
    expect((await tree.children(c)).map((x) => [x.label, x.icon])).toEqual([['C', 'cycle']]);
  });

  it('shows a call of a toolkit and a call that resolves to nothing as leaves that do not open', async () => {
    const tree = await callsOf(callPackage(), 'calls');
    const p = tree.roots()[0];
    expect((await tree.children(p)).map((c) => [c.label, c.description, c.icon, c.expandable])).toEqual([
      ['Q', 'via Call Q', 'process', true],
      ['A', 'via Approve order', 'service', true],
      ['Toolkit Service', '(declared only, toolkit KIT) via Use toolkit', 'toolkit', false],
      ['1.other', '(toolkit) via Use prefixed', 'toolkit', false],
      ['1.zzz', '(not found) via Call Missing', 'notFound', false],
      ['System Service', '(built into BAW, toolkit TWSYS) via Use System Data', 'toolkit', false],
    ]);
    expect((await child(tree, p, 'System Service')).tooltip).toBe(
      'System Service: in toolkit System Data (TWSYS), which is built into every BAW server; exports do not include its content',
    );
    expect((await child(tree, p, 'Toolkit Service')).tooltip).toBe('Toolkit Service: declared in toolkit Kit (KIT) but not packed in this export');
    // A click selects the calling activity.
    expect((await child(tree, p, '1.zzz')).target).toEqual({ kind: 'level', processId: 'p', levelId: '25.p', below: [], nodeId: 'callMissing' });
  });

  it(`ends a chain deeper than ${MAX_PATH_DEPTH} levels with a "…" leaf`, async () => {
    // s0 calls s1, … s29: the process calls s0.
    const chain: Record<string, { entry: ServiceEntry; diagram?: Process }> = {};
    for (let i = 0; i < 30; i++) {
      chain[`1.s${i}`] = { entry: { id: `1.s${i}`, name: `S${i}`, kind: 'Service flow' }, diagram: callProcess(`1.s${i}`, `S${i}`, i < 29 ? [callNode(`n${i}`, `Next ${i}`, `1.s${i + 1}`)] : []) };
    }
    const pkg = callPackage(chain);
    pkg.processes[0].nodes.push(callNode('callS0', 'Start chain', '1.s0'));
    const tree = await callsOf(pkg, 'calls');
    let item = await child(tree, tree.roots()[0], 'S0');
    let depth = 2;
    while (item.label !== '…') {
      const kids = await tree.children(item);
      expect(kids).toHaveLength(1);
      item = kids[0];
      depth++;
    }
    // The root and MAX_PATH_DEPTH - 1 calls below it; the "…" leaf after that.
    expect(depth).toBe(MAX_PATH_DEPTH + 1);
    expect(item).toMatchObject({ icon: 'more', expandable: false });
  });

  it('gives every item a unique id that stays the same for the same file', async () => {
    const ids = async () => {
      const tree = await callsOf(await synthetic(), 'calls');
      return (await walk(tree, tree.roots())).map((i) => i.id);
    };
    const first = await ids();
    expect(new Set(first).size).toBe(first.length);
    expect(await ids()).toEqual(first);
  });

  it('has no calls in Bob output: its process is the only root, in both modes', async () => {
    const pkg = await readProcessPackage(await readBpmnPackage(BOB_ZIP));
    for (const mode of ['calls', 'calledBy'] as const) {
      const roots = (await callsOf(pkg, mode)).roots();
      expect(roots.map((r) => [r.label, r.expandable])).toEqual([[pkg.processes[0].name, false]]);
    }
  });
});

// Real exports: counts only (no names leave the files).
describe.skipIf(!hasLocalTwx('orderDeliveryFull', 'services'))('trees of the local exports', () => {
  it.each(['orderDeliveryFull', 'services'] as const)('%s: every object is in Contents, every process in Calls, toolkit calls are leaves', async (name) => {
    const pkg = await readTwxPackage(localTwx(name));
    const { tree, root } = await contentsOf(pkg);
    const groups = await tree.children(root);
    const services = pkg.calleeDiagrams?.list().length ?? 0;
    const toolkits = pkg.calleeDiagrams?.toolkits?.().length ?? 0;
    expect(groups.map((g) => Number(g.description))).toEqual([pkg.processes.length, services, pkg.dataTypes.length, toolkits].filter((n) => n > 0));
    expect(groups.at(-1)?.label).toBe('Toolkits');
    const all = await walk(tree, [root]);
    expect(new Set(all.map((i) => i.id)).size).toBe(all.length);

    const graph = await buildCallGraph(pkg, undefined, { toolkits: true });
    const calls = new CallsTree({ graph, mode: 'calls' });
    const roots = calls.roots();
    const processRoots = roots.filter((r) => r.icon === 'process');
    expect(processRoots.length).toBeGreaterThan(0);
    const items = await walk(calls, roots);
    // Every process is reached from a root.
    const reached = new Set(items.filter((i) => i.icon === 'process').map((i) => i.label));
    for (const p of pkg.processes) expect(reached.has(p.name || p.id)).toBe(true);
    // A "(cycle)" leaf only where the graph has a cycle.
    expect(items.some((i) => i.icon === 'cycle')).toBe(graph.cycles().length > 0);
    // The toolkits are packed: what the export does not hold is a toolkit's.
    expect(items.filter((i) => i.icon === 'notFound')).toHaveLength(0);
  });
});
