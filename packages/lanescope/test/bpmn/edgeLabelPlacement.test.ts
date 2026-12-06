// Flow label placement (lanescope-core/diagram, edgeLabelPlacement): clear spots on the
// longest segment, the least-hit spot when none is clear, and determinism;
// the overlap count (lanescope-core/diagram, labelOverlaps); and the layout of a short flow
// between two activities, where the label used to cover the next activity's name.

import { describe, expect, it } from 'vitest';
import { labelCandidates, labelScore, placeFlowLabel, type LabelObstacles } from 'lanescope-core/diagram';
import { boundsOverlap, countLabelOverlaps } from 'lanescope-core/diagram';
import { layoutProcess, type Point } from '../../src/bpmn/diagram';
import { toDiagramXml } from '../../src/bpmn/diagram';
import type { Bounds, Flow, FlowNode, Process } from 'lanescope-core/model';
import { readTwxPackage } from '../../src/twx/twxFile';
import { hasLocalTwx, localTwx, type LocalTwx } from '../localFixtures';

const SIZE = { width: 100, height: 18 };
const none: LabelObstacles = { nodes: [], nodeLabels: [], labels: [], flows: [] };

describe('placeFlowLabel', () => {
  it('centres the label above the middle of the longest segment when nothing is in the way', () => {
    // A short vertical segment, then a long horizontal one.
    const points: Point[] = [{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 300, y: 50 }];
    expect(placeFlowLabel(points, SIZE, none)).toEqual({ x: 100, y: 30, ...SIZE });
    // A vertical longest segment: right of its middle.
    const down: Point[] = [{ x: 0, y: 0 }, { x: 0, y: 300 }];
    expect(placeFlowLabel(down, SIZE, none)).toEqual({ x: 2, y: 141, ...SIZE });
  });

  it('clears the nodes at both ends of a segment shorter than the label', () => {
    // Two 100x80 activities 40px apart; the flow runs between their middles.
    const a: Bounds = { x: 0, y: 0, width: 100, height: 80 };
    const b: Bounds = { x: 140, y: 0, width: 100, height: 80 };
    const points: Point[] = [{ x: 100, y: 40 }, { x: 140, y: 40 }];
    const box = placeFlowLabel(points, SIZE, { ...none, nodes: [a, b] })!;
    expect(boundsOverlap(box, a) || boundsOverlap(box, b)).toBe(false);
    expect(labelScore(box, { ...none, nodes: [a, b] })).toBe(0);
    // Above the activities, centred on the gap.
    expect(box.x + box.width / 2).toBe(120);
    expect(box.y + box.height).toBeLessThanOrEqual(0);
  });

  it('keeps clear of node labels and labels placed already', () => {
    const points: Point[] = [{ x: 0, y: 100 }, { x: 200, y: 100 }];
    const above: Bounds = { x: 0, y: 40, width: 200, height: 58 };
    const box = placeFlowLabel(points, SIZE, { ...none, nodeLabels: [above] })!;
    expect(box).toEqual({ x: 50, y: 102, ...SIZE });
    const box2 = placeFlowLabel(points, SIZE, { ...none, nodeLabels: [above], labels: [box] })!;
    expect(boundsOverlap(box2, above) || boundsOverlap(box2, box)).toBe(false);
  });

  it('takes the candidate that hits least when none is clear', () => {
    const points: Point[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    // A node under everything the candidates can reach, and a label on one side of the line.
    const node: Bounds = { x: -500, y: -500, width: 1100, height: 1000 };
    const label: Bounds = { x: -500, y: -500, width: 1100, height: 499 };
    const obstacles = { ...none, nodes: [node], labels: [label] };
    const box = placeFlowLabel(points, SIZE, obstacles)!;
    expect(labelScore(box, obstacles)).toBe(10_000);
    expect(Math.min(...labelCandidates(points, SIZE).map((c) => labelScore(c, obstacles)))).toBe(10_000);
    // Below the line, where only the node is.
    expect(box.y).toBeGreaterThan(0);
  });

  it('gives the same box for the same input, whatever the order of the obstacles', () => {
    const points: Point[] = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 120 }, { x: 200, y: 120 }];
    const nodes: Bounds[] = [
      { x: 80, y: 90, width: 100, height: 80 },
      { x: -20, y: -60, width: 60, height: 50 },
      { x: 200, y: 80, width: 100, height: 80 },
    ];
    const flows: Array<readonly [Point, Point]> = [[{ x: 130, y: 0 }, { x: 130, y: 300 }]];
    const one = placeFlowLabel(points, SIZE, { ...none, nodes, flows });
    const two = placeFlowLabel(points, SIZE, { ...none, nodes, flows });
    const reversed = placeFlowLabel(points, SIZE, { ...none, nodes: [...nodes].reverse(), flows });
    expect(one).toEqual(two);
    expect(one).toEqual(reversed);
    expect(labelCandidates(points, SIZE)).toEqual(labelCandidates(points, SIZE));
  });

  it('weighs a node over a label and a label over a crossed flow', () => {
    const box: Bounds = { x: 0, y: 0, width: 10, height: 10 };
    const hit: Bounds = { x: 5, y: 5, width: 10, height: 10 };
    expect(labelScore(box, { ...none, nodes: [hit] })).toBe(10_000);
    expect(labelScore(box, { ...none, nodeLabels: [hit] })).toBe(100);
    expect(labelScore(box, { ...none, labels: [hit] })).toBe(100);
    expect(labelScore(box, { ...none, flows: [[{ x: 5, y: -5 }, { x: 5, y: 20 }]] })).toBe(1);
    // Within the gap only: crowded, not overlapping.
    expect(labelScore(box, { ...none, labels: [{ x: 12, y: 0, width: 5, height: 5 }], labelGap: 6 })).toBe(1);
    expect(placeFlowLabel([], SIZE, none)).toBeUndefined();
  });
});

