// The data of a report (buildReportData) on twx-diff's synthetic pair and on
// the pair with sub-processes (./pairs): which objects are listed and drawn,
// the ids each side marks, the calls that link to other objects, the levels
// of sub-processes, the texts taken from twx-diff, and the size limit.

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NOTIFY_SERVICE_ID, PARCEL_BO_ID, PRICE_SERVICE_ID, RETURN_TASK_SERVICE_ID, ROUTE_SERVICE_ID, SCORE_SERVICE_ID, syntheticPair, TRACK_BPD_ID } from 'twx-diff/testing';
import { BPD_ID } from 'twx-kit/testing';
import { buildReportData, dataBytes, fitToSize, utf8Length, VERSION, type DiagramLevel, type ReportData, type ReportObject } from '../src/index';
import { CHECK_STOCK_ID, HOSTILE_NAME, subProcessPair } from './pairs';

const NOW = new Date('2026-12-06T10:00:00Z');
let data: ReportData;
let sub: ReportData;

const object = (d: ReportData, key: string): ReportObject => {
  const o = d.objects.find((x) => x.key === key);
  if (!o) throw new Error(`no object ${key}`);
  return o;
};
const level = (o: ReportObject, side: 'head' | 'base', id = ''): DiagramLevel => {
  const l = o.diagrams?.[side]?.levels.find((x) => x.id === id);
  if (!l) throw new Error(`no ${side} level "${id}" of ${o.key}`);
  return l;
};
/** "twxId:mark" of the marked elements of a level, sorted. */
const marks = (l: DiagramLevel) =>
  Object.values(l.elements)
    .filter((e) => e.mark)
    .map((e) => `${e.twxId}:${e.mark}`)
    .sort();

beforeAll(async () => {
  const pair = await syntheticPair();
  data = await buildReportData(pair.base, pair.head, { baseName: '/some/folder/App - 1.0.twx', headName: 'App - 1.1.twx', now: NOW });
  const s = await subProcessPair();
  sub = await buildReportData(s.base, s.head, { now: NOW });
}, 60_000);

