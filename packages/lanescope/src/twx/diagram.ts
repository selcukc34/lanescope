// Diagram information of the converted model: BAW's node sizes and flow
// ports (read as raw values by twx-kit) as Lanescope bounds and port
// locations, and the mapping of BAW ids onto ids that are valid in XML.
// Shared by the BPD converter and the service converter.

import type { TwxLinkVisual, TwxVisual } from 'twx-kit';
import { readLinkVisual, readNodeVisual } from 'twx-kit/readers';
import type { XmlElement } from 'twx-kit/xml';
import { XmlIdMap } from '../model/ids';
import type { Bounds, Flow, PortLocation, PortSide, Process } from '../model/model';

/** A raw nodeVisualInfo as bounds (its color left out). */
export function visualBounds(visual: TwxVisual | undefined): Bounds | undefined {
  return visual ? { x: visual.x, y: visual.y, width: visual.width, height: visual.height } : undefined;
}

/** extensionElements/nodeVisualInfo x, y, width, height of a flow node. */
export function nodeVisualInfo(el: XmlElement): Bounds | undefined {
  return visualBounds(readNodeVisual(el));
}

/** Sets sourcePort / targetPort of a flow from a raw linkVisualInfo. */
export function setPorts(flow: Flow, visual: TwxLinkVisual | undefined): void {
  const sourcePort = portLocation(visual?.sourcePort);
  const targetPort = portLocation(visual?.targetPort);
  if (sourcePort) flow.sourcePort = sourcePort;
  if (targetPort) flow.targetPort = targetPort;
}

/** Sets sourcePort / targetPort of a flow from its extensionElements/linkVisualInfo. */
export function readLinkPorts(el: XmlElement, flow: Flow): void {
  setPorts(flow, readLinkVisual(el));
}

const PORT_SIDES: ReadonlyArray<[string, PortSide]> = [
  ['left', 'left'],
  ['right', 'right'],
  ['top', 'top'],
  ['bottom', 'bottom'],
];

/** Position along a side: start (top or left), center, end (bottom or right). */
const PORT_OFFSETS: Readonly<Record<string, number>> = {
  Top: 0.25,
  Left: 0.25,
  Center: 0.5,
  Bottom: 0.75,
  Right: 0.75,
};

/**
 * linkVisualInfo source/targetPortLocation: "<side><position>", seen as
 * leftCenter, rightCenter, topCenter, bottomCenter, leftTop and bottomLeft.
 * Undefined for any other value.
 */
export function portLocation(value: string | undefined): PortLocation | undefined {
  if (!value) return undefined;
  for (const [prefix, side] of PORT_SIDES) {
    if (!value.startsWith(prefix)) continue;
    const offset = PORT_OFFSETS[value.slice(prefix.length)];
    return offset === undefined ? undefined : { side, offset };
  }
  return undefined;
}

/**
 * BAW ids are not valid XML ids ("25.…" and "2025.…" start with a digit,
 * "bpdid:…" has colons); bpmn-moddle would drop the whole process. Every id
 * and every reference to one is mapped to a safe id; the BAW id stays in
 * `originalId`.
 */
export function withXmlIds(process: Process): Process {
  const ids = new XmlIdMap();
  const subLanes = process.nodes.flatMap((n) => n.lanes ?? []);
  ids.reserve([
    process.id,
    ...process.lanes.map((l) => l.id),
    ...subLanes.map((l) => l.id),
    ...process.nodes.map((n) => n.id),
    ...process.flows.map((f) => f.id),
  ]);
  const map = <T extends { id: string; originalId?: string }>(el: T): T => {
    const safe = ids.get(el.id);
    if (safe === el.id) return el;
    return { ...el, id: safe, originalId: el.id };
  };
  return {
    ...map(process),
    lanes: process.lanes.map((l) => ({ ...map(l), nodeIds: l.nodeIds.map((n) => ids.get(n)) })),
    nodes: process.nodes.map((n) => {
      const node = map(n);
      if (node.parentId !== undefined) node.parentId = ids.get(node.parentId);
      if (node.laneId !== undefined) node.laneId = ids.get(node.laneId);
      if (node.attachedToId !== undefined) node.attachedToId = ids.get(node.attachedToId);
      if (node.lanes) node.lanes = node.lanes.map((l) => ({ ...map(l), nodeIds: l.nodeIds.map((n) => ids.get(n)) }));
      return node;
    }),
    flows: process.flows.map((f) => ({ ...map(f), sourceId: ids.get(f.sourceId), targetId: ids.get(f.targetId) })),
  };
}
