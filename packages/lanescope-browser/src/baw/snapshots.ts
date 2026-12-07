// What the Changes tab can compare the branch open in Process Designer with:
// the app's snapshots (from GET processApps, installedSnapshots) and the tip
// of each track (GET /bpm/repo/projects/{app}/branches), grouped by track,
// the open track first. Pure: the panel fetches, this reads.
//
// The answers, as BAW 8.6.6 writes them (fields Lanescope reads):
//   processApps: installedSnapshots: [ { "ID": "2064.…", "name": "…", "acronym": "…",
//     "createdOn": "2026-11-30T06:39:39.000+00:00", "snapshotTip": false,
//     "branchID": "2063.…", "branchName": "…", "active": false } ] | null
//   (every snapshot that is not archived, despite the name; "snapshotTip":
//   the snapshot is the track's tip, nothing changed since)
//   branches: { "branches": [ { "id": "2063.…", "name": "…", "acronym": "…",
//     "projectId": "2066.…", "default": true, "lastModified": 1796456874903 } ] }
// Neither says where a snapshot is installed (a PROD server): that needs
// /ops with a CSRF token, which Lanescope does not use.

import type { ExportIdentity } from '../protocol';

export interface BawSnapshot {
  /** "2064.…". */
  id: string;
  name: string;
  acronym?: string;
  /** ISO time BAW wrote; undefined when it wrote none. */
  createdOn?: string;
  /** The track ("2063.…"). */
  trackId: string;
  trackName?: string;
  /** The track's tip is this snapshot (nothing changed since it was taken). */
  isTip: boolean;
  /** Activated (on Workflow Center). */
  active: boolean;
}

export interface BawTrack {
  /** "2063.…". */
  id: string;
  name: string;
  isDefault: boolean;
}

/** A track with its snapshots, newest first. */
export interface TrackGroup {
  track: BawTrack;
  /** The track open in Process Designer. */
  isOpen: boolean;
  snapshots: BawSnapshot[];
}

/** What the branch is compared with. */
export type Baseline =
  | { kind: 'snapshot'; appId: string; snapshotId: string; name: string; trackId: string; trackName: string }
  /** A track's tip: downloaded every time, never kept. */
  | { kind: 'track'; appId: string; trackId: string; trackName: string }
  /** A .twx file the user picked: never kept. */
  | { kind: 'file'; name: string };

export class SnapshotsShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotsShapeError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The snapshots of `appId` in a processApps response; throws SnapshotsShapeError when it is not one or does not list the app. */
export function parseAppSnapshots(json: unknown, appId: string): BawSnapshot[] {
  const list = isRecord(json) && isRecord(json.data) ? json.data.processAppsList : undefined;
  if (!Array.isArray(list)) throw new SnapshotsShapeError('The response has no data.processAppsList.');
  const app = list.find((a) => isRecord(a) && a.ID === appId);
  if (!isRecord(app)) throw new SnapshotsShapeError('The process app is not listed.');
  const out: BawSnapshot[] = [];
  for (const s of Array.isArray(app.installedSnapshots) ? app.installedSnapshots : []) {
    if (!isRecord(s)) continue;
    const id = text(s.ID);
    const trackId = text(s.branchID);
    if (id === undefined || trackId === undefined) continue;
    const name = text(s.name) ?? text(s.acronym) ?? id;
    const acronym = text(s.acronym);
    const createdOn = text(s.createdOn);
    const trackName = text(s.branchName);
    out.push({
      id,
      name,
      ...(acronym !== undefined ? { acronym } : {}),
      ...(createdOn !== undefined && !Number.isNaN(Date.parse(createdOn)) ? { createdOn } : {}),
      trackId,
      ...(trackName !== undefined ? { trackName } : {}),
      isTip: s.snapshotTip === true,
      active: s.active === true,
    });
  }
  return out;
}

/** The tracks of a branches response; throws SnapshotsShapeError when it is not one. */
export function parseBranches(json: unknown): BawTrack[] {
  const list = isRecord(json) ? json.branches : undefined;
  if (!Array.isArray(list)) throw new SnapshotsShapeError('The response has no branches.');
  const out: BawTrack[] = [];
  for (const b of list) {
    if (!isRecord(b)) continue;
    const id = text(b.id);
    if (id === undefined) continue;
    out.push({ id, name: text(b.name) ?? text(b.acronym) ?? id, isDefault: b.default === true });
  }
  return out;
}

