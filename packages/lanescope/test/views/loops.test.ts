// Loops in the views: the Details panel (expressions only while showScripts
// is on), the keyword search (expressions indexed like scripts), the
// comparison (a loop added, removed or of another type is a change; its
// expressions are never shown) and the BPMN export (the marker, never an
// expression). Built on the synthetic export's "Track Shipment" BPD.

import * as path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { diffProcess } from '../../src/diff/diff';
import type { FlowNode, Process, ProcessPackage } from '../../src/model/model';
import { search, type SearchIndex, type SearchResult } from '../../src/search/search';
import { buildSearchIndex } from '../../src/search/searchIndex';
import { DEFAULT_VIEW_OPTIONS, type HostMessage, type NodeDetails, type RenderMessage } from '../../src/views/protocol';
import { buildRenderMessage } from '../../src/views/viewModel';
import { ViewerSession } from '../../src/views/viewerSession';
import { pillCategory } from '../../webview/panelText';
import { syntheticTwxPackage, TRACK_BPD_ID } from '../syntheticPackage';

const COUNT_CONDITION = 'tw.local.count < 3';
const RATE_CONDITION = 'tw.local.status == "rated"';
const RATE_INSTANCES = 'tw.local.parcels.listLength';

let pkg: ProcessPackage;
let track: Process;

beforeAll(async () => {
  pkg = await syntheticTwxPackage({ extended: true });
  track = pkg.processes.find((p) => (p.originalId ?? p.id) === TRACK_BPD_ID)!;
});

function details(msg: RenderMessage, name: string): NodeDetails {
  const d = Object.values(msg.elements).find((e) => e.kind === 'node' && e.name === name);
  if (!d || d.kind !== 'node') throw new Error(`node "${name}" not in the message`);
  return d;
}

const render = (showScripts: boolean) => buildRenderMessage(pkg, DEFAULT_VIEW_OPTIONS, false, 0, track.id, { showScripts });

describe('render message: loop details', () => {
  it('describes each loop, with its expressions while showScripts is on', async () => {
    const msg = await render(true);
    expect(details(msg, 'Count Parcels').loop).toEqual({
      type: 'Standard loop',
      settings: [],
      expressions: [
        { label: 'Maximum', text: '5' },
        { label: 'Loop condition', text: COUNT_CONDITION },
      ],
      hiddenExpressions: 0,
    });
    expect(details(msg, 'Rate Parcels').loop).toEqual({
      type: 'Multi-instance, parallel',
      settings: [
        ['Flow condition', 'Complex'],
        ['Cancel remaining', 'yes'],
      ],
      expressions: [
        { label: 'Instances', text: RATE_INSTANCES },
        { label: 'Completion condition', text: RATE_CONDITION },
      ],
      hiddenExpressions: 0,
    });
    expect(details(msg, 'Notify').loop).toEqual({
      type: 'Multi-instance, sequential',
      settings: [
        ['Flow condition', 'All'],
        ['Cancel remaining', 'no'],
      ],
      expressions: [{ label: 'Instances', text: '4' }],
      hiddenExpressions: 0,
    });
    expect(details(msg, 'Approve Shipment').loop).toBeUndefined();
    // The diagram has the markers.
    expect(msg.xml.match(/<bpmn:standardLoopCharacteristics \/>/g)).toHaveLength(1);
    expect(msg.xml.match(/<bpmn:multiInstanceLoopCharacteristics isSequential="(true|false)" \/>/g)).toHaveLength(2);
  });

  it('hides the expressions with showScripts off: no text reaches the webview', async () => {
    const msg = await render(false);
    expect(details(msg, 'Rate Parcels').loop).toEqual({
      type: 'Multi-instance, parallel',
      settings: [
        ['Flow condition', 'Complex'],
        ['Cancel remaining', 'yes'],
      ],
      expressions: [],
      hiddenExpressions: 2,
    });
    expect(details(msg, 'Count Parcels').loop?.hiddenExpressions).toBe(2);
    const json = JSON.stringify(msg);
    for (const text of [COUNT_CONDITION, RATE_CONDITION, RATE_INSTANCES]) expect(json).not.toContain(text);
  });

  it('shows a loop of an unknown form by its type only, without a marker or a warning', async () => {
    const copy: ProcessPackage = { ...pkg, processes: pkg.processes.map((p) => (p === track ? withLoop(track, 'Approve Shipment', { kind: 'unknown', type: 'ext:tOtherLoopSettings' }) : p)) };
    const before = await buildRenderMessage(pkg, DEFAULT_VIEW_OPTIONS, false, 0, track.id);
    const msg = await buildRenderMessage(copy, DEFAULT_VIEW_OPTIONS, false, 0, track.id);
    expect(details(msg, 'Approve Shipment').loop).toEqual({ type: 'unknown (type ext:tOtherLoopSettings)', settings: [], expressions: [], hiddenExpressions: 0 });
    expect(msg.warnings).toEqual(before.warnings);
    expect(msg.xml).toBe(before.xml);
  });
});

function withLoop(p: Process, name: string, loop: FlowNode['loop']): Process {
  return {
    ...p,
    nodes: p.nodes.map((n) => {
      if (n.name !== name) return n;
      const copy = { ...n };
      if (loop) copy.loop = loop;
      else delete copy.loop;
      return copy;
    }),
  };
}

