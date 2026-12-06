// Which app an export is, and pairing exports by app, never by file name.

import { beforeAll, describe, expect, it } from 'vitest';
import { openTwx, type TwxPackageInfo } from 'twx-kit/core';
import { appKey, diffExportSets, diffTwx, pairExports, TwxDiffError } from '../src/index';
import { asOtherApp } from './helpers';
import { syntheticPair, type SyntheticPair } from './syntheticPair';

const info = (id: string | undefined, shortName?: string, isToolkit = false): TwxPackageInfo => ({
  format: {},
  project: { ...(id ? { id } : {}), ...(shortName ? { shortName } : {}), isToolkit, isSystem: false },
  dependencies: [],
  objects: [],
});

let pair: SyntheticPair;

beforeAll(async () => {
  pair = await syntheticPair();
});

describe('appKey', () => {
  it('is the project id, else the short name', () => {
    expect(appKey(info('2066.a', 'A'))).toBe('2066.a');
    expect(appKey(info(undefined, 'A'))).toBe('A');
    expect(appKey(info(undefined))).toBeUndefined();
    expect(appKey(undefined)).toBeUndefined();
  });
});

describe('pairExports', () => {
  it('pairs by app, whatever the file names; unpaired ones are added or removed apps', () => {
    const base = [
      { fileName: 'Loans - 1.2.twx', package: info('2066.loans') },
      { fileName: 'Kit - 3.twx', package: info('2066.kit', 'KIT', true) },
      { fileName: 'Old.twx', package: info('2066.old') },
    ];
    const head = [
      { fileName: 'Kit - 4.twx', package: info('2066.kit', 'KIT', true) },
      { fileName: 'Loans - 1.3.twx', package: info('2066.loans') },
      { fileName: 'New.twx', package: info('2066.new') },
    ];
    const p = pairExports(base, head);
    expect(p.pairs.map((x) => [x.key, x.base.fileName, x.head.fileName])).toEqual([
      ['2066.loans', 'Loans - 1.2.twx', 'Loans - 1.3.twx'],
      ['2066.kit', 'Kit - 3.twx', 'Kit - 4.twx'],
    ]);
    expect(p.added.map((x) => x.fileName)).toEqual(['New.twx']);
    expect(p.removed.map((x) => x.fileName)).toEqual(['Old.twx']);
  });

  it('refuses two exports of one app on one side, naming both', () => {
    const two = [
      { fileName: 'Loans - 1.2.twx', package: info('2066.loans', 'LOAN') },
      { fileName: 'Loans - 1.3.twx', package: info('2066.loans', 'LOAN') },
    ];
    expect(() => pairExports([], two)).toThrow(TwxDiffError);
    expect(() => pairExports([], two)).toThrow('The head holds two exports of LOAN: Loans - 1.2.twx and Loans - 1.3.twx');
  });

  it('refuses an export without a project', () => {
    expect(() => pairExports([{ fileName: 'x.twx', package: info(undefined) }], [])).toThrow('x.twx (base) has no project');
  });
});

describe('two different apps', () => {
  it('are an error, never a comparison', async () => {
    const other = await asOtherApp(pair.head);
    await expect(diffTwx(pair.base, other, { baseName: 'a.twx', headName: 'b.twx' })).rejects.toThrow(
      'The two exports hold different apps: Synthetic App (SYN) in a.twx and Other App (OTH) in b.twx.',
    );
  });

  it('in two sets: paired by app, the rest added and removed', async () => {
    const open = async (bytes: Uint8Array, fileName: string) => ({ fileName, file: await openTwx(bytes, { path: fileName }) });
    const other = await asOtherApp(pair.base, 'isToolkit="true"');
    const r = await diffExportSets([await open(pair.base, 'App - 1.twx'), await open(other, 'Kit - 1.twx')], [await open(pair.head, 'App - 2.twx')]);
    expect(r.apps.map((a) => [a.name, a.status, a.isToolkit, a.base?.fileName, a.head?.fileName])).toEqual([
      ['Synthetic App', 'changed', false, 'App - 1.twx', 'App - 2.twx'],
      ['Other App', 'removed', true, 'Kit - 1.twx', undefined],
    ]);
  });
});
