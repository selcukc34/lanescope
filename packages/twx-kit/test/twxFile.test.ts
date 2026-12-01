// openTwx: the archive index at once, objects on demand and cached, readAll,
// and the mapping helpers over the raw model.

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { isLiteralMapping, withNotMapped } from '../src/activities';
import type { TwxMapping } from '../src/model';
import {
  BPD_ID,
  CARRIER_SERVICE_ID,
  CARRIER_UCA_ID,
  CLERKS_ID,
  DISCOUNT_SERVICE_ID,
  EDIT_SERVICE_ID,
  ENV_SET_ID,
  NIGHTLY_UCA_ID,
  PARCEL_BO_ID,
  PRICE_SERVICE_ID,
  ROUTE_SERVICE_ID,
  SHIPPING_EPV_ID,
  TRACK_BPD_ID,
  syntheticTwx,
  syntheticTwxBytes,
} from '../src/testing/syntheticTwx';
import { openTwx } from '../src/twxFile';

describe('openTwx', () => {
  it('reads the archive index at once', async () => {
    const twx = await syntheticTwx();
    expect(twx.archive.path).toBe('synthetic.twx');
    expect(twx.archive.package?.project).toMatchObject({ name: 'Synthetic App', shortName: 'SYN' });
    expect(twx.archive.objects.map((o) => [o.id, o.name, o.kind, o.inArchive])).toEqual([
      [BPD_ID, 'Synthetic Order', 'bpd', true],
      [PRICE_SERVICE_ID, 'Price Order', 'service', true],
      [DISCOUNT_SERVICE_ID, 'Apply Discount', 'service', true],
    ]);
    expect(twx.issues).toEqual([]);
  });

  it('reads an object on first use and caches it', async () => {
    const twx = await syntheticTwx();
    const first = await twx.readObject(PRICE_SERVICE_ID);
    expect(first?.kind).toBe('service');
    expect(await twx.readObject(`${PRICE_SERVICE_ID}`)).toBe(first);
    expect(twx.readObjectNow(PRICE_SERVICE_ID)).toBe(first);
    expect(await twx.readObject('1.missing')).toBeUndefined();
  });

  it('reads an object without the element of its kind as an unknown object; its XML only on request', async () => {
    const zip = await JSZip.loadAsync(await syntheticTwxBytes());
    zip.file(`objects/${BPD_ID}.xml`, '<teamworks><future name="Synthetic Order"/></teamworks>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const twx = await openTwx(bytes);
    expect(await twx.readObject(BPD_ID)).toEqual({ kind: 'unknown', id: BPD_ID, name: 'Synthetic Order', objectKind: 'bpd', element: 'future' });
    const withRaw = await openTwx(bytes, { keepRaw: true });
    const bpd = await withRaw.readObject(BPD_ID);
    expect(bpd?.kind === 'unknown' && bpd.raw?.name).toBe('future');
    expect(withRaw.archive.path).toBe('memory.twx');
  });

  it('reads every object with readAll, in index order; the result is plain JSON', async () => {
    const twx = await syntheticTwx({ extended: true });
    const all = await twx.readAll();
    expect(all.map((o) => [o.id, o.kind])).toEqual([
      [BPD_ID, 'bpd'],
      [PRICE_SERVICE_ID, 'service'],
      [DISCOUNT_SERVICE_ID, 'service'],
      [ROUTE_SERVICE_ID, 'service'],
      [EDIT_SERVICE_ID, 'service'],
      [CARRIER_SERVICE_ID, 'service'],
      [TRACK_BPD_ID, 'bpd'],
      [PARCEL_BO_ID, 'businessObject'],
      [SHIPPING_EPV_ID, 'epv'],
      [ENV_SET_ID, 'environmentVariables'],
      [CARRIER_UCA_ID, 'uca'],
      [NIGHTLY_UCA_ID, 'uca'],
      [CLERKS_ID, 'unknown'],
    ]);
    expect(JSON.parse(JSON.stringify(all))).toEqual(all);
  });

  it('reports an object it cannot parse, and one with a DOCTYPE, and reads the rest', async () => {
    const zip = await JSZip.loadAsync(await syntheticTwxBytes());
    zip.file('objects/1.broken.xml', '<teamworks><process');
    zip.file('objects/1.doctype.xml', '<!DOCTYPE x [<!ENTITY a "a">]><teamworks/>');
    const twx = await openTwx(await zip.generateAsync({ type: 'uint8array' }));
    const all = await twx.readAll();
    expect(all).toHaveLength(3);
    expect(twx.readIssues.filter((i) => i.code !== 'model-mismatch').map((i) => [i.code, i.objectId])).toEqual([
      ['unreadable-object', '1.broken'],
      ['doctype', '1.doctype'],
    ]);
    expect(twx.archive.objects.filter((o) => !o.name).map((o) => [o.id, o.kind])).toEqual([
      ['1.broken', 'service'],
      ['1.doctype', 'service'],
    ]);
  });
});

describe('mapping helpers', () => {
  const mapped = (parameterId: string, value: string, mappingMode?: string): TwxMapping => ({
    kind: 'mapped',
    parameterId,
    value,
    ...(mappingMode ? { mappingMode } : {}),
  });

  it('withNotMapped joins mappings with the signature: notMapped for the rest, extras last', () => {
    const a = mapped('p.a', 'tw.local.a');
    const again = mapped('p.a', 'tw.local.b');
    const extra = mapped('p.x', '1');
    expect(withNotMapped([extra, a, again], [{ id: 'p.a' }, { id: 'p.b' }])).toEqual([
      a,
      { kind: 'notMapped', parameterId: 'p.b' },
      extra,
      again,
    ]);
  });

  it('isLiteralMapping knows both literal forms', () => {
    expect(isLiteralMapping(mapped('p', '""text""', 'literal'))).toBe(true);
    expect(isLiteralMapping(mapped('p', '""text""'))).toBe(true);
    expect(isLiteralMapping(mapped('p', '"text"'))).toBe(false);
    expect(isLiteralMapping({ kind: 'notMapped', parameterId: 'p' })).toBe(false);
  });
});
