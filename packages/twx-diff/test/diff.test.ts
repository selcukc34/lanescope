// The comparison on the synthetic pair (./syntheticPair): one test per edit
// of the head, the matching passes, the versionId shortcut, toolkit
// contents, and the whole result as a JSON snapshot.

import { beforeAll, describe, expect, it } from 'vitest';
import { openTwx } from 'twx-kit/core';
import { diffApps, diffExportSets, diffTwx, type AppDiff, type ObjectDiff, type TwxDiffResult } from '../src/index';
import {
  BPD_ID,
  DISCOUNT_SERVICE_ID,
  ENV_SET_ID,
  NOTIFY_SERVICE_ID,
  ORPHAN_TASK_SERVICE_ID,
  PARCEL_BO_ID,
  PRICE_SERVICE_ID,
  RETURN_TASK_SERVICE_ID,
  ROUTE_SERVICE_ID,
  SCORE_SERVICE_ID,
  SHIPPING_EPV_ID,
  syntheticPair,
  TRACK_BPD_ID,
  type SyntheticPair,
} from './syntheticPair';

let pair: SyntheticPair;
let result: TwxDiffResult;
let app: AppDiff;

beforeAll(async () => {
  pair = await syntheticPair();
  result = await diffTwx(pair.base, pair.head, { baseName: '/home/someone/exports/App - 1.0.twx', headName: 'C:\\exports\\App - 1.1.twx' });
  app = result.apps[0];
});

const object = (id: string): ObjectDiff => {
  const found = app.objects.find((o) => o.id === id);
  if (!found) throw new Error(`no object ${id}`);
  return found;
};