const time = (s: BawSnapshot) => (s.createdOn !== undefined ? Date.parse(s.createdOn) : -Infinity);

/**
 * The snapshots by track: the open track first, then the default one, then
 * by name; snapshots newest first. A track the snapshots name but `tracks`
 * does not (the branches call failed) is added with that name; the open
 * track is always there.
 */
export function groupByTrack(tracks: readonly BawTrack[], snapshots: readonly BawSnapshot[], openTrack: { id: string; name?: string }): TrackGroup[] {
  const byId = new Map<string, BawTrack>(tracks.map((t) => [t.id, t]));
  for (const s of snapshots) if (!byId.has(s.trackId)) byId.set(s.trackId, { id: s.trackId, name: s.trackName ?? s.trackId, isDefault: false });
  if (!byId.has(openTrack.id)) byId.set(openTrack.id, { id: openTrack.id, name: openTrack.name ?? 'Open track', isDefault: false });
  const groups = [...byId.values()].map((track) => ({
    track,
    isOpen: track.id === openTrack.id,
    snapshots: snapshots.filter((s) => s.trackId === track.id).sort((a, b) => time(b) - time(a) || b.name.localeCompare(a.name)),
  }));
  const rank = (g: TrackGroup) => (g.isOpen ? 0 : g.track.isDefault ? 1 : 2);
  return groups.sort((a, b) => rank(a) - rank(b) || a.track.name.localeCompare(b.track.name));
}

/** The label of a baseline: "Main › 1.4", "Feature › tip", or the file's name. */
export function baselineLabel(b: Baseline): string {
  switch (b.kind) {
    case 'snapshot':
      return `${b.trackName} › ${b.name}`;
    case 'track':
      return `${b.trackName} › tip`;
    case 'file':
      return b.name;
  }
}

/** The same baseline (a file never is: it may have changed). */
export function sameBaseline(a: Baseline | undefined, b: Baseline | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'snapshot' && b.kind === 'snapshot') return a.appId === b.appId && a.snapshotId === b.snapshotId;
  if (a.kind === 'track' && b.kind === 'track') return a.appId === b.appId && a.trackId === b.trackId;
  return false;
}

/** A remembered baseline read back from storage; undefined unless it is a snapshot or a track's tip of `appId`. */
export function storedBaseline(v: unknown, appId: string): Extract<Baseline, { kind: 'snapshot' | 'track' }> | undefined {
  if (!isRecord(v) || v.appId !== appId) return undefined;
  const trackId = text(v.trackId);
  const trackName = text(v.trackName);
  if (trackId === undefined || trackName === undefined) return undefined;
  if (v.kind === 'track') return { kind: 'track', appId, trackId, trackName };
  const snapshotId = text(v.snapshotId);
  const name = text(v.name);
  if (v.kind === 'snapshot' && snapshotId !== undefined && name !== undefined) return { kind: 'snapshot', appId, snapshotId, name, trackId, trackName };
  return undefined;
}

export const WRONG_BASELINE_MESSAGE = 'BAW sent another process app, branch or snapshot than the one chosen, so it was not compared. Choose it again.';
export const OTHER_APP_FILE_MESSAGE = 'This .twx file holds another process app than the one open in Process Designer.';

/**
 * Why the export that came cannot be the baseline asked for (its package.xml
 * names another app, snapshot or track), or undefined when it is. BAW sends
 * another app's snapshot for a snapshot id of another app, and the app's
 * default track for a track of another app, without an error.
 */
export function baselineMismatch(identity: ExportIdentity, baseline: Baseline, headAppId: string | undefined): string | undefined {
  if (baseline.kind === 'file') {
    return headAppId !== undefined && identity.projectId !== undefined && identity.projectId !== headAppId ? OTHER_APP_FILE_MESSAGE : undefined;
  }
  if (identity.projectId !== baseline.appId) return WRONG_BASELINE_MESSAGE;
  if (baseline.kind === 'snapshot') return identity.snapshotId === baseline.snapshotId ? undefined : WRONG_BASELINE_MESSAGE;
  return identity.branchId === baseline.trackId ? undefined : WRONG_BASELINE_MESSAGE;
}