describe('the report data of the synthetic pair', () => {
  it('names the app, the exports (file names only), the generator and the time', () => {
    expect(data.reportVersion).toBe(1);
    expect(data.generator).toEqual({ name: 'twx-diff-report', version: VERSION, twxDiffVersion: '0.0.0', generatedAt: '2026-12-06T10:00:00.000Z' });
    expect(data.app).toMatchObject({ name: 'Synthetic App', shortName: 'SYN', status: 'changed', snapshots: '1.0' });
    expect(data.app.base?.fileName).toBe('App - 1.0.twx');
    expect(data.app.head?.fileName).toBe('App - 1.1.twx');
    expect(JSON.stringify(data)).not.toContain('/some/folder');
    expect(data.notes).toEqual([]);
  });

  it("takes the summary table and the toolkit lines from twx-diff's renderers", () => {
    expect(data.summary.rows.map((r) => r.label)).toEqual(['Processes', 'Services', 'Activities', 'Flows', 'Scripts', 'Mappings', 'Variables', 'Business objects', 'Other objects', 'Toolkits']);
    expect(data.summary.rows[0]).toEqual({ label: 'Processes', added: 0, removed: 0, changed: 1 });
    expect(data.summary.toolkits).toEqual([{ status: 'changed', text: 'Synthetic Kit (SYNKIT): 1.0 → 1.1', direct: true }]);
    expect(data.summary.countsNote).toMatch(/^Activities, flows and variables count/);
  });

  it('lists the changed objects by group, the hidden ones marked, and the toolkit', () => {
    expect(data.objects.map((o) => `${o.group}:${o.label}:${o.hiddenBy ?? o.status}`)).toEqual([
      'processes:Synthetic Order:changed',
      'processes:Track Shipment:layoutOnly',
      expect.stringMatching(/^services:.*:regenerated$/),
      expect.stringMatching(/^services:Unnamed client-side human service .*:changed$/),
      'services:Notify Customer:removed',
      'services:Price Order:changed',
      'services:Route Shipment:changed',
      'services:Score Order:added',
      'businessObjects:Parcel:changed',
      'epvs:Shipping Settings:changed',
      'environmentVariables:Environment Variables:changed',
      'toolkits:Synthetic Kit (SYNKIT):changed',
    ]);
    expect(object(data, RETURN_TASK_SERVICE_ID).hiddenBy).toBe('regenerated');
    expect(object(data, TRACK_BPD_ID).hiddenBy).toBe('layoutOnly');
    expect(object(data, 'toolkit:2066.synkit').toolkitChange).toMatchObject({ baseSnapshot: '1.0', headSnapshot: '1.1', direct: true });
  });

  it('draws processes and services: both sides when changed, one side when added or removed, none for other objects', () => {
    const sides = (key: string) => Object.keys(object(data, key).diagrams ?? {}).sort();
    expect(sides(BPD_ID)).toEqual(['base', 'head']);
    expect(sides(PRICE_SERVICE_ID)).toEqual(['base', 'head']);
    expect(sides(SCORE_SERVICE_ID)).toEqual(['head']);
    expect(sides(NOTIFY_SERVICE_ID)).toEqual(['base']);
    expect(object(data, PARCEL_BO_ID).diagrams).toBeUndefined();
    // Every level's XML is in the data, as BPMN with diagram interchange.
    for (const o of data.objects) {
      for (const side of ['head', 'base'] as const) {
        for (const l of o.diagrams?.[side]?.levels ?? []) expect(data.diagrams[l.xml]).toMatch(/^<\?xml[\s\S]*<bpmndi:BPMNDiagram/);
      }
    }
  });

  it("marks what the head added and changed, and what the base removed and changed (by twx-diff's ids)", () => {
    const order = object(data, BPD_ID);
    expect(marks(level(order, 'head'))).toEqual(['flow:score-in:added', 'flow:score-out:added', 'node:approval:changed', 'node:done:changed', 'node:review:changed', 'node:score:added']);
    expect(marks(level(order, 'base'))).toEqual(['flow:rejected:removed', 'node:done:changed', 'node:gateway:changed', 'node:rejected:removed', 'node:review:changed']);
    // A changed script marks the step that holds it.
    expect(marks(level(object(data, PRICE_SERVICE_ID), 'head'))).toHaveLength(1);
    // An added or removed object is new or gone as a whole: nothing marked.
    expect(marks(level(object(data, SCORE_SERVICE_ID), 'head'))).toEqual([]);
    expect(marks(level(object(data, NOTIFY_SERVICE_ID), 'base'))).toEqual([]);
    // Diagram ids are XML-safe; the export's id is kept beside them.
    const review = Object.entries(level(order, 'head').elements).find(([, e]) => e.twxId === 'node:review')!;
    expect(review[0]).toMatch(/^[A-Za-z_][\w.-]*$/);
  });

  it('links a call to the object it calls when the report lists it, on each side', () => {
    const calls = (l: DiagramLevel) => Object.values(l.elements).filter((e) => e.calls).map((e) => `${e.twxId}→${e.calls!.name}:${e.calls!.key ?? '-'}`).sort();
    expect(calls(level(object(data, BPD_ID), 'head'))).toEqual([`node:review→Route Shipment:${ROUTE_SERVICE_ID}`, `node:score→Score Order:${SCORE_SERVICE_ID}`]);
    expect(calls(level(object(data, BPD_ID), 'base'))).toEqual([`node:review→Price Order:${PRICE_SERVICE_ID}`]);
    // An unchanged callee is not in the report: named, not linked.
    expect(calls(level(object(data, TRACK_BPD_ID), 'head'))).toContain('track:approve→Edit Shipment:-');
  });

  it("keeps twx-diff's result of each object and the locations its renderers show", () => {
    const price = object(data, PRICE_SERVICE_ID);
    expect(price.diff?.scripts[0]).toMatchObject({ status: 'changed', linesAdded: 2, linesRemoved: 1 });
    expect(price.scriptWhere).toEqual(['Price Order › Compute Total › script']);
    expect(price.diff?.scripts[0].after).toBe('var rate = 1.25;\ntw.local.total = tw.local.amount * rate;');
  });
});