describe('search: loops', () => {
  let on: SearchIndex;
  let off: SearchIndex;
  beforeAll(async () => {
    on = await buildSearchIndex(pkg, { showScripts: true });
    off = await buildSearchIndex(pkg, { showScripts: false });
  });
  const hits = (r: SearchResult) => r.objects.flatMap((o) => o.groups).flatMap((g) => g.hits.map((h) => `${g.group.name}: ${h.label}`));

  it('finds a loop by its type', () => {
    expect(hits(search(on, 'multi-instance'))).toEqual(['Rate Parcels: Loop', 'Notify: Loop']);
    expect(hits(search(off, 'standard loop'))).toEqual(['Count Parcels: Loop']);
  });

  it('searches loop expressions and conditions like scripts: only while showScripts is on', () => {
    expect(hits(search(on, 'listLength'))).toEqual(['Rate Parcels: Loop instances']);
    expect(hits(search(on, '"rated"'))).toEqual(['Rate Parcels: Completion condition']);
    expect(hits(search(on, 'count < 3'))).toEqual(['Count Parcels: Loop condition']);
    expect(hits(search(off, 'listLength'))).toEqual([]);
    expect(hits(search(off, 'count < 3'))).toEqual([]);
    expect(on.scriptsOmitted).toBe(0);
    const json = JSON.stringify(off);
    for (const text of [COUNT_CONDITION, RATE_CONDITION, RATE_INSTANCES]) expect(json).not.toContain(text);
  });

  it('counts the hidden loop expressions with the scripts left out', async () => {
    const loopless: ProcessPackage = {
      ...pkg,
      processes: pkg.processes.map((p) => (p === track ? ['Count Parcels', 'Rate Parcels', 'Notify'].reduce((q, name) => withLoop(q, name, undefined), track) : p)),
    };
    const without = await buildSearchIndex(loopless, { showScripts: false });
    // Maximum and condition, instances twice, one completion condition.
    expect(off.scriptsOmitted - without.scriptsOmitted).toBe(5);
  });

  it('labels loop expressions as code and the loop type as a setting', () => {
    for (const label of ['Loop maximum', 'Loop condition', 'Loop instances', 'Completion condition']) expect(pillCategory(label)).toBe('script');
    expect(pillCategory('Loop')).toBe('setting');
  });
});

describe('compare: loops', () => {
  const changes = (base: Process, current: Process, name: string) =>
    diffProcess(base, current, [], []).changed.find((e) => e.label.includes(`"${name}"`))?.changes ?? [];

  it('reports a loop added, removed or of another type', () => {
    expect(changes(withLoop(track, 'Approve Shipment', undefined), withLoop(track, 'Approve Shipment', { kind: 'standard' }), 'Approve Shipment')).toEqual([
      'Loop: (none) → "Standard loop"',
    ]);
    expect(changes(track, withLoop(track, 'Count Parcels', undefined), 'Count Parcels')).toEqual(['Loop: "Standard loop" → (none)']);
    expect(changes(track, withLoop(track, 'Notify', { kind: 'multiInstance', sequential: false, instances: '4', flowCondition: 'All', cancelRemaining: false }), 'Notify')).toEqual([
      'Loop: "Multi-instance, sequential" → "Multi-instance, parallel"',
    ]);
  });

  it('reports changed loop settings without their text', () => {
    const d = diffProcess(track, withLoop(track, 'Rate Parcels', { kind: 'multiInstance', sequential: false, instances: 'tw.local.secretCount', cancelRemaining: true }), [], []);
    const entry = d.changed.find((e) => e.label.includes('"Rate Parcels"'))!;
    expect(entry.changes).toEqual(['Loop settings changed']);
    expect(d.marks[entry.currentId!]).toBe('changed');
    expect(JSON.stringify(d)).not.toContain('secretCount');
  });

  it('finds no change between equal loops', () => {
    expect(diffProcess(track, withLoop(track, 'Count Parcels', { kind: 'standard', maximum: '5', condition: COUNT_CONDITION }), [], []).counts.changed).toBe(0);
  });
});

describe('export: loops', () => {
  it('writes the loop markers into the exported BPMN, never their expressions', async () => {
    const s = new ViewerSession({ fileName: path.basename(pkg.source.path), load: async () => pkg, post: (m: HostMessage) => void m });
    await s.handleMessage({ type: 'ready' });
    await s.handleMessage({ type: 'selectProcess', processId: track.id });
    const { xml } = await s.exportBpmn();
    expect(xml).toContain('name="Track Shipment"');
    expect(xml.match(/<bpmn:standardLoopCharacteristics \/>/g)).toHaveLength(1);
    expect(xml).toContain('<bpmn:multiInstanceLoopCharacteristics isSequential="false" />');
    expect(xml).toContain('<bpmn:multiInstanceLoopCharacteristics isSequential="true" />');
    for (const text of ['tw.local.count', 'listLength', 'rated']) expect(xml).not.toContain(text);
    expect(xml).not.toMatch(/loopCondition|loopCardinality|completionCondition|loopMaximum/);
  });
});
