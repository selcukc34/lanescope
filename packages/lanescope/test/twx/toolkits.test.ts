// Packed toolkits in Lanescope, over twx-kit's synthetic export with
// toolkits (Synthetic Kit SYNKIT, which depends on Synthetic Base SYNBASE):
// calls located into them, their BPDs and services opened as levels keyed
// "<entry>#<id>", the search with Include toolkits, the Explorer trees and
// the warnings. Nothing of a toolkit is read before it is needed.

import JSZip from 'jszip';
import { openTwx, type TwxFile } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import { buildCallGraph, isMissingCall } from '../../src/model/callGraph';
import { isSystemDataToolkit, toolkitKey, type ProcessPackage } from '../../src/model/model';
import { findObject, search } from '../../src/search/search';
import { buildSearchIndex } from '../../src/search/searchIndex';
import { twxToProcessPackage } from '../../src/twx/twxImport';
import type { NodeDetails, RenderMessage } from '../../src/views/protocol';
import { CallsTree, ContentsTree, type TreeItemData } from '../../src/views/treeData';
import { ViewerSession } from '../../src/views/viewerSession';
import { DECLARED_ONLY, SYSTEM_DATA_NOT_PACKED } from '../../src/views/viewModel';
import {
  BASE_ENTRY,
  BASE_PREFIX,
  DISCOUNT_SERVICE_ID,
  ESCALATE_BPD_ID,
  FORMAT_NOTICE_ID,
  KIT_ENTRY,
  KIT_PREFIX,
  LOST_SERVICE_ID,
  NOTIFY_SERVICE_ID,
  SEND_NOTICE_ID,
  syntheticBaseBytes,
  syntheticKitBytes,
  syntheticTwxBytes,
  WRITE_LOG_ID,
} from '../syntheticPackage';

const SEND = toolkitKey(KIT_ENTRY, SEND_NOTICE_ID);
const FORMAT = toolkitKey(KIT_ENTRY, FORMAT_NOTICE_ID);
const ESCALATE = toolkitKey(KIT_ENTRY, ESCALATE_BPD_ID);
const WRITE_LOG = toolkitKey(BASE_ENTRY, WRITE_LOG_ID);

/** The synthetic export with toolkits, entries replaced; the package and the twx-kit file under it. */
async function open(entries: Record<string, Uint8Array | string> = {}): Promise<{ pkg: ProcessPackage; file: TwxFile }> {
  const zip = await JSZip.loadAsync(await syntheticTwxBytes({ toolkits: true }));
  for (const [name, data] of Object.entries(entries)) zip.file(name, data);
  const file = await openTwx(await zip.generateAsync({ type: 'uint8array' }), { path: 'synthetic-toolkits.twx' });
  return { pkg: await twxToProcessPackage(file), file };
}

const states = (file: TwxFile) => file.toolkits().map((t) => t.state);

/** A viewer session over `pkg`; its renders, and messages to it. */
async function session(pkg: ProcessPackage) {
  const renders: RenderMessage[] = [];
  const s = new ViewerSession({ fileName: 'synthetic-toolkits.twx', load: async () => pkg, post: (m) => void (m.type === 'render' && renders.push(m)) });
  await s.handleMessage({ type: 'ready' });
  const last = () => renders[renders.length - 1];
  return {
    s,
    last,
    send: async (msg: unknown) => {
      await s.handleMessage(msg);
      return last();
    },
  };
}

function node(msg: RenderMessage, name: string): NodeDetails {
  const found = Object.values(msg.elements).find((e): e is NodeDetails => e.kind === 'node' && e.name === name);
  if (!found) throw new Error(`no node ${name}`);
  return found;
}