describe('the report data of the pair with sub-processes', () => {
  it('draws each sub-process as a level of its own, with its parent', () => {
    const order = object(sub, BPD_ID);
    const levels = order.diagrams!.head!.levels.map((l) => `${l.id}<${l.parent ?? ''}:${l.name}:${l.kind}`);
    expect(levels).toEqual([
      '<:' + HOSTILE_NAME + ':Process',
      `sub:${CHECK_STOCK_ID}<:Check Stock:Sub-process`,
      'sub:node:reserve<sub:' + CHECK_STOCK_ID + ':Reserve Stock:Sub-process',
      expect.stringMatching(/^sub:.*<:On Error:Event sub-process$/),
    ]);
    // Reserve Items has no positions: laid out by ELK (in this thread).
    expect(sub.diagrams[level(order, 'head', 'sub:node:reserve').xml]).toContain('Reserve Start');
  });

  it('marks the changes inside a sub-process, and the sub-process that holds them "inside"', () => {
    const order = object(sub, BPD_ID);
    expect(marks(level(order, 'head', `sub:${CHECK_STOCK_ID}`))).toEqual(['node:count:changed', 'node:reserve:changed']);
    expect(marks(level(order, 'head'))).toEqual([`${CHECK_STOCK_ID}:inside`]);
    const check = Object.values(level(order, 'head').elements).find((e) => e.twxId === CHECK_STOCK_ID)!;
    expect(check.opens).toBe(`sub:${CHECK_STOCK_ID}`);
    expect(object(sub, BPD_ID).label).toBe(HOSTILE_NAME);
  });
});

describe('the size limit', () => {
  const copy = (d: ReportData): ReportData => JSON.parse(JSON.stringify(d)) as ReportData;

  it('counts UTF-8 bytes', () => {
    expect(utf8Length('aé€😀')).toBe(1 + 2 + 3 + 4);
  });

  it('leaves out the diagrams of hidden objects first, then the largest diagrams, then script texts, then objects, with a note each', () => {
    const full = dataBytes(data);
    const hiddenXml = data.objects.filter((o) => o.hiddenBy).flatMap((o) => [...(o.diagrams?.head?.levels ?? []), ...(o.diagrams?.base?.levels ?? [])]).reduce((n, l) => n + data.diagrams[l.xml].length, 0);
    // Just over: only the hidden objects lose their diagrams.
    const first = fitToSize(copy(data), full + 1536 * 1024 - Math.floor(hiddenXml / 2));
    expect(first.notes).toHaveLength(1);
    expect(first.notes[0]).toMatch(/^Diagrams of 2 unchanged object\(s\)/);
    expect(object(first, TRACK_BPD_ID).diagrams?.head).toBeUndefined();
    expect(object(first, TRACK_BPD_ID).diagrams?.omitted?.head).toMatch(/only changed objects keep their diagrams/);
    expect(object(first, BPD_ID).diagrams?.head).toBeDefined();
    // Far too small: everything goes in turn.
    const last = fitToSize(copy(data), 1536 * 1024 + 6000);
    expect(last.notes.map((n) => n.split(':')[0])).toEqual([
      'Diagrams of 2 unchanged object(s) (layout only, regenerated) left out',
      'Diagrams of 6 changed object(s) left out, largest first',
      expect.stringMatching(/^Whole texts of \d+ script\(s\) left out/),
      expect.stringMatching(/^\d+ object\(s\) at the end of the list left out/),
    ]);
    expect(Object.keys(last.diagrams)).toEqual([]);
    expect(dataBytes(last)).toBeLessThanOrEqual(6000);
    expect(last.objects.length).toBeGreaterThan(0);
  });
});

describe('the package', () => {
  it('names the version of package.json', () => {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});
