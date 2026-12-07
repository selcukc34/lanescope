// Which engine compares two versions (src/diff/compare), and Lanescope's view
// of twx-diff's result (src/diff/twxDiffView): the diagram ids marked, the
// entries and their lines, the sub-processes around inner changes, the other
// objects of the app, and that code reaches the entries only with
// showScripts. On twx-diff's synthetic pair (twx-diff/testing) and on the
// pairs of ../twxPairs.

import { beforeAll, describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from 'twx-kit/testing';
import type { Process, ProcessPackage } from 'lanescope-core/model';
import { readBpmnPackage } from '../../src/input/bpmnInput';
import { readProcessPackage } from '../../src/bpmn/bpmnReader';
import { compareEngine, comparedLevel, comparedProcess, compareVersions, versionsDiffer, type ProcessComparison, type VersionComparison } from '../../src/diff/compare';
import type { DiffEntry } from '../../src/diff/diff';
import { V1_ZIP, V2_ZIP } from '../bobV2';
import { CHECK_STOCK_ID, otherAppHead, packageOf, subProcessPair, syntheticPair } from '../twxPairs';
import { BPD_ID, NOTIFY_SERVICE_ID, PARCEL_BO_ID, PRICE_SERVICE_ID, SCORE_SERVICE_ID, SHIPPING_EPV_ID, TRACK_BPD_ID } from 'twx-diff/testing';

let bob1: ProcessPackage;
let bob2: ProcessPackage;
let base: ProcessPackage;
let head: ProcessPackage;
let versions: VersionComparison;

const NAMES = { base: 'Synthetic App - 1.0.twx', current: 'Synthetic App - 1.1.twx' };

beforeAll(async () => {
  bob1 = await readProcessPackage(await readBpmnPackage(V1_ZIP));
  bob2 = await readProcessPackage(await readBpmnPackage(V2_ZIP));
  const pair = await syntheticPair();
  base = await packageOf(pair.base, NAMES.base);
  head = await packageOf(pair.head, NAMES.current);
  versions = await compareVersions(base, head, NAMES);
});

const processNamed = (pkg: ProcessPackage, name: string): Process => pkg.processes.find((p) => p.name === name)!;
/** "label: change; change" per entry. */
const lines = (entries: DiffEntry[]) => entries.map((e) => (e.changes.length > 0 ? `${e.label}: ${e.changes.join('; ')}` : e.label));

describe('compareEngine: one place chooses the engine', () => {
  it('twx-diff for two TWX exports, Lanescope\'s comparison for anything with Bob output', () => {
    expect(compareEngine(base, head)).toBe('twx-diff');
    expect(compareEngine(head, head)).toBe('twx-diff');
    expect(compareEngine(bob1, bob2)).toBe('lanescope');
    expect(compareEngine(bob1, head)).toBe('lanescope');
    expect(compareEngine(head, bob1)).toBe('lanescope');
  });

  it('compares with the engine it chose', async () => {
    expect(versions.engine).toBe('twx-diff');
    expect(await compareVersions(bob1, bob2, { base: 'v1.zip', current: 'v2.zip' })).toEqual({ engine: 'lanescope' });
    expect(await compareVersions(bob1, head, { base: 'v1.zip', current: 'head.twx' })).toEqual({ engine: 'lanescope' });
  });

  it('two TWX exports of different apps: Lanescope\'s comparison, with the reason', async () => {
    const other = await compareVersions(await packageOf(await syntheticTwxBytes(), 'a.twx'), await packageOf(await otherAppHead(), 'b.twx'), { base: 'a.twx', current: 'b.twx' });
    expect(other.engine).toBe('lanescope');
    expect(other.engine === 'lanescope' && other.fallback).toMatch(/^twx-diff cannot compare the two exports \(The two exports hold different apps: .*\); only the diagrams are compared\.$/);
  });

  it('Bob output: the same comparison as before, through comparedProcess', async () => {
    const v = await compareVersions(bob1, bob2, { base: 'v1.zip', current: 'v2.zip' });
    const d = comparedProcess(v, bob1, bob2, bob2.processes[0], { showScripts: true })!;
    expect(d.engine).toBe('lanescope');
    expect(d.counts).toEqual({ added: 2, removed: 2, changed: 6 });
    expect(d.other).toBeUndefined();
    expect(versionsDiffer(v, bob1, bob2, bob2.processes[0])).toBe(true);
    expect(versionsDiffer(v, bob1, bob1, bob1.processes[0])).toBe(false);
  });
});

describe('twx-diff → the Changes tab and the diagram (synthetic pair)', () => {
  let d: ProcessComparison;
  beforeAll(() => {
    d = comparedProcess(versions, base, head, processNamed(head, 'Synthetic Order'), { showScripts: false })!;
  });

  it('marks the diagram ids of the added and changed elements; every element is mapped', () => {
    expect(d.engine).toBe('twx-diff');
    expect(d.marks).toEqual({
      node_review: 'changed',
      node_score: 'added',
      node_approval: 'changed',
      node_done: 'changed',
      'flow_score-in': 'added',
      'flow_score-out': 'added',
    });
    expect(d.unmapped).toEqual([]);
    const drawn = new Set(processNamed(head, 'Synthetic Order').nodes.map((n) => n.id).concat(processNamed(head, 'Synthetic Order').flows.map((f) => f.id)));
    for (const id of Object.keys(d.marks)) expect(drawn.has(id), id).toBe(true);
  });

  it('lists the entries with twx-diff\'s labels and change lines', () => {
    expect(lines(d.added)).toEqual(['Service task "Score" (input mappings: amount)', 'Flow "Review Order → Score"', 'Flow "Score → Approved?"']);
    expect(lines(d.removed)).toEqual(['End event "Rejected"', 'Flow "no"']);
    expect(lines(d.changed)).toEqual([
      'Service task "Review Order": Called: "Price Order" → "Route Shipment"',
      'Exclusive gateway "Approved?": Default flow: "no" → (none)',
      'End event "Completed": Renamed from "Done"',
    ]);
    expect(d.counts).toEqual({ added: 3, removed: 2, changed: 3 });
    // "Approved?" got another id: paired by name, so changed (not removed and added), with both diagram ids.
    expect(d.changed[1]).toMatchObject({ currentId: 'node_approval', baseId: 'node_gateway' });
    expect(d.removed.map((e) => e.baseId)).toEqual(['node_rejected', 'flow_rejected']);
    expect(d.layout).toBe('Layout only (moved or resized): Start');
  });

  it('lists the app\'s other changes, with what twx-diff only counts', () => {
    expect(d.other!.rows.map((r) => `${r.status} ${r.kind}: ${r.label}`)).toEqual([
      'changed Client-side human service: Unnamed client-side human service 00000000',
      'removed Service flow: Notify Customer',
      'changed Service flow: Price Order',
      'changed Service flow: Route Shipment',
      'added Service flow: Score Order',
      'changed Business object: Parcel',
      'changed EPV: Shipping Settings',
      'changed Environment variables: Environment Variables',
      'changed Toolkit: Synthetic Kit (SYNKIT): 1.0 → 1.1',
    ]);
    const row = (label: string) => d.other!.rows.find((r) => r.label === label)!;
    expect(row('Price Order').lines.map((l) => l.text)).toEqual(['Script task "Compute Total": Script: changed (+2 −1 lines)']);
    expect(row('Price Order').callers.map((l) => l.text)).toEqual(['Route Shipment › Call Price']);
    expect(row('Parcel').lines).toEqual([{ text: 'Field added: insured (Boolean)' }]);
    expect(row('Shipping Settings').lines.map((l) => l.text)).toEqual(['EPV variable changed: maxParcels: Default: "10" → "12"']);
    expect(d.other!.regenerated).toBe(1);
    expect(d.other!.layoutOnly).toBe(1);
  });

  it('says where each row and line leads: a diagram in the head and the element in it, else the report', () => {
    const row = (label: string) => d.other!.rows.find((r) => r.label === label)!;
    // A changed service: its diagram, its first changed node selected; the line of that node too.
    expect(row('Price Order').link).toEqual({ open: 'diagram', objectId: PRICE_SERVICE_ID, nodeId: 'svc:script' });
    expect(row('Price Order').lines[0].link).toEqual({ open: 'diagram', objectId: PRICE_SERVICE_ID, nodeId: 'svc:script' });
    // Each caller on its own: the calling element in its diagram; a UCA (no diagram) in the report.
    expect(row('Route Shipment').callers.map((c) => [c.text, c.link])).toEqual([
      ['Nightly Check', { open: 'report', objectId: '4.00000000-0000-4000-8000-00000000000e' }],
      ['On Carrier Update', { open: 'report', objectId: '4.00000000-0000-4000-8000-00000000000d' }],
      ['Synthetic Order › Review Order', { open: 'diagram', objectId: BPD_ID, nodeId: 'node:review' }],
      ['Track Shipment › Rate Parcels', { open: 'diagram', objectId: TRACK_BPD_ID, nodeId: 'track:rate' }],
    ]);
    // An added service: its diagram, nothing selected; its script line at the script task.
    expect(row('Score Order').link).toEqual({ open: 'diagram', objectId: SCORE_SERVICE_ID });
    expect(row('Score Order').lines.find((l) => l.link)).toEqual({ text: 'Script added (+4 −0 lines): Score Order › Compute Score › script', link: { open: 'diagram', objectId: SCORE_SERVICE_ID, nodeId: 'score:compute' } });
    // Removed, or without a diagram: the report (a business object in the Data tab too); a toolkit: the report's top.
    expect(row('Notify Customer').link).toEqual({ open: 'report', objectId: NOTIFY_SERVICE_ID });
    expect(row('Notify Customer').lines.every((l) => l.link === undefined)).toBe(true);
    expect(row('Parcel').link).toEqual({ open: 'report', objectId: PARCEL_BO_ID, dataType: 'Parcel' });
    expect(row('Shipping Settings').link).toEqual({ open: 'report', objectId: SHIPPING_EPV_ID });
    expect(row('Synthetic Kit (SYNKIT): 1.0 → 1.1').link).toEqual({ open: 'report' });
  });

  it('compares a service drawn on its own: a changed one with its marks, an added one all marked added', async () => {
    const price = (await head.calleeDiagrams!.read(PRICE_SERVICE_ID))!.process;
    const changed = (await comparedLevel(versions, base, price, { showScripts: false }))!;
    const script = price.nodes.find((n) => n.originalId === 'svc:script')!.id;
    expect(changed.marks).toEqual({ [script]: 'changed' });
    expect(changed.changed.map((e) => `${e.label}: ${e.changes.join('; ')}`)).toEqual(['Script task "Compute Total": Script: changed (+2 −1 lines)']);
    expect(changed.other!.rows.map((r) => r.label)).toContain('Synthetic Order');
    expect(changed.other!.rows.map((r) => r.label)).not.toContain('Price Order');
    const score = (await head.calleeDiagrams!.read(SCORE_SERVICE_ID))!.process;
    const added = (await comparedLevel(versions, base, score, { showScripts: false }))!;
    expect(added.added.map((e) => e.label)).toEqual(['Service flow "Score Order"']);
    expect(Object.values(added.marks)).toEqual([...score.nodes, ...score.flows].map(() => 'added'));
  });

  it('gives the mapped expressions of an entry, as the Details tab shows mappings', () => {
    expect(d.added[0].code).toEqual([{ title: 'Input mapping added: amount', hunks: [{ header: '', lines: [{ op: 'added', text: 'tw.local.total' }] }] }]);
    expect([...d.added.slice(1), ...d.changed, ...d.removed].some((e) => e.code !== undefined)).toBe(false);
    // The other objects carry twx-diff's lines only: never the code its result holds (Price Order's script).
    expect(JSON.stringify(d.other)).not.toContain('var rate');
  });

  it('shows another process of the app, unchanged itself, with the changed one among the other objects', () => {
    const other = comparedProcess(versions, base, head, processNamed(head, 'Handle Returns'), { showScripts: false })!;
    expect(other.counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(other.other!.rows[0]).toMatchObject({ status: 'changed', kind: 'Process', label: 'Synthetic Order' });
    expect(other.other!.rows[0].lines).toContainEqual({ text: 'Removed End event "Rejected"', link: { open: 'report', objectId: BPD_ID, nodeId: 'node:rejected' } });
  });

  it('a process the base does not hold: no comparison of it', async () => {
    const added: Process = { ...processNamed(head, 'Synthetic Order'), id: 'x', originalId: '25.00000000-0000-4000-8000-0000000000ff' };
    expect(comparedProcess(versions, base, head, added, { showScripts: false })).toBeUndefined();
  });

  it('the same export with other ids (an import): twx-diff pairs everything by name, nothing differs', async () => {
    const a = await packageOf(await syntheticTwxBytes(), 'a.twx');
    const b = await packageOf(await syntheticTwxBytes({ otherIds: true }), 'b.twx');
    expect(b.processes[0].originalId).not.toBe(a.processes[0].originalId);
    const v = await compareVersions(a, b, { base: 'a.twx', current: 'b.twx' });
    expect(v.engine === 'twx-diff' && v.app.matching.elements.byName).toBeGreaterThan(0);
    for (const p of b.processes) {
      expect(versionsDiffer(v, a, b, p), p.name).toBe(false);
      expect(comparedProcess(v, a, b, p, { showScripts: false })!.counts, p.name).toEqual({ added: 0, removed: 0, changed: 0 });
    }
  });

  it('a version and itself: nothing differs', async () => {
    const same = await compareVersions(head, head, { base: NAMES.current, current: NAMES.current });
    expect(versionsDiffer(same, head, head, head.processes[0])).toBe(false);
    expect(versionsDiffer(versions, base, head, head.processes[0])).toBe(true);
    const d = comparedProcess(same, head, head, processNamed(head, 'Synthetic Order'), { showScripts: true })!;
    expect(d.counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(d.other!.rows).toEqual([]);
  });
});

describe('twx-diff → the Changes tab: changes inside sub-processes', () => {
  let d: ProcessComparison;
  let process: Process;
  beforeAll(async () => {
    const pair = await subProcessPair();
    const b = await packageOf(pair.base, 'base.twx');
    const h = await packageOf(pair.head, 'head.twx');
    process = processNamed(h, 'Synthetic Order');
    d = comparedProcess(await compareVersions(b, h, { base: 'base.twx', current: 'head.twx' }), b, h, process, { showScripts: true })!;
  });

  const checkStock = () => process.nodes.find((n) => n.originalId === CHECK_STOCK_ID)!.id;

  it('marks the inner elements and the sub-processes around them; every element is mapped', () => {
    expect(d.marks).toEqual({ node_count: 'changed', node_reserve: 'changed', [checkStock()]: 'changed' });
    expect(d.enclosing).toEqual({ node_count: [checkStock()], node_reserve: [checkStock()] });
    expect(d.unmapped).toEqual([]);
  });

  it('counts the inner changes of each sub-process, removed ones included', () => {
    expect(lines(d.changed)).toEqual([
      'Sub-process "Check Stock": Inner changes: 4',
      'Script task "Count Items" in Check Stock: Script: changed (+1 −1 lines)',
      'Sub-process "Reserve Stock" in Check Stock: Renamed from "Reserve Items"; Inner changes: 2',
    ]);
    expect(lines(d.removed)).toEqual(['End event "Reserve End" in Check Stock › Reserve Items', 'Flow "Reserve Start → Reserve End" in Check Stock › Reserve Items']);
  });

  it('gives the changed script line by line in the entry with showScripts, its line counts only without', async () => {
    const pair = await subProcessPair();
    const b = await packageOf(pair.base, 'base.twx');
    const h = await packageOf(pair.head, 'head.twx');
    const hidden = comparedProcess(await compareVersions(b, h, { base: 'base.twx', current: 'head.twx' }), b, h, processNamed(h, 'Synthetic Order'), { showScripts: false })!;
    expect(hidden.changed[1].changes).toEqual(['Script: changed (+1 −1 lines)']);
    expect(JSON.stringify(hidden)).not.toContain('tw.local.count');
    expect(d.changed[1].code).toEqual([
      {
        title: 'Script changed (+1 −1 lines)',
        hunks: [{ header: '@@ -1,1 +1,1 @@', lines: [{ op: 'removed', text: 'tw.local.count = 1;' }, { op: 'added', text: 'tw.local.count = 2;' }] }],
      },
    ]);
  });
});