describe('calls into packed toolkits', () => {
  it('opening the export reads no toolkit', async () => {
    const { pkg, file } = await open();
    expect(states(file)).toEqual(['closed', 'closed']);
    expect(pkg.calleeDiagrams?.toolkits?.().map((t) => [t.entry, t.name, t.shortName])).toEqual([
      [KIT_ENTRY, 'Synthetic Kit', 'SYNKIT'],
      // Synthetic Base is a dependency of the kit only: named after its entry until its index is read.
      [BASE_ENTRY, BASE_ENTRY.slice('toolkits/'.length), undefined],
    ]);
    expect(await pkg.calleeDiagrams?.toolkitInfo?.(BASE_ENTRY)).toEqual({ entry: BASE_ENTRY, name: 'Synthetic Base', shortName: 'SYNBASE', snapshot: '1.0' });
    expect(states(file)).toEqual(['closed', 'indexed']);
  });

  it('classifies the missing calls of the call graph by where they are', async () => {
    const { pkg, file } = await open();
    const graph = await buildCallGraph(pkg, undefined, { toolkits: true });
    const calls = graph.outgoing({ kind: 'service', id: NOTIFY_SERVICE_ID }).filter(isMissingCall);
    expect(calls.map((c) => [c.name, c.missing.toolkit, c.missing.location?.key, c.missing.location?.toolkit?.shortName])).toEqual([
      ['Send', true, SEND, 'SYNKIT'],
      // The kit's prefix, but no packed toolkit holds it: not found.
      ['Lost', false, undefined, undefined],
    ]);
    expect(calls[0].missing.name).toBe('Send Notice');
    expect(graph.toolkitCallers(SEND).map((c) => c.from)).toEqual([{ kind: 'service', id: NOTIFY_SERVICE_ID }]);
    expect(graph.toolkitTargets().map((t) => t.key)).toEqual([SEND]);
    // Located by the toolkits' index; none is opened.
    expect(states(file)).toEqual(['indexed', 'indexed']);
    expect(LOST_SERVICE_ID).toMatch(/^1\./);
  });

  it('a reference with a toolkit prefix never names the export object with the same id (regression)', async () => {
    const { pkg } = await open();
    const source = pkg.calleeDiagrams!;
    const prefixed = `${KIT_PREFIX}/${DISCOUNT_SERVICE_ID}`;
    // The app's "Apply Discount" and the kit's "Format Notice" share the id.
    expect(FORMAT_NOTICE_ID).toBe(DISCOUNT_SERVICE_ID);
    expect(source.name(DISCOUNT_SERVICE_ID)).toBe('Apply Discount');
    expect(source.key(prefixed)).not.toBe(DISCOUNT_SERVICE_ID);
    expect(source.name(source.key(prefixed))).toBeUndefined();
    expect(source.openability(prefixed)).toEqual({ openable: false, reason: 'Not in this export' });
    expect(await source.locate?.(prefixed)).toMatchObject({ key: FORMAT, name: 'Format Notice', toolkit: { shortName: 'SYNKIT' } });
    expect(await source.locate?.(DISCOUNT_SERVICE_ID)).toMatchObject({ key: DISCOUNT_SERVICE_ID, name: 'Apply Discount' });
    expect((await source.locate?.(DISCOUNT_SERVICE_ID))?.toolkit).toBeUndefined();
  });
});

