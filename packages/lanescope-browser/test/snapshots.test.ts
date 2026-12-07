// What the Changes tab can compare with: the app's snapshots from
// processApps, its tracks from branches, grouped by track (the open one
// first, snapshots newest first), the labels, the remembered choice read
// back, and the check of what BAW sent against what was asked for.

import { describe, expect, it } from 'vitest';
import {
  baselineLabel,
  baselineMismatch,
  groupByTrack,
  OTHER_APP_FILE_MESSAGE,
  parseAppSnapshots,
  parseBranches,
  sameBaseline,
  SnapshotsShapeError,
  storedBaseline,
  WRONG_BASELINE_MESSAGE,
  type Baseline,
} from '../src/baw/snapshots';
import {
  branchesResponse,
  OTHER_APP_ID,
  processAppsResponse,
  SYN_APP_ID,
  SYN_BRANCH_ID,
  SYN_FEATURE_BRANCH_ID,
  SYN_FEATURE_SNAPSHOT_ID,
  SYN_SNAPSHOT_ID,
  SYN_WRONG_SNAPSHOT_ID,
} from './fakeBaw';

describe('parseAppSnapshots', () => {
  it('reads the snapshots of the app, as BAW 8.6.6 writes them', () => {
    const s = parseAppSnapshots(processAppsResponse(), SYN_APP_ID);
    expect(s.map((x) => x.id)).toEqual([SYN_WRONG_SNAPSHOT_ID, SYN_SNAPSHOT_ID, SYN_FEATURE_SNAPSHOT_ID]);
    expect(s[1]).toEqual({ id: SYN_SNAPSHOT_ID, name: '1.0', acronym: 'S10', createdOn: '2026-01-01T00:00:00Z', trackId: SYN_BRANCH_ID, trackName: 'Main', isTip: false, active: false });
    expect(s[2].isTip).toBe(true);
  });

  it('reads installedSnapshots null as none', () => {
    expect(parseAppSnapshots(processAppsResponse(), OTHER_APP_ID)).toEqual([]);
  });

  it('skips entries without an id or a track, names by the acronym or the id, drops a date it cannot read', () => {
    const s = parseAppSnapshots(
      { data: { processAppsList: [{ ID: '2066.a', installedSnapshots: [null, { ID: '2064.x' }, { branchID: '2063.b' }, { ID: '2064.y', acronym: 'Y', branchID: '2063.b', createdOn: 'yesterday' }, { ID: '2064.z', branchID: '2063.b' }] }] } },
      '2066.a',
    );
    expect(s).toEqual([
      { id: '2064.y', name: 'Y', acronym: 'Y', trackId: '2063.b', isTip: false, active: false },
      { id: '2064.z', name: '2064.z', trackId: '2063.b', isTip: false, active: false },
    ]);
  });

  it('throws for another shape, or an app it does not list', () => {
    expect(() => parseAppSnapshots({ data: {} }, SYN_APP_ID)).toThrow(SnapshotsShapeError);
    expect(() => parseAppSnapshots(processAppsResponse(), '2066.none')).toThrow(SnapshotsShapeError);
  });
});

describe('parseBranches', () => {
  it('reads the tracks', () => {
    expect(parseBranches(branchesResponse(SYN_APP_ID))).toEqual([
      { id: SYN_BRANCH_ID, name: 'Main', isDefault: true },
      { id: SYN_FEATURE_BRANCH_ID, name: 'Feature', isDefault: false },
    ]);
  });

  it('skips entries without an id and throws for another shape', () => {
    expect(parseBranches({ branches: [null, { name: 'x' }, { id: '2063.q', acronym: 'Q' }] })).toEqual([{ id: '2063.q', name: 'Q', isDefault: false }]);
    expect(() => parseBranches({ data: [] })).toThrow(SnapshotsShapeError);
  });
});

