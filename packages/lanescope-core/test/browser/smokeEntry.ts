// What the browser extension will do with lanescope-core, in one function:
// open the bytes of a .twx, run a Raw XML search and a keyword search, build
// the call graph and the first levels of the Explorer trees, and draw a
// process as diagram XML (with its bounds, and laid out again by ELK in this
// thread). Bundled for the browser by ./smoke.test.ts and run where Node's
// APIs are missing. Imports the package's root entry, as the browser
// extension will, and the diagram entries.

import { toDiagramXml } from '../../src/diagram/index';
import { runElkInThread } from '../../src/diagram/elkInThread';
import { buildCallGraph, buildSearchIndex, CallsTree, ContentsTree, readRawArchive, readTwxBytes, search, searchRaw } from '../../src/index';

export interface SmokeResult {
  processes: string[];
  raw: { files: number; lines: number; firstFile?: string };
  keyword: { objects: string[] };
  calls: { nodes: number; callersOfService: string[] };
  contents: string[];
  callRoots: string[];
  /** Shapes drawn: from the export's bounds, and laid out by ELK. */
  diagram: { shapes: number; elkShapes: number; xmlStart: string };
}

export async function runSmoke(bytes: Uint8Array, rawQuery: string, keyword: string, serviceId: string): Promise<SmokeResult> {
  const pkg = await readTwxBytes(bytes, { path: 'synthetic.twx' });

  const corpus = await readRawArchive(bytes);
  const raw = searchRaw(corpus, rawQuery, { matchCase: false, wholeWord: false });

  const index = await buildSearchIndex(pkg, { showScripts: true });
  const found = search(index, keyword, { scope: 'file' });

  const graph = await buildCallGraph(pkg);
  const service = graph.nodes().find((n) => n.ref.kind === 'service' && n.ref.id === serviceId);
  const callers = service ? graph.callers(service.ref).map((c) => `${graph.node(c.from)?.name ?? '?'} / ${c.name}`) : [];

  const contents = new ContentsTree({ fileName: 'synthetic.twx', pkg });
  const [root] = contents.roots();
  const groups = await contents.children(root);
  const calls = new CallsTree({ graph, mode: 'calls', ...(pkg.calleeDiagrams ? { source: pkg.calleeDiagrams } : {}) });

  const first = pkg.processes[0];
  const drawn = await toDiagramXml(first);
  const withoutBounds = <T extends { bounds?: unknown }>(e: T): T => {
    const copy = { ...e };
    delete copy.bounds;
    return copy;
  };
  const unplaced = { ...first, nodes: first.nodes.map(withoutBounds), lanes: first.lanes.map(withoutBounds) };
  const laidOut = await toDiagramXml(unplaced, { runElk: runElkInThread });

  return {
    diagram: { shapes: drawn.layout.shapes.size, elkShapes: laidOut.layout.shapes.size, xmlStart: drawn.xml.slice(0, 5) },
    processes: pkg.processes.map((p) => p.name),
    raw: { files: raw.files.length, lines: raw.files.reduce((n, f) => n + f.lines.length, 0), ...(raw.files[0] ? { firstFile: raw.files[0].path } : {}) },
    keyword: { objects: found.objects.map((o) => o.object.name) },
    calls: { nodes: graph.nodes().length, callersOfService: callers },
    contents: groups.map((g) => g.label),
    callRoots: calls.roots().map((r) => r.label),
  };
}