describe('drill-down into packed toolkits', () => {
  it('opens a toolkit service from a call, with the toolkit in the breadcrumb and Details; app keys stay ids', async () => {
    const { pkg, file } = await open();
    const v = await session(pkg);
    const notify = await v.send({ type: 'showLevel', serviceId: NOTIFY_SERVICE_ID, below: [] });
    expect(notify.path).toEqual([{ id: NOTIFY_SERVICE_ID, name: 'Notify Customer', kind: 'Service flow' }]);
    const send = node(notify, 'Send');
    expect(send).toMatchObject({ openCallee: SEND, toolkit: 'Synthetic Kit (SYNKIT), snapshot 1.0', calls: 'Send Notice (Service in SYNKIT)' });
    expect(node(notify, 'Lost')).toMatchObject({ openUnavailable: 'Not in this export' });
    expect(node(notify, 'Lost').toolkit).toBeUndefined();
    expect(states(file)).toEqual(['indexed', 'indexed']);

    const opened = await v.send({ type: 'openCallee', calleeId: SEND, path: [NOTIFY_SERVICE_ID] });
    expect(opened.path.map((l) => [l.id, l.toolkit])).toEqual([
      [NOTIFY_SERVICE_ID, undefined],
      [SEND, 'SYNKIT'],
    ]);
    expect(opened.process).toMatchObject({ name: 'Send Notice', kind: 'Service flow', toolkit: 'Synthetic Kit (SYNKIT), snapshot 1.0' });
    expect(states(file)).toEqual(['open', 'indexed']);
    // "/<id>" inside the kit is the kit's own Format Notice, not the app's Apply Discount with the same id.
    expect(node(opened, 'Format')).toMatchObject({ openCallee: FORMAT, calls: 'Format Notice (Service flow)' });
  });

  it('follows a call from one toolkit into another, and keeps the loop and depth guards', async () => {
    const { pkg } = await open();
    const v = await session(pkg);
    await v.send({ type: 'showLevel', serviceId: NOTIFY_SERVICE_ID, below: [] });
    await v.send({ type: 'openCallee', calleeId: SEND, path: [NOTIFY_SERVICE_ID] });
    const format = await v.send({ type: 'openCallee', calleeId: FORMAT, path: [NOTIFY_SERVICE_ID, SEND] });
    expect(node(format, 'Log')).toMatchObject({ openCallee: WRITE_LOG, toolkit: 'Synthetic Base (SYNBASE), snapshot 1.0' });
    const log = await v.send({ type: 'openCallee', calleeId: WRITE_LOG, path: [NOTIFY_SERVICE_ID, SEND, FORMAT] });
    expect(log.path.map((l) => [l.name, l.toolkit])).toEqual([
      ['Notify Customer', undefined],
      ['Send Notice', 'SYNKIT'],
      ['Format Notice', 'SYNKIT'],
      ['Write Log', 'SYNBASE'],
    ]);
    expect(BASE_PREFIX).toBeTruthy();
    // A level already open higher up is gone back to.
    const back = await v.send({ type: 'openCallee', calleeId: SEND, path: [NOTIFY_SERVICE_ID, SEND, FORMAT, WRITE_LOG] });
    expect(back.path.map((l) => l.id)).toEqual([NOTIFY_SERVICE_ID, SEND]);
    expect(back.note).toBe('Send Notice is already open in this path');
  });

  it('opens a toolkit BPD on its own, its calls resolved in the toolkit', async () => {
    const { pkg } = await open();
    const v = await session(pkg);
    const bpd = await v.send({ type: 'showLevel', serviceId: ESCALATE, below: [] });
    expect(bpd.serviceRoot).toBe(true);
    expect(bpd.path).toEqual([{ id: ESCALATE, name: 'Escalate Order', kind: 'Process', toolkit: 'SYNKIT' }]);
    expect(node(bpd, 'Notify')).toMatchObject({ openCallee: SEND, calls: 'Send Notice (Service flow)' });
    // A toolkit's diagram is not compared.
    expect(bpd.diff).toBeUndefined();
  });

  it('a toolkit object declared in its package.xml but not packed does not open', async () => {
    const base = await JSZip.loadAsync(await syntheticBaseBytes());
    base.remove(`objects/${WRITE_LOG_ID}.xml`);
    const { pkg } = await open({ [BASE_ENTRY]: await base.generateAsync({ type: 'uint8array' }) });
    const v = await session(pkg);
    await v.send({ type: 'showLevel', serviceId: FORMAT, below: [] });
    const log = node(v.last(), 'Log');
    expect(log).toMatchObject({ openUnavailable: DECLARED_ONLY, declaredOnly: true, toolkit: 'Synthetic Base (SYNBASE), snapshot 1.0' });
    expect(log.openCallee).toBeUndefined();
    expect(log.builtInToolkit).toBeUndefined();
  });

  it('a declared-only object of System Data says that the toolkit is built into BAW', async () => {
    // The same base toolkit, named as BAW names System Data in its package.xml.
    const base = await JSZip.loadAsync(await syntheticBaseBytes());
    base.remove(`objects/${WRITE_LOG_ID}.xml`);
    const packageXml = await base.file('META-INF/package.xml')!.async('string');
    expect(packageXml).toContain('Synthetic Base');
    base.file('META-INF/package.xml', packageXml.replaceAll('Synthetic Base', 'System Data').replaceAll('SYNBASE', 'TWSYS'));
    const { pkg } = await open({ [BASE_ENTRY]: await base.generateAsync({ type: 'uint8array' }) });
    const v = await session(pkg);
    await v.send({ type: 'showLevel', serviceId: FORMAT, below: [] });
    const log = node(v.last(), 'Log');
    expect(log).toMatchObject({ openUnavailable: SYSTEM_DATA_NOT_PACKED, declaredOnly: true, builtInToolkit: true, toolkit: 'System Data (TWSYS), snapshot 1.0' });
    expect(SYSTEM_DATA_NOT_PACKED).toBe(
      'System Data is built into every BAW server; exports list its objects but do not include their content, so it cannot be opened here.',
    );
    expect(log.openCallee).toBeUndefined();
  });
});

