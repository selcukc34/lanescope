// The answer of GET /rest/bpm/wle/pd/v1/assets?containerRef=<branch>, the
// call Process Designer itself makes for the branch it opens. It names the
// branch's project (app or toolkit) with its id, so the export can be asked
// for without the list of every process app, and it lists the branch's
// objects by kind, which the panel shows while the export downloads.
//
// The response, as BAW 8.6.6 writes it (fields Lanescope reads):
//   { "data": { "projectId": "2066.…", "projectName": "…", "projectShortName": "…",
//       "branchId": "2063.…", "branchName": "…",
//       "<kind key>": { "displayName": "…", "items": [ { "poId": "…", "name": "…" } ] }, … } }
//
// Anything else (another branch, no project id, not this shape) is not
// used: the panel then finds the app with processApps, as before.

import type { BawApp } from './processApps';

/** A kind of object of the branch and the names of its objects, for the quick list. */
export interface AssetGroup {
  label: string;
  names: string[];
}

export interface BranchAssets {
  app: BawApp;
  branchName?: string;
  /** The kinds that hold objects, by label; names in order. */
  groups: AssetGroup[];
  /** Objects listed. */
  count: number;
}

export class AssetsShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssetsShapeError';
  }
}

/** Names longer than this are cut in the quick list. */
const MAX_NAME = 200;
/** Objects listed at most. */
export const MAX_ASSETS = 5000;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** The branch's project and objects; throws AssetsShapeError when the answer is not about `branchId` or not this shape. */
export function parseAssets(json: unknown, branchId: string): BranchAssets {
  const data = isRecord(json) && isRecord(json.data) ? json.data : undefined;
  if (!data) throw new AssetsShapeError('The response has no data.');
  const projectId = text(data.projectId);
  if (projectId === undefined || !/^2066\.[0-9A-Za-z-]{1,64}$/.test(projectId)) throw new AssetsShapeError('The response names no project.');
  if (text(data.branchId) !== branchId) throw new AssetsShapeError('The response is about another branch.');
  const shortName = text(data.projectShortName);
  const branchName = text(data.branchName);
  const app: BawApp = { id: projectId, name: text(data.projectName) ?? shortName ?? projectId, ...(shortName ? { shortName } : {}), branches: new Map() };
  const groups: AssetGroup[] = [];
  let count = 0;
  for (const [key, value] of Object.entries(data)) {
    if (!isRecord(value) || !Array.isArray(value.items)) continue;
    const names: string[] = [];
    for (const item of value.items) {
      if (count >= MAX_ASSETS) break;
      const name = isRecord(item) ? text(item.name) : undefined;
      if (name === undefined) continue;
      names.push(name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name);
      count++;
    }
    if (names.length > 0) groups.push({ label: (text(value.displayName) ?? key).slice(0, MAX_NAME), names: names.sort((a, b) => a.localeCompare(b)) });
  }
  groups.sort((a, b) => a.label.localeCompare(b.label));
  return { app, ...(branchName ? { branchName } : {}), groups, count };
}
