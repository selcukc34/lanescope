// Counts how often the flow labels of a laid-out diagram overlap something
// drawn: a node, the external label of an event or gateway, or another flow
// label. Pure; used by the tests to check the label placement of layout.ts.

import type { Bounds } from 'lanescope-core/model';
import type { ProcessLayout } from './layout';

export interface LabelOverlapCounts {
  /** Flow labels with bounds. */
  labels: number;
  /** Pairs of a flow label and a node it overlaps. */
  nodes: number;
  /** Pairs of a flow label and a node label it overlaps. */
  nodeLabels: number;
  /** Pairs of flow labels that overlap each other (each pair once). */
  edgeLabels: number;
}

/** True when the two boxes share some area (touching edges do not count). */
export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export function countLabelOverlaps(layout: Pick<ProcessLayout, 'shapes' | 'nodeLabels' | 'edgeLabels'>): LabelOverlapCounts {
  const labels = [...layout.edgeLabels.values()];
  const shapes = [...layout.shapes.values()];
  const nodeLabels = [...layout.nodeLabels.values()];
  const counts: LabelOverlapCounts = { labels: labels.length, nodes: 0, nodeLabels: 0, edgeLabels: 0 };
  labels.forEach((label, i) => {
    counts.nodes += shapes.filter((b) => boundsOverlap(label, b)).length;
    counts.nodeLabels += nodeLabels.filter((b) => boundsOverlap(label, b)).length;
    counts.edgeLabels += labels.slice(i + 1).filter((b) => boundsOverlap(label, b)).length;
  });
  return counts;
}
