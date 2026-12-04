// The process apps of GET /rest/bpm/wle/v1/processApps, and which of them
// the branch open in Process Designer belongs to. The URL names the branch
// only; the export needs the app's id. The export call does not check that
// the branch belongs to the app (BAW then sends the app's default branch),
// so nothing is downloaded unless exactly one app holds the branch.
//
// The response, as BAW 8.6.6 writes it (fields Lanescope reads):
//   { "status": "200", "data": { "processAppsList": [
//       { "ID": "2066.…", "name": "…", "shortName": "…", "defaultBranchID": "2063.…",
//         "installedSnapshots": [ { "branchID": "2063.…", "branchName": "…" } ] | null } ] } }
// Toolkits are not listed.

export interface BawApp {
  /** "2066.…". */
  id: string;
  name: string;
  /** The acronym, e.g. "HR". */
  shortName?: string;
  defaultBranchId?: string;
  /** Branches named by the app's snapshots: id → name. */
  branches: Map<string, string>;
}

export type BranchMatch =
  | { kind: 'found'; app: BawApp; branchName?: string; isDefault: boolean }
  /** No process app holds the branch (a toolkit, or a branch without snapshots that is not the default one). */
  | { kind: 'not-found' }
  /** More than one app names it: the response is not what Lanescope expects. */
  | { kind: 'ambiguous'; count: number };

export class ProcessAppsShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProcessAppsShapeError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The apps of a processApps response; throws ProcessAppsShapeError when it is not one. */
export function parseProcessApps(json: unknown): BawApp[] {
  const list = isRecord(json) && isRecord(json.data) ? json.data.processAppsList : undefined;
  if (!Array.isArray(list)) throw new ProcessAppsShapeError('The response has no data.processAppsList.');
  const apps: BawApp[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = text(item.ID);
    if (id === undefined) continue;
    const branches = new Map<string, string>();
    const snapshots = Array.isArray(item.installedSnapshots) ? item.installedSnapshots : [];
    for (const s of snapshots) {
      if (!isRecord(s)) continue;
      const branchId = text(s.branchID);
      if (branchId !== undefined && !branches.has(branchId)) branches.set(branchId, text(s.branchName) ?? '');
    }
    const shortName = text(item.shortName);
    const defaultBranchId = text(item.defaultBranchID);
    apps.push({ id, name: text(item.name) ?? shortName ?? id, ...(shortName ? { shortName } : {}), ...(defaultBranchId ? { defaultBranchId } : {}), branches });
  }
  return apps;
}

/** The one app that holds `branchId`, with the branch's name when a snapshot names it. */
export function findBranch(apps: readonly BawApp[], branchId: string): BranchMatch {
  const holding = apps.filter((a) => a.defaultBranchId === branchId || a.branches.has(branchId));
  if (holding.length === 0) return { kind: 'not-found' };
  if (holding.length > 1) return { kind: 'ambiguous', count: holding.length };
  const app = holding[0];
  const branchName = app.branches.get(branchId) || undefined;
  return { kind: 'found', app, ...(branchName ? { branchName } : {}), isDefault: app.defaultBranchId === branchId };
}