describe('groupByTrack', () => {
  const snapshots = parseAppSnapshots(processAppsResponse(), SYN_APP_ID);
  const tracks = parseBranches(branchesResponse(SYN_APP_ID));

  it('puts the open track first, snapshots newest first', () => {
    const open = groupByTrack(tracks, snapshots, { id: SYN_BRANCH_ID });
    expect(open.map((g) => [g.track.name, g.isOpen, g.snapshots.map((s) => s.name)])).toEqual([
      ['Main', true, ['1.0', '0.9']],
      ['Feature', false, ['F1']],
    ]);
    const feature = groupByTrack(tracks, snapshots, { id: SYN_FEATURE_BRANCH_ID });
    expect(feature.map((g) => g.track.name)).toEqual(['Feature', 'Main']);
  });

  it('adds the tracks the snapshots name when branches did not answer, and the open track always', () => {
    const groups = groupByTrack([], snapshots, { id: '2063.new', name: 'New' });
    expect(groups.map((g) => [g.track.name, g.isOpen, g.snapshots.length])).toEqual([
      ['New', true, 0],
      ['Feature', false, 1],
      ['Main', false, 2],
    ]);
  });
});

describe('baselines', () => {
  const snap: Baseline = { kind: 'snapshot', appId: SYN_APP_ID, snapshotId: SYN_SNAPSHOT_ID, name: 'PROD 1.4', trackId: SYN_BRANCH_ID, trackName: 'main' };
  const tip: Baseline = { kind: 'track', appId: SYN_APP_ID, trackId: SYN_FEATURE_BRANCH_ID, trackName: 'Feature' };
  const file: Baseline = { kind: 'file', name: 'Old.twx' };

  it('labels them with the track', () => {
    expect(baselineLabel(snap)).toBe('main › PROD 1.4');
    expect(baselineLabel(tip)).toBe('Feature › tip');
    expect(baselineLabel(file)).toBe('Old.twx');
  });

  it('tells the same one apart (a file never is the same)', () => {
    expect(sameBaseline(snap, { ...snap, name: 'renamed' })).toBe(true);
    expect(sameBaseline(snap, { ...snap, snapshotId: '2064.other' })).toBe(false);
    expect(sameBaseline(tip, { ...tip })).toBe(true);
    expect(sameBaseline(file, { ...file })).toBe(false);
    expect(sameBaseline(snap, undefined)).toBe(false);
  });

  it('reads a remembered one back for its app only', () => {
    expect(storedBaseline(JSON.parse(JSON.stringify(snap)), SYN_APP_ID)).toEqual(snap);
    expect(storedBaseline(JSON.parse(JSON.stringify(tip)), SYN_APP_ID)).toEqual(tip);
    expect(storedBaseline(snap, OTHER_APP_ID)).toBeUndefined();
    expect(storedBaseline(file, SYN_APP_ID)).toBeUndefined();
    expect(storedBaseline({ ...snap, snapshotId: 5 }, SYN_APP_ID)).toBeUndefined();
    expect(storedBaseline('x', SYN_APP_ID)).toBeUndefined();
  });

  it('accepts only the app, snapshot or track asked for', () => {
    const ok = { projectId: SYN_APP_ID, branchId: SYN_BRANCH_ID, snapshotId: SYN_SNAPSHOT_ID };
    expect(baselineMismatch(ok, snap, SYN_APP_ID)).toBeUndefined();
    // BAW sends another snapshot (or another app's) for a snapshot id of another app.
    expect(baselineMismatch({ ...ok, snapshotId: SYN_WRONG_SNAPSHOT_ID }, snap, SYN_APP_ID)).toBe(WRONG_BASELINE_MESSAGE);
    expect(baselineMismatch({ ...ok, projectId: OTHER_APP_ID }, snap, SYN_APP_ID)).toBe(WRONG_BASELINE_MESSAGE);
    expect(baselineMismatch({}, snap, SYN_APP_ID)).toBe(WRONG_BASELINE_MESSAGE);
    // The app's default track for a track of another app.
    expect(baselineMismatch({ ...ok, branchId: SYN_FEATURE_BRANCH_ID }, tip, SYN_APP_ID)).toBeUndefined();
    expect(baselineMismatch(ok, tip, SYN_APP_ID)).toBe(WRONG_BASELINE_MESSAGE);
    // A file: any export of the same app (or one without a package.xml: twx-diff then says what it cannot compare).
    expect(baselineMismatch(ok, file, SYN_APP_ID)).toBeUndefined();
    expect(baselineMismatch({}, file, SYN_APP_ID)).toBeUndefined();
    expect(baselineMismatch({ projectId: OTHER_APP_ID }, file, SYN_APP_ID)).toBe(OTHER_APP_FILE_MESSAGE);
  });
});