describe('search with Include toolkits', () => {
  it('leaves the toolkits out by default and says so', async () => {
    const { pkg, file } = await open();
    const index = await buildSearchIndex(pkg, { showScripts: true });
    expect(index.toolkitsNotSearched).toBe(true);
    expect(index.objects.some((o) => o.toolkit !== undefined)).toBe(false);
    expect(search(index, 'Write Log').objects).toEqual([]);
    expect(states(file)).toEqual(['closed', 'closed']);
  });

  it('indexes the toolkits after the export, with their callers in the export and in the toolkits', async () => {
    const { pkg } = await open();
    const index = await buildSearchIndex(pkg, { showScripts: true, includeToolkits: true });
    expect(index.toolkitsNotSearched).toBe(false);
    expect(index.toolkitsSearched).toBe(true);
    const firstToolkit = index.objects.findIndex((o) => o.toolkit !== undefined);
    expect(index.objects.slice(firstToolkit).every((o) => o.toolkit !== undefined)).toBe(true);
    expect(index.objects.slice(firstToolkit).map((o) => [o.kind, o.name, o.toolkit, o.id])).toEqual([
      ['process', 'Escalate Order', 'SYNKIT', ESCALATE],
      ['service', 'Format Notice', 'SYNKIT', FORMAT],
      ['service', 'Send Notice', 'SYNKIT', SEND],
      ['service', 'Write Log', 'SYNBASE', WRITE_LOG],
    ]);
    // Steps are indexed like the export's.
    const hits = search(index, 'Log');
    expect(hits.objects.map((o) => o.object.name)).toEqual(['Format Notice', 'Write Log']);
    const send = index.objects.find((o) => o.id === SEND)!;
    expect(send.calledBy?.map((c) => [c.ownerName, c.name, c.toolkit])).toEqual([
      ['Notify Customer', 'Send', undefined],
      ['Escalate Order', 'Notify', 'SYNKIT'],
    ]);
    expect(send.level).toEqual({ serviceId: SEND, below: [] });
    expect(index.objects.find((o) => o.id === WRITE_LOG)?.calledBy?.map((c) => [c.ownerName, c.toolkit])).toEqual([['Format Notice', 'SYNKIT']]);
  });

  it('"Shown process" takes in the toolkit objects the shown object calls directly', async () => {
    const { pkg } = await open();
    const index = await buildSearchIndex(pkg, { showScripts: true, includeToolkits: true });
    const shown = findObject(index, 'service', NOTIFY_SERVICE_ID)!;
    const names = search(index, 'Notice', { scope: 'shown', shownObject: shown }).objects.map((o) => o.object.name);
    expect(names).toEqual(['Send Notice']);
    expect(search(index, 'Notice', { scope: 'file' }).objects.map((o) => o.object.name)).toEqual(['Escalate Order', 'Format Notice', 'Send Notice']);
  });

  it('the session builds the index with the toolkits only when asked', async () => {
    const { pkg, file } = await open();
    const results: Array<{ objects: Array<{ object: { name: string } }> }> = [];
    const s = new ViewerSession({ fileName: 'x.twx', load: async () => pkg, post: (m) => void (m.type === 'searchResult' && results.push(m.result)) });
    await s.handleMessage({ type: 'ready' });
    await s.handleMessage({ type: 'search', requestId: 1, query: 'Write Log', scope: 'file' });
    expect(results[0].objects).toEqual([]);
    expect(states(file)).toEqual(['closed', 'closed']);
    await s.handleMessage({ type: 'search', requestId: 2, query: 'Write Log', scope: 'file', includeToolkits: true });
    expect(results[1].objects.map((o) => o.object.name)).toEqual(['Write Log']);
    expect(states(file)).toEqual(['open', 'open']);
  });
});

