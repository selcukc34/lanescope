// The diagram code of lanescope-core (lanescope-core/diagram) with ELK run
// in Lanescope's layout worker (./elkRunner), which stops a layout that
// takes too long. Lanescope lays out and draws through here.

import { layoutProcess as layoutWith, toDiagramXml as toDiagramXmlWith, type DiagramXmlOptions, type DiagramXmlResult, type LayoutOptions, type ProcessLayout } from 'lanescope-core/diagram';
import type { Process } from 'lanescope-core/model';
import { runElkLayout } from './elkRunner';

export * from 'lanescope-core/diagram';

/** layoutProcess of lanescope-core/diagram, ELK in the layout worker. */
export function layoutProcess(process: Process, options: LayoutOptions = {}): Promise<ProcessLayout> {
  return layoutWith(process, { runElk: runElkLayout, ...options });
}

/** toDiagramXml of lanescope-core/diagram, ELK in the layout worker. */
export function toDiagramXml(process: Process, options: DiagramXmlOptions = {}): Promise<DiagramXmlResult> {
  return toDiagramXmlWith(process, { runElk: runElkLayout, ...options });
}
