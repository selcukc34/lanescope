// The process apps of a processApps response and the one app that holds a
// branch: found by the default branch or a snapshot's branch, not found,
// ambiguous, installedSnapshots null, and responses of another shape.

import { describe, expect, it } from 'vitest';
import { findBranch, parseProcessApps, ProcessAppsShapeError } from '../src/baw/processApps';
import { OTHER_APP_ID, OTHER_BRANCH_ID, processAppsResponse, SYN_APP_ID, SYN_BRANCH_ID, SYN_FEATURE_BRANCH_ID, UNKNOWN_BRANCH_ID } from './fakeBaw';

describe('parseProcessApps', () => {
  it('reads id, name, acronym, default branch and the branches named by snapshots', () => {
    const apps = parseProcessApps(processAppsResponse());
    expect(apps.map((a) => [a.id, a.name, a.shortName, a.defaultBranchId, [...a.branches]])).toEqual([
      [SYN_APP_ID, 'Synthetic App', 'SYN', SYN_BRANCH_ID, [[SYN_BRANCH_ID, 'Main'], [SYN_FEATURE_BRANCH_ID, 'Feature']]],
      [OTHER_APP_ID, 'Other App', 'OTH', OTHER_BRANCH_ID, []],
    ]);
  });

  it('skips entries without an id and odd values', () => {
    const apps = parseProcessApps({ data: { processAppsList: [null, 1, { name: 'x' }, { ID: '2066.a', installedSnapshots: [null, { branchID: 5 }, { branchID: '2063.b' }] }] } });
    expect(apps).toEqual([{ id: '2066.a', name: '2066.a', branches: new Map([['2063.b', '']]) }]);
  });

  it.each([[null], [[]], [{}], [{ data: {} }], [{ data: { processAppsList: {} } }], ['<html>']])('rejects %j', (json) => {
    expect(() => parseProcessApps(json)).toThrow(ProcessAppsShapeError);
  });
});

describe('findBranch', () => {
  const apps = parseProcessApps(processAppsResponse());

  it('finds the app of its default branch', () => {
    expect(findBranch(apps, SYN_BRANCH_ID)).toMatchObject({ kind: 'found', app: { id: SYN_APP_ID }, branchName: 'Main', isDefault: true });
  });

  it("finds the app of a snapshot's branch", () => {
    expect(findBranch(apps, SYN_FEATURE_BRANCH_ID)).toMatchObject({ kind: 'found', app: { id: SYN_APP_ID }, branchName: 'Feature', isDefault: false });
  });

  it('finds an app whose installedSnapshots is null by its default branch (no name)', () => {
    const m = findBranch(apps, OTHER_BRANCH_ID);
    expect(m).toMatchObject({ kind: 'found', app: { id: OTHER_APP_ID }, isDefault: true });
    expect(m.kind === 'found' && m.branchName).toBeUndefined();
  });

  it('finds nothing for a branch no app holds (a toolkit, or another app on another server)', () => {
    expect(findBranch(apps, UNKNOWN_BRANCH_ID)).toEqual({ kind: 'not-found' });
    expect(findBranch([], SYN_BRANCH_ID)).toEqual({ kind: 'not-found' });
  });

  it('refuses a branch that two apps name', () => {
    const twice = parseProcessApps({ data: { processAppsList: [{ ID: '2066.a', defaultBranchID: '2063.x' }, { ID: '2066.b', installedSnapshots: [{ branchID: '2063.x' }] }] } });
    expect(findBranch(twice, '2063.x')).toEqual({ kind: 'ambiguous', count: 2 });
  });
});
