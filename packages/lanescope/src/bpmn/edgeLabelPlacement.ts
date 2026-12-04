// Places one flow label clear of what is drawn around it. Pure and
// deterministic: the same flow, size and obstacles always give the same box.
//
// Candidates lie along the flow's segments, the longest segment first (ties:
// the one nearer the flow's start). On each segment: centred on its middle,
// above then below a horizontal segment, right then left of a vertical one,
// slid along the segment from the middle, close to the line first and then
// further away from it (so a label can clear the nodes at both ends of a
// short segment). The first candidate that touches nothing wins; when every
// candidate hits something, the one with the lowest score (see labelScore).

import type { Bounds } from 'lanescope-core/model';
import { boundsOverlap } from './labelOverlaps';
import type { Point } from './layout';

export interface LabelSize {
  width: number;
  height: number;
}

export interface LabelObstacles {
  /** Node shapes. A label covering a node hides the node's name. */
  nodes: readonly Bounds[];
  /** External labels of events and gateways. */
  nodeLabels: readonly Bounds[];
  /** Flow labels placed already. */
  labels: readonly Bounds[];
  /** Segments of the other flows. */
  flows: ReadonlyArray<readonly [Point, Point]>;
  /** Free space kept between a label and the other flow labels. Default 0. */
  labelGap?: number;
  /** Free space kept between a label and the other flows. Default 0. */
  flowGap?: number;
}

/** Gap between the line of the flow and the nearest label candidate. */
const NEAR = 2;
/** Step of the distance from the line, and of sliding along the segment. */
const STEP = 10;
/** Furthest distance from the line tried: enough to clear a task (80px) centred on it. */
const MAX_DISTANCE = 62;
/** Furthest slide along the segment from its middle, each way. */
const MAX_SLIDE = 60;

/**
 * Weighted count of what a label box hits: a node outweighs everything else
 * (it hides the node's name), a node label or flow label comes next, and
 * crossing another flow or crowding a label (within the gaps) counts least.
 * 0 means the box is clear.
 */
export function labelScore(box: Bounds, obstacles: LabelObstacles): number {
  const labelGap = obstacles.labelGap ?? 0;
  const flowGap = obstacles.flowGap ?? 0;
  const roomy = grow(box, labelGap);
  const near = grow(box, flowGap);
  let nodes = 0;
  for (const b of obstacles.nodes) if (boundsOverlap(box, b)) nodes++;
  let labels = 0;
  for (const b of obstacles.nodeLabels) if (boundsOverlap(box, b)) labels++;
  let soft = 0;
  for (const b of obstacles.labels) {
    if (boundsOverlap(box, b)) labels++;
    else if (boundsOverlap(roomy, b)) soft++;
  }
  for (const [a, b] of obstacles.flows) if (segmentHitsBox(a, b, near)) soft++;
  return nodes * 10_000 + labels * 100 + soft;
}

/** Candidate boxes for a label of `size` on the flow through `points`, in order of preference. */
export function labelCandidates(points: readonly Point[], size: LabelSize): Bounds[] {
  const { width: w, height: h } = size;
  const segments: Array<{ a: Point; b: Point; length: number; index: number }> = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    segments.push({ a, b, length: Math.abs(b.x - a.x) + Math.abs(b.y - a.y), index: i });
  }
  if (segments.length === 0 && points.length > 0) segments.push({ a: points[0], b: points[0], length: 0, index: 0 });
  segments.sort((p, q) => q.length - p.length || p.index - q.index);

  const out: Bounds[] = [];
  for (const { a, b, length } of segments) {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const horizontal = a.y === b.y;
    // Slides along the segment, from the middle out, while the label's middle stays on the segment.
    const reach = Math.min(MAX_SLIDE, length / 2);
    const slides = [0];
    for (let s = STEP; s <= reach; s += STEP) slides.push(s, -s);
    for (let d = NEAR; d <= MAX_DISTANCE; d += STEP) {
      for (const slide of slides) {
        if (horizontal) {
          const x = mx + slide - w / 2;
          out.push({ x, y: my - d - h, ...size }, { x, y: my + d, ...size });
        } else {
          const y = my + slide - h / 2;
          out.push({ x: mx + d, y, ...size }, { x: mx - d - w, y, ...size });
        }
      }
    }
  }
  return out;
}

/**
 * The best box for a label of `size` on the flow through `points`: the first
 * candidate (labelCandidates) with score 0, else the lowest-scoring one
 * (earliest on a tie). Undefined only when the flow has no points.
 */
export function placeFlowLabel(points: readonly Point[], size: LabelSize, obstacles: LabelObstacles): Bounds | undefined {
  let best: Bounds | undefined;
  let bestScore = Infinity;
  for (const c of labelCandidates(points, size)) {
    const score = labelScore(c, obstacles);
    if (score < bestScore) {
      best = c;
      bestScore = score;
      if (score === 0) break;
    }
  }
  return best;
}

function grow(b: Bounds, by: number): Bounds {
  return { x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by };
}

function segmentHitsBox(a: Point, b: Point, box: Bounds): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  return minX < box.x + box.width && maxX > box.x && minY < box.y + box.height && maxY > box.y;
}