describe('Explorer trees with packed toolkits', () => {
  async function walkIds(tree: { children(i: TreeItemData): Promise<TreeItemData[]> }, item: TreeItemData): Promise<TreeItemData[]> {
    return tree.children(item);
  }

  it('Contents ends with the toolkits, each opened only when its item is', async () => {
    const { pkg, file } = await open();
    const tree = new ContentsTree({ fileName: 'x.twx', pkg });
    const [root] = tree.roots();
    const groups = await tree.children(root);
    expect(groups.map((g) => [g.label, g.description])).toEqual([
      ['Processes', '1'],
      ['Services', '3'],
      ['Toolkits', '2'],
    ]);
    expect(states(file)).toEqual(['closed', 'closed']);
    const toolkits = await walkIds(tree, groups[2]);
    expect(toolkits.map((t) => [t.label, t.description, t.icon])).toEqual([
      ['Synthetic Kit (SYNKIT)', '1.0', 'toolkit'],
      ['Synthetic Base (SYNBASE)', '1.0', 'toolkit'],
    ]);
    expect(states(file)).toEqual(['indexed', 'indexed']);
    const kitGroups = await tree.children(toolkits[0]);
    expect(kitGroups.map((g) => [g.label, g.description])).toEqual([
      ['Processes', '1'],
      ['Services', '2'],
    ]);
    expect(states(file)).toEqual(['open', 'indexed']);
    const services = await tree.children(kitGroups[1]);
    expect(services.map((s) => [s.label, s.target, s.change])).toEqual([
      ['Format Notice', { kind: 'level', serviceId: FORMAT, levelId: FORMAT, below: [] }, undefined],
      ['Send Notice', { kind: 'level', serviceId: SEND, levelId: SEND, below: [] }, undefined],
    ]);
    const steps = await tree.children(services[1]);
    expect(steps.find((s) => s.label === 'Format')?.target).toMatchObject({ kind: 'level', serviceId: SEND, levelId: SEND, below: [], nodeId: expect.any(String) });
  });

  it('Calls: a toolkit leaf opens to what it calls (only its toolkit opened); "Called by" lists its callers in the file', async () => {
    const { pkg, file } = await open();
    const graph = await buildCallGraph(pkg, undefined, { toolkits: true });
    const tree = new CallsTree({ graph, mode: 'calls', source: pkg.calleeDiagrams! });
    const notCalled = tree.roots().find((r) => r.label === 'Not called')!;
    const notify = (await tree.children(notCalled)).find((c) => c.label === 'Notify Customer')!;
    const calls = await tree.children(notify);
    expect(calls.map((c) => [c.label, c.description, c.icon, c.expandable])).toEqual([
      ['Send Notice', '(toolkit SYNKIT) via Send', 'toolkit', true],
      ['1.00000000-0000-4000-8000-0000000000af', '(not found) via Lost', 'notFound', false],
    ]);
    expect(states(file)).toEqual(['indexed', 'indexed']);
    const format = await tree.children(calls[0]);
    expect(format.map((c) => [c.label, c.description, c.expandable])).toEqual([['Format Notice', '(toolkit SYNKIT) via Format', true]]);
    expect(states(file)).toEqual(['open', 'indexed']);
    const log = await tree.children(format[0]);
    expect(log.map((c) => [c.label, c.description, c.expandable])).toEqual([['Write Log', '(toolkit SYNBASE) via Log', true]]);
    expect(await tree.children(log[0])).toEqual([]);

    const calledBy = new CallsTree({ graph, mode: 'calledBy', source: pkg.calleeDiagrams! });
    const root = calledBy.roots().find((r) => r.icon === 'toolkit')!;
    expect([root.label, root.description]).toEqual(['Send Notice', '(toolkit SYNKIT)']);
    expect((await calledBy.children(root)).map((c) => [c.label, c.description])).toEqual([['Notify Customer', 'via Send']]);
  });
});

