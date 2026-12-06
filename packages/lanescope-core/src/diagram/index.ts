// lanescope-core/diagram: a Process of the model drawn as BPMN 2.0 XML with
// a bpmndi section, ready for bpmn-js. Node-free: bpmn-moddle writes the
// XML; ELK lays out a diagram without coordinates through the ElkRunner the
// caller gives (options.runElk: Lanescope's worker thread, or
// runElkInThread from lanescope-core/diagram-elk). A diagram whose nodes all
// have bounds (a BAW export) is drawn without ELK.
//
//   const { xml, layout } = await toDiagramXml(process, { runElk })

export * from './elk';
export * from './icp';
export * from './layout';
export { toDiagramXml, type DiagramXmlOptions, type DiagramXmlResult } from './toDiagramXml';
export { boundsOverlap, countLabelOverlaps, type LabelOverlapCounts } from './labelOverlaps';
export { labelCandidates, labelScore, placeFlowLabel, type LabelObstacles, type LabelSize } from './edgeLabelPlacement';
export { createRouteBudget, DEFAULT_ROUTE_BUDGET, freePort, portPoint, PORT_STUB, ROUTE_MARGIN, routeBetweenPorts, segmentCrosses, type RouteBudget } from './orthogonalRouter';