describe('the synthetic pair', () => {
  it('is one app with changes; the headers name the files, not their paths', () => {
    expect(result.schemaVersion).toBe(1);
    expect(result.hasChanges).toBe(true);
    expect(result.apps).toHaveLength(1);
    expect(app).toMatchObject({ name: 'Synthetic App', shortName: 'SYN', status: 'changed', isToolkit: false });
    expect(app.base?.fileName).toBe('App - 1.0.twx');
    expect(app.head?.fileName).toBe('App - 1.1.twx');
    const json = JSON.stringify(result);
    expect(json).not.toContain('/home/someone');
    expect(json).not.toContain('C:\\\\exports');
  });

  it('a new service with a script, called by a new activity', () => {
    const score = object(SCORE_SERVICE_ID);
    expect(score).toMatchObject({ status: 'added', kind: 'service', serviceType: 'serviceFlow', name: 'Score Order' });
    expect(score.summary).toMatchObject({ inputs: ['amount: Decimal'], activities: 1, activityNames: ['Compute Score'], scripts: 1, scriptLines: 4 });
    expect(score.scripts).toHaveLength(1);
    expect(score.scripts[0]).toMatchObject({ status: 'added', location: ['Score Order', 'Compute Score', 'script'], linesAdded: 4, linesRemoved: 0 });
    expect(score.scripts[0].after).toContain('score = 5;');
    expect(score.callers.map((c) => c.location.join(' › '))).toEqual(['Synthetic Order › Score']);
    const activity = object(BPD_ID).elements.find((e) => e.name === 'Score');
    expect(activity).toMatchObject({ element: 'node', status: 'added', type: 'Service task', calls: { id: SCORE_SERVICE_ID, name: 'Score Order', scope: 'app' } });
  });

  it('an activity that calls another service', () => {
    const review = object(BPD_ID).elements.find((e) => e.name === 'Review Order');
    expect(review?.status).toBe('changed');
    expect(review?.changes).toEqual([{ field: 'Called', before: 'Price Order', after: 'Route Shipment' }]);
    expect(review?.calls).toMatchObject({ id: ROUTE_SERVICE_ID });
  });

  it('a removed service, with what it held and who called it', () => {
    const notify = object(NOTIFY_SERVICE_ID);
    expect(notify).toMatchObject({ status: 'removed', name: 'Notify Customer' });
    expect(notify.summary?.activityNames).toEqual(['Send', 'Lost']);
    expect(notify.summary?.calls).toContain('Send Notice');
    expect(notify.callers).toEqual([]);
  });

  it('nodes: added, removed, renamed with the same id, paired by name with another id, moved', () => {
    const bpd = object(BPD_ID);
    const lines = bpd.elements.map((e) => `${e.status} ${e.element} ${e.name}${e.previousName ? ` (was ${e.previousName})` : ''}`);
    expect(lines).toEqual([
      'changed node Review Order',
      'added node Score',
      'changed node Approved?',
      'changed node Completed (was Done)',
      'removed node Rejected',
      'added flow Review Order → Score',
      'added flow Score → Approved?',
      'removed flow no',
    ]);
    const gateway = bpd.elements.find((e) => e.name === 'Approved?');
    expect(gateway).toMatchObject({ id: 'node:approval', baseId: 'node:gateway', matchedBy: 'name', changes: [{ field: 'Default flow', before: 'no' }] });
    expect(bpd.layoutOnlyElements).toBe(1);
    expect(bpd.layoutElements).toEqual([{ element: 'node', id: 'node:start', name: 'Start' }]);
    // byName: "Approved?" and the three elements of the regenerated UI.
    expect(app.matching.elements).toEqual({ byId: 33, byName: 4, byNeighbors: 0 });
  });

  it('a changed script, with its hunks', () => {
    const price = object(PRICE_SERVICE_ID);
    expect(price.status).toBe('changed');
    expect(price.scripts).toHaveLength(1);
    const s = price.scripts[0];
    expect(s).toMatchObject({ status: 'changed', scriptKind: 'server', location: ['Price Order', 'Compute Total', 'script'], linesAdded: 2, linesRemoved: 1 });
    expect(s.hunks).toEqual([
      {
        baseStart: 1,
        baseLines: 1,
        headStart: 1,
        headLines: 2,
        lines: [
          { op: 'removed', text: 'tw.local.total = tw.local.amount * 1.2;' },
          { op: 'added', text: 'var rate = 1.25;' },
          { op: 'added', text: 'tw.local.total = tw.local.amount * rate;' },
        ],
      },
    ]);
    expect(price.elements[0].changes).toEqual([{ field: 'Script', note: 'changed (+2 −1 lines)' }]);
  });

  it('a changed mapping, by parameter name', () => {
    const route = object(ROUTE_SERVICE_ID);
    expect(route.mappings).toEqual([
      { location: ['Route Shipment', 'Call Price'], objectId: ROUTE_SERVICE_ID, holderId: 'route:call', direction: 'input', parameter: 'amount', status: 'changed', before: '""10""', after: '""20""' },
    ]);
    expect(route.callers.map((c) => `${c.via}: ${c.location.join(' › ')}`)).toEqual([
      'uca: Nightly Check',
      'uca: On Carrier Update',
      'call: Synthetic Order › Review Order',
      'call: Track Shipment › Rate Parcels',
    ]);
  });

  it('a field added to a business object; EPV and environment variable defaults', () => {
    expect(object(PARCEL_BO_ID).items).toEqual([{ group: 'field', status: 'added', name: 'insured', detail: 'Boolean', changes: [] }]);
    expect(object(SHIPPING_EPV_ID).items).toEqual([{ group: 'epvVariable', status: 'changed', name: 'maxParcels', changes: [{ field: 'Default', before: '10', after: '12' }] }]);
    expect(object(ENV_SET_ID).items.map((i) => [i.name, i.changes])).toEqual([
      ['CARRIER_URL', [{ field: 'Value (2093.3)', before: 'https://example.com', after: 'https://www.example.com' }]],
      ['RETRIES', [{ field: 'Default', before: '3', after: '5' }]],
    ]);
  });

  it('layout only: unchanged, counted', () => {
    expect(object(TRACK_BPD_ID)).toMatchObject({ status: 'unchanged', layoutOnly: true, versionIdChanged: true, layoutOnlyElements: 1 });
    expect(app.counts.objects.layoutOnly).toBe(1);
  });

  it('only the versionId changed: read, unchanged, counted, not reported', () => {
    expect(object(DISCOUNT_SERVICE_ID)).toMatchObject({ status: 'unchanged', versionIdChanged: true });
    expect(object(DISCOUNT_SERVICE_ID).layoutOnly).toBeUndefined();
    expect(app.counts.objects).toMatchObject({ versionIdOnly: 1, skippedByVersionId: 8, unchanged: 11, added: 1, removed: 1, changed: 7 });
  });

  it('a generated object whose ids BAW generated again: unchanged, counted as regenerated', () => {
    const ui = object(RETURN_TASK_SERVICE_ID);
    expect(ui).toMatchObject({ status: 'unchanged', regenerated: true, versionIdChanged: true, changes: [], elements: [] });
    expect(app.counts.objects).toMatchObject({ regenerated: 1, layoutOnly: 1 });
  });

  it('a generated object with a real change: changed, compared element by element', () => {
    const orphan = object(ORPHAN_TASK_SERVICE_ID);
    expect(orphan.status).toBe('changed');
    expect(orphan.regenerated).toBeUndefined();
    expect(orphan.name).toBe(ORPHAN_TASK_SERVICE_ID);
    expect(orphan.elements.map((e) => `${e.status} ${e.name} (was ${e.previousName})`)).toEqual(['changed Review (was Coach)']);
  });

  it('a toolkit snapshot changed', () => {
    expect(app.toolkits).toEqual([{ key: '2066.synkit', name: 'Synthetic Kit', shortName: 'SYNKIT', status: 'changed', direct: true, baseSnapshot: '1.0', headSnapshot: '1.1' }]);
    expect(app.counts.toolkits).toEqual({ added: 0, removed: 0, changed: 1 });
  });

  it('counts each category', () => {
    const c = app.counts;
    expect([c.processes, c.services, c.activities, c.flows, c.scripts, c.mappings, c.businessObjects, c.otherObjects]).toEqual([
      { added: 0, removed: 0, changed: 1 },
      { added: 1, removed: 1, changed: 3 },
      { added: 1, removed: 1, changed: 6 },
      { added: 2, removed: 1, changed: 0 },
      { added: 1, removed: 0, changed: 1 },
      { added: 1, removed: 0, changed: 1 },
      { added: 0, removed: 0, changed: 1 },
      { added: 0, removed: 0, changed: 2 },
    ]);
    expect(app.matching.objects).toEqual({ byId: 18, byName: 0 });
  });

  it('is stable: the whole result', async () => {
    await expect(`${JSON.stringify(result, null, 2)}\n`).toMatchFileSnapshot('__snapshots__/synthetic-pair.json');
  });
});