describe('countLabelOverlaps', () => {
  it('counts flow labels on nodes, node labels and each other (each pair once)', () => {
    const counts = countLabelOverlaps({
      shapes: new Map([['n', { x: 0, y: 0, width: 100, height: 80 }]]),
      nodeLabels: new Map([['e', { x: 200, y: 0, width: 50, height: 20 }]]),
      edgeLabels: new Map([
        ['f1', { x: 90, y: 10, width: 50, height: 20 }],
        ['f2', { x: 120, y: 15, width: 100, height: 20 }],
        ['f3', { x: 500, y: 500, width: 10, height: 10 }],
      ]),
    });
    expect(counts).toEqual({ labels: 3, nodes: 1, nodeLabels: 1, edgeLabels: 1 });
  });
});

// ---------------------------------------------------------------------------
// A BAW-style diagram (every node has its bounds): sub-processes 40px apart.

function node(id: string, name: string, kind: FlowNode['kind'], bounds: Bounds): FlowNode {
  return { id, name, kind, originalType: kind, inputs: [], outputs: [], bounds };
}

function flow(id: string, name: string, sourceId: string, targetId: string, extra: Partial<Flow> = {}): Flow {
  return { id, name, sourceId, targetId, isDefault: false, ...extra };
}

function chain(): Process {
  return {
    id: 'p',
    name: 'Chain',
    documentation: '',
    lanes: [],
    nodes: [
      node('start', 'Start', 'startEvent', { x: 0, y: 122, width: 36, height: 36 }),
      node('prep', 'Prepare Data', 'subProcess', { x: 76, y: 100, width: 100, height: 80 }),
      node('test1', 'Test Process 1', 'subProcess', { x: 216, y: 100, width: 100, height: 80 }),
      node('test2', 'Test Process 2', 'subProcess', { x: 356, y: 100, width: 100, height: 80 }),
      node('end', 'End', 'endEvent', { x: 496, y: 122, width: 36, height: 36 }),
    ],
    flows: [
      flow('f0', 'To Prepare Data', 'start', 'prep'),
      flow('f1', 'To Test Process 1', 'prep', 'test1'),
      flow('f2', 'Checked', 'test1', 'test2'),
      flow('f3', 'To End', 'test2', 'end'),
    ],
  };
}

describe('layout of short flows between activities', () => {
  it('keeps every flow label off the nodes, the node labels and the other flow labels', async () => {
    const lay = await layoutProcess(chain(), { hideGeneratedFlowLabels: false, hideEmptyLanes: false });
    expect(lay.edgeLabels.size).toBe(4);
    expect(countLabelOverlaps(lay)).toEqual({ labels: 4, nodes: 0, nodeLabels: 0, edgeLabels: 0 });
    // Laid out twice: the same boxes.
    const again = await layoutProcess(chain(), { hideGeneratedFlowLabels: false, hideEmptyLanes: false });
    expect([...again.edgeLabels]).toEqual([...lay.edgeLabels]);
  });

  it('writes the label bounds into the BPMN DI', async () => {
    const { xml, layout } = await toDiagramXml(chain(), { hideGeneratedFlowLabels: false, hideEmptyLanes: false });
    const b = layout.edgeLabels.get('f1')!;
    expect(xml).toContain(`<dc:Bounds x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" />`);
  });
});

// ---------------------------------------------------------------------------
// Real BAW exports (../localFixtures; skipped when they are not there)

const LOCAL: LocalTwx[] = ['services', 'activities', 'orderDelivery'];

describe.skipIf(!hasLocalTwx(...LOCAL))('flow labels of local TWX exports', () => {
  it('overlap no node, node label or other flow label, with generated labels shown or hidden', async () => {
    let labels = 0;
    for (const name of LOCAL) {
      const pkg = await readTwxPackage(localTwx(name));
      const processes = [...pkg.processes];
      for (const entry of pkg.calleeDiagrams?.list() ?? []) {
        const diagram = await pkg.calleeDiagrams!.read(entry.id).catch(() => undefined);
        if (diagram) processes.push(diagram.process);
      }
      for (const process of processes) {
        for (const hideGeneratedFlowLabels of [false, true]) {
          const counts = countLabelOverlaps(await layoutProcess(process, { hideGeneratedFlowLabels, hideEmptyLanes: false }));
          expect({ process: process.name, ...counts }).toEqual({ process: process.name, labels: counts.labels, nodes: 0, nodeLabels: 0, edgeLabels: 0 });
          labels += counts.labels;
        }
      }
    }
    expect(labels).toBeGreaterThan(0);
  }, 120_000);
});
