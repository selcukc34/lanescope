// The worker's answers (src/worker/session.ts) on twx-kit's synthetic export,
// with and without its two packed toolkits: one read of the bytes for the
// Raw XML corpus and the model, keyword search (Include toolkits), Callers,
// the Explorer trees, Details and Show XML.

import { beforeAll, describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from 'twx-kit/testing';
import type { ItemRef, PanelRequest, TreeNode, WorkerReply } from '../src/protocol';
import { isWorkerReply } from '../src/protocol';
import { refOfItem } from '../src/worker/model';
import { WorkerSession } from '../src/worker/session';

const PROCESS = 'id_25.00000000-0000-4000-8000-000000000001';
const PRICE_ORDER = '1.00000000-0000-4000-8000-000000000002';
const KIT = 'toolkits/2064.00000000-0000-4000-8000-0000000000a0.zip';
const SEND_NOTICE = `${KIT}#1.00000000-0000-4000-8000-0000000000a1`;
const REVIEW: ItemRef = { kind: 'process', id: PROCESS, target: { type: 'node', id: 'node_review', levels: [] } };

/** A request without its id. */
type Request = PanelRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never;

let next = 0;
/** Sends a request (the id filled in) and checks the reply as the panel does. */
async function ask<T extends WorkerReply['type']>(s: WorkerSession, request: Request, type: T): Promise<Extract<WorkerReply, { type: T }>> {
  const reply = await s.handle({ ...request, id: ++next } as PanelRequest);
  expect(isWorkerReply(reply), JSON.stringify(reply)).toBe(true);
  if (reply.type !== type) throw new Error(`Expected ${type}, got ${JSON.stringify(reply)}`);
  return reply as Extract<WorkerReply, { type: T }>;
}

async function open(toolkits: boolean): Promise<WorkerSession> {
  const s = new WorkerSession();
  const bytes = await syntheticTwxBytes({ toolkits });
  await ask(s, { type: 'load', bytes: bytes.slice().buffer, name: 'synthetic.twx' }, 'loaded');
  return s;
}

describe('WorkerSession: one read for Raw XML and the model', () => {
  it('reads the text and the model from the same bytes', async () => {
    const s = new WorkerSession();
    const bytes = await syntheticTwxBytes({ toolkits: true });
    const { summary } = await ask(s, { type: 'load', bytes: bytes.slice().buffer, name: 'synthetic.twx' }, 'loaded');
    expect(summary.identity).toMatchObject({ projectId: '2066.syn', branchId: '2063.syn' });
    expect(summary.toolkits).toBe(2);
    expect(summary.model).toMatchObject({ processes: 1, services: 3, dataTypes: 0, toolkits: 2 });
    expect(summary.ms).toBeGreaterThanOrEqual(summary.rawMs);
    // Raw XML search and the XML of a file still work.
    const raw = await ask(s, { type: 'search', query: 'Review Order', options: { matchCase: false, wholeWord: false } }, 'searched');
    expect(raw.result.files.length).toBeGreaterThan(0);
    expect((await ask(s, { type: 'file', path: raw.result.files[0].path }, 'file')).text).toContain('Review Order');
  });

  it('keeps Raw XML search for an export the model cannot take, and says why the rest is missing', async () => {
    const s = new WorkerSession();
    const bytes = await syntheticTwxBytes();
    // Without its BPD the model has no process to show.
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(bytes);
    zip.remove('objects/25.00000000-0000-4000-8000-000000000001.xml');
    const noBpd = await zip.generateAsync({ type: 'uint8array' });
    const { summary } = await ask(s, { type: 'load', bytes: noBpd.slice().buffer, name: 'services.twx' }, 'loaded');
    expect(summary.model.unavailable).toMatch(/business process definition/);
    expect((await ask(s, { type: 'search', query: 'Price', options: { matchCase: false, wholeWord: false } }, 'searched')).result.shown).toBeGreaterThan(0);
    const failed = await ask(s, { type: 'keywordSearch', query: 'Price', includeToolkits: false }, 'failed');
    expect(failed.message).toMatch(/^Keyword search and the Explorer are not available for this file: /);
    expect((await ask(s, { type: 'treeRoots', tree: 'contents' }, 'failed')).message).toMatch(/not available/);
  });

  it('answers nothing but "failed" before a file is open', async () => {
    const s = new WorkerSession();
    expect((await ask(s, { type: 'keywordSearch', query: 'order', includeToolkits: false }, 'failed')).message).toBe('No file is open.');
    expect((await ask(s, { type: 'search', query: 'order', options: { matchCase: false, wholeWord: false } }, 'failed')).message).toBe('No file is open.');
  });
});

describe('WorkerSession: keyword search', () => {
  let s: WorkerSession;
  beforeAll(async () => {
    s = await open(true);
  });

  it('searches the model as Lanescope does: names, calls, mappings, grouped by object', async () => {
    const { result } = await ask(s, { type: 'keywordSearch', query: 'price', includeToolkits: false }, 'keywordSearched');
    expect(result.tooShort).toBe(false);
    const names = result.objects.map((o) => `${o.object.label}: ${o.object.name}`);
    expect(names).toContain('Process: Synthetic Order');
    expect(names).toContain('Service flow: Price Order');
    const review = result.objects.find((o) => o.object.id === PROCESS)!.groups.find((g) => g.group.name === 'Review Order')!;
    expect(review.hits.map((h) => h.label)).toContain('Calls');
    expect(review.hits.find((h) => h.label === 'Calls')!.match).toBe('Price');
    expect(result.toolkitsNotSearched).toBe(true);
    expect((await ask(s, { type: 'keywordSearch', query: 'p', includeToolkits: false }, 'keywordSearched')).result.tooShort).toBe(true);
  });

  it('searches the toolkits with Include toolkits, building their index once', async () => {
    const off = await ask(s, { type: 'keywordSearch', query: 'notice', includeToolkits: false }, 'keywordSearched');
    expect(off.result.objects).toEqual([]);
    const on = await ask(s, { type: 'keywordSearch', query: 'notice', includeToolkits: true }, 'keywordSearched');
    expect(on.indexMs).toBeTypeOf('number');
    expect(on.result.toolkitsNotSearched).toBe(false);
    expect(on.result.objects.map((o) => [o.object.name, o.object.toolkit])).toEqual([
      ['Escalate Order', 'SYNKIT'],
      ['Format Notice', 'SYNKIT'],
      ['Send Notice', 'SYNKIT'],
    ]);
    const again = await ask(s, { type: 'keywordSearch', query: 'notice', includeToolkits: true }, 'keywordSearched');
    expect(again.indexMs).toBeUndefined();
  });
});

describe('WorkerSession: Callers, Details and Show XML', () => {
  let s: WorkerSession;
  beforeAll(async () => {
    s = await open(true);
  });

  it('lists the callers of a service, and of a toolkit service in the app', async () => {
    const { callers } = await ask(s, { type: 'callers', ref: { kind: 'service', id: PRICE_ORDER } }, 'callers');
    expect(callers.map((c) => [c.via, c.ownerName, c.name, c.nodeId])).toEqual([['process', 'Synthetic Order', 'Review Order', 'node_review']]);
    const toolkit = await ask(s, { type: 'callers', ref: { kind: 'service', id: SEND_NOTICE } }, 'callers');
    expect(toolkit.callers.map((c) => c.ownerName)).toContain('Notify Customer');
  });

  it('details an element: kind, name, object, fields with the query marked', async () => {
    const { details } = await ask(s, { type: 'details', ref: REVIEW, query: 'price' }, 'details');
    expect(details).toMatchObject({ kind: 'Task', name: 'Review Order', object: { kind: 'process', label: 'Process', name: 'Synthetic Order' }, isObject: false, where: [], xml: true });
    const calls = details!.fields.find((f) => f.label === 'Calls')!;
    expect(calls).toMatchObject({ category: 'call', text: 'Price Order', matches: [[0, 5]] });
    expect(details!.fields.find((f) => f.label === 'Input mapping')).toMatchObject({ category: 'mapping', matches: [] });
  });

  it('details an object: its callers, what calls it, a toolkit object with its toolkit', async () => {
    const price = (await ask(s, { type: 'details', ref: { kind: 'service', id: PRICE_ORDER } }, 'details')).details!;
    expect(price).toMatchObject({ kind: 'Service flow', name: 'Price Order', isObject: true, callerCount: 1, calledBy: 'called by Synthetic Order' });
    const send = (await ask(s, { type: 'details', ref: { kind: 'service', id: SEND_NOTICE } }, 'details')).details!;
    expect(send).toMatchObject({ name: 'Send Notice', object: { toolkit: 'SYNKIT' }, xml: true });
    expect((await ask(s, { type: 'details', ref: { kind: 'service', id: '1.nothing' } }, 'details')).details).toBeUndefined();
  });

  it('opens the XML of an element at the line of its id, and an object at the top of its file', async () => {
    const xml = await ask(s, { type: 'showXml', ref: REVIEW }, 'xml');
    expect(xml.target?.info).toEqual({ path: 'objects/25.00000000-0000-4000-8000-000000000001.xml', title: 'Synthetic Order', kind: 'Process' });
    const line = xml.text!.split('\n')[xml.target!.line - 1];
    // The model's "node_review" is "node:review" in the file.
    expect(line.slice(xml.target!.column, xml.target!.column + xml.target!.length)).toBe('node:review');
    const object = await ask(s, { type: 'showXml', ref: { kind: 'service', id: SEND_NOTICE } }, 'xml');
    expect(object.target).toMatchObject({ info: { path: `${KIT}!/objects/1.00000000-0000-4000-8000-0000000000a1.xml`, toolkit: 'Synthetic Kit' }, line: 0 });
    expect((await ask(s, { type: 'showXml', ref: { kind: 'service', id: '1.nothing' } }, 'xml')).target).toBeUndefined();
  });
});

describe('WorkerSession: Explorer trees', () => {
  let s: WorkerSession;
  beforeAll(async () => {
    s = await open(true);
  });
  const children = async (tree: 'contents' | 'calls' | 'calledBy', node: TreeNode) => (await ask(s, { type: 'treeChildren', tree, node: node.id }, 'tree')).nodes;

  it('Contents: the file, its groups and "Toolkits", opened on demand', async () => {
    const [root] = (await ask(s, { type: 'treeRoots', tree: 'contents' }, 'tree')).nodes;
    expect(root).toMatchObject({ label: 'synthetic.twx', icon: 'file', expandable: true, expanded: true });
    const groups = await children('contents', root);
    expect(groups.map((g) => [g.label, g.description])).toEqual([['Processes', '1'], ['Services', '3'], ['Toolkits', '2']]);
    const [process] = await children('contents', groups[0]);
    expect(process).toMatchObject({ label: 'Synthetic Order', ref: { kind: 'process', id: PROCESS } });
    const nodes = await children('contents', process);
    expect(nodes.find((n) => n.label === 'Review Order')?.ref).toEqual(REVIEW);
    const toolkits = await children('contents', groups[2]);
    expect(toolkits.map((t) => t.label)).toEqual(['Synthetic Kit (SYNKIT)', 'Synthetic Base (SYNBASE)']);
    const kitGroups = await children('contents', toolkits[0]);
    const kitProcesses = await children('contents', kitGroups.find((g) => g.label === 'Processes')!);
    // A toolkit's BPD: Details finds it although the tree opens it as a service.
    const escalate = (await ask(s, { type: 'details', ref: kitProcesses[0].ref! }, 'details')).details!;
    expect(escalate).toMatchObject({ name: 'Escalate Order', object: { kind: 'process', toolkit: 'SYNKIT' } });
  });

  it('Calls and Called by, with toolkit callees and cycles as core makes them', async () => {
    const calls = (await ask(s, { type: 'treeRoots', tree: 'calls' }, 'tree')).nodes;
    expect(calls.map((n) => n.label)).toEqual(['Synthetic Order', 'Not called']);
    const [price] = await children('calls', calls[0]);
    expect(price).toMatchObject({ label: 'Price Order', description: 'via Review Order', ref: REVIEW });
    const calledBy = (await ask(s, { type: 'treeRoots', tree: 'calledBy' }, 'tree')).nodes;
    const toolkitRoot = calledBy.find((n) => n.icon === 'toolkit')!;
    expect(toolkitRoot).toMatchObject({ label: 'Send Notice', description: '(toolkit SYNKIT)', ref: { kind: 'service', id: SEND_NOTICE } });
    expect((await children('calledBy', toolkitRoot)).map((n) => n.label)).toEqual(['Notify Customer']);
    expect(await children('calledBy', { id: 'no/such/item' } as TreeNode)).toEqual([]);
  });

  it('names the item of an Explorer entry without a target by its id', () => {
    expect(refOfItem({ id: 'contents/s/1.x' })).toEqual({ kind: 'service', id: '1.x' });
    expect(refOfItem({ id: 'contents/p/p1' })).toEqual({ kind: 'process', id: 'p1' });
    expect(refOfItem({ id: 'calls/calledBy/service:1.x|n1>process:p1' })).toEqual({ kind: 'process', id: 'p1' });
    expect(refOfItem({ id: `calls/calledBy/toolkit/${KIT}#25.y` })).toEqual({ kind: 'process', id: `${KIT}#25.y` });
    expect(refOfItem({ id: 'contents/processes' })).toBeUndefined();
    expect(refOfItem({ id: 'calls/notCalled' })).toBeUndefined();
  });
});