describe('options', () => {
  it('the versionId shortcut changes nothing but what is read', async () => {
    const slow = await diffTwx(pair.base, pair.head, { baseName: 'App - 1.0.twx', headName: 'App - 1.1.twx', useVersionIds: false });
    // Unchanged objects read without the shortcut say more (their service type, a digest); the rest is the same.
    const reported = (r: TwxDiffResult) => {
      const a = r.apps[0];
      const objects = { ...a.counts.objects, skippedByVersionId: 0, versionIdOnly: 0 };
      return { objects: a.objects.filter((o) => o.status !== 'unchanged'), toolkits: a.toolkits, counts: { ...a.counts, objects }, byName: a.matching.elements.byName };
    };
    expect(reported(slow)).toEqual(reported(result));
    expect(slow.apps[0].counts.objects.skippedByVersionId).toBe(0);
  });

  it('includeToolkitContents compares the objects of a toolkit whose snapshot changed', async () => {
    const r = await diffTwx(pair.base, pair.head, { includeToolkitContents: true });
    const kit = r.apps[0].toolkits[0];
    expect(kit.contents?.objects.filter((o) => o.status !== 'unchanged').map((o) => [o.name, o.status, o.elements.map((e) => `${e.name} (was ${e.previousName})`)])).toEqual([
      ['Send Notice', 'changed', ['Format Text (was Format)']],
    ]);
    expect(kit.contents?.objects.find((o) => o.name === 'Send Notice')?.callers.map((c) => c.location.join(' › '))).toEqual(['Escalate Order › Notify']);
  });
});

describe('no differences', () => {
  it('an export against itself', async () => {
    const r = await diffTwx(pair.head, pair.head);
    expect(r.hasChanges).toBe(false);
    expect(r.apps[0].status).toBe('unchanged');
    expect(r.apps[0].objects.every((o) => o.status === 'unchanged')).toBe(true);
    expect(r.apps[0].counts.objects.skippedByVersionId).toBe(r.apps[0].objects.length);
    expect(r.apps[0].toolkits).toEqual([]);
  });

  it('an export against itself without the shortcut: every object read, none changed', async () => {
    const r = await diffTwx(pair.base, pair.base, { useVersionIds: false });
    expect(r.hasChanges).toBe(false);
    expect(r.apps[0].matching.elements.byName + r.apps[0].matching.elements.byNeighbors).toBe(0);
  });
});

describe('apps only one side holds', () => {
  it('an added app lists every object as added', async () => {
    const head = await openTwx(pair.head, { path: 'App.twx' });
    const r = await diffExportSets([], [{ fileName: 'App.twx', file: head }]);
    expect(r.apps[0].status).toBe('added');
    expect(r.apps[0].objects.every((o) => o.status === 'added')).toBe(true);
    expect(r.apps[0].base).toBeUndefined();
  });

  it('diffApps with no base is a removed app when only the base is given', async () => {
    const base = await openTwx(pair.base, { path: 'App.twx' });
    const a = await diffApps({ fileName: 'App.twx', file: base }, undefined);
    expect(a.status).toBe('removed');
    expect(a.objects.every((o) => o.status === 'removed')).toBe(true);
  });
});