describe('toolkit warnings', () => {
  it('a toolkit that cannot be read is one warning, whichever read finds it; the others work', async () => {
    const { pkg } = await open({ [KIT_ENTRY]: 'not a zip' });
    const v = await session(pkg);
    const notify = await v.send({ type: 'showLevel', serviceId: NOTIFY_SERVICE_ID, below: [] });
    await buildCallGraph(pkg, undefined, { toolkits: true });
    await pkg.calleeDiagrams?.toolkitContents?.(KIT_ENTRY);
    const text = 'Toolkit Synthetic Kit (SYNKIT) could not be read (not a valid zip archive); its contents are not shown.';
    expect(notify.warnings.filter((w) => w.startsWith('Toolkit '))).toEqual([text]);
    expect(pkg.calleeDiagrams?.toolkitWarnings?.()).toEqual([text]);
    expect(node(notify, 'Send')).toMatchObject({ openUnavailable: 'Not in this export' });
    expect((await pkg.calleeDiagrams?.toolkitContents?.(BASE_ENTRY))?.services.map((s) => s.name)).toEqual(['Write Log']);
  });

  it('a toolkit that packs toolkits of its own is one warning', async () => {
    const kit = await JSZip.loadAsync(await syntheticKitBytes());
    kit.file('toolkits/2064.deeper.zip', await syntheticBaseBytes());
    const { pkg } = await open({ [KIT_ENTRY]: await kit.generateAsync({ type: 'uint8array' }) });
    await pkg.calleeDiagrams?.toolkitContents?.(KIT_ENTRY);
    await pkg.calleeDiagrams?.read(SEND);
    expect(pkg.calleeDiagrams?.toolkitWarnings?.()).toEqual(['Toolkit Synthetic Kit (SYNKIT) packs toolkits of its own; they are not read.']);
  });
});

describe('isSystemDataToolkit', () => {
  it('knows System Data by its package.xml name or acronym, and nothing else', () => {
    expect(isSystemDataToolkit({ name: 'System Data', shortName: 'TWSYS' })).toBe(true);
    expect(isSystemDataToolkit({ name: 'system data ' })).toBe(true);
    expect(isSystemDataToolkit({ name: 'toolkits/2064.x.zip', shortName: 'SYSD' })).toBe(true);
    expect(isSystemDataToolkit({ name: 'Synthetic Base', shortName: 'SYNBASE' })).toBe(false);
    expect(isSystemDataToolkit({ name: 'UI Toolkit', shortName: 'SYSBPMUI' })).toBe(false);
    expect(isSystemDataToolkit({ name: 'System Data Extras', shortName: 'SDX' })).toBe(false);
  });
});
