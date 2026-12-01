// Diagram data that BPDs and services write the same way, read as plain
// values: node positions and sizes (extensionElements/nodeVisualInfo), flow
// ports (extensionElements/linkVisualInfo) and classic layoutData points.
// Nothing is computed: BPD positions stay relative to their lane, ports stay
// strings ("rightCenter"). Absolute bounds, default sizes and port offsets are
// the consumer's job.

import type { TwxLinkVisual, TwxPoint, TwxVisual } from './model';
import { attr, child, childText, type XmlElement } from './xml';

/** extensionElements/nodeVisualInfo x, y, width, height (and color); undefined when missing or not all numbers. */
export function readNodeVisual(el: XmlElement | undefined): TwxVisual | undefined {
  const info = child(child(el, 'extensionElements'), 'nodeVisualInfo');
  if (!info) return undefined;
  const visual: TwxVisual = {
    x: Number(attr(info, 'x')),
    y: Number(attr(info, 'y')),
    width: Number(attr(info, 'width')),
    height: Number(attr(info, 'height')),
  };
  if (![visual.x, visual.y, visual.width, visual.height].every(Number.isFinite)) return undefined;
  const color = attr(info, 'color');
  if (color !== undefined) visual.color = color;
  return visual;
}

/** extensionElements/linkVisualInfo source and target port locations, as written; undefined when the flow has none. */
export function readLinkVisual(el: XmlElement | undefined): TwxLinkVisual | undefined {
  const link = child(child(el, 'extensionElements'), 'linkVisualInfo');
  if (!link) return undefined;
  const out: TwxLinkVisual = {};
  const sourcePort = childText(link, 'sourcePortLocation');
  const targetPort = childText(link, 'targetPortLocation');
  if (sourcePort !== undefined) out.sourcePort = sourcePort;
  if (targetPort !== undefined) out.targetPort = targetPort;
  return out;
}

/** layoutData x,y of a classic item or startPoint; undefined when either is missing or not a number. */
export function readLayoutPoint(el: XmlElement | undefined): TwxPoint | undefined {
  const layout = child(el, 'layoutData');
  const xText = attr(layout, 'x');
  const yText = attr(layout, 'y');
  if (xText === undefined || yText === undefined) return undefined;
  const x = Number(xText);
  const y = Number(yText);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined;
}
