// Synthetic BAW answers for the tests: a processApps response in the shape
// BAW 8.6.6 writes (only the fields Lanescope reads, plus a few it ignores),
// with made-up names and ids. The app "Synthetic App" (SYN) is the one
// twx-kit's synthetic export holds (package.xml: project 2066.syn, branch
// 2063.syn), so a fake export of that branch is the synthetic .twx.
// Nothing here comes from a real server.

export const SYN_APP_ID = '2066.syn';
export const SYN_BRANCH_ID = '2063.syn';
/** A second branch of the synthetic app, named by a snapshot. */
export const SYN_FEATURE_BRANCH_ID = '2063.00000000-0000-4000-8000-00000000f001';
/** An app whose installedSnapshots is null (BAW writes that). */
export const OTHER_APP_ID = '2066.00000000-0000-4000-8000-00000000a002';
export const OTHER_BRANCH_ID = '2063.00000000-0000-4000-8000-00000000b002';
/** The snapshot of twx-kit's synthetic export (package.xml: 2064.syn, "1.0"). */
export const SYN_SNAPSHOT_ID = '2064.syn';
/** A snapshot of the synthetic app whose export the fake servers answer with another snapshot (as BAW does for another app's snapshot id). */
export const SYN_WRONG_SNAPSHOT_ID = '2064.00000000-0000-4000-8000-00000000e009';
/** The snapshot of the Feature track. */
export const SYN_FEATURE_SNAPSHOT_ID = '2064.00000000-0000-4000-8000-00000000f011';
/** A branch no app holds (a toolkit's, say). */
export const UNKNOWN_BRANCH_ID = '2063.00000000-0000-4000-8000-00000000c003';

export function processAppsResponse(): unknown {
  return {
    status: '200',
    data: {
      processAppsList: [
        {
          ID: SYN_APP_ID,
          shortName: 'SYN',
          name: 'Synthetic App',
          description: '',
          richDescription: '',
          lastModifiedBy: 'tester',
          lastModified_on: '2026-01-01T00:00:00Z',
          defaultVersion: 'Main',
          defaultBranchID: SYN_BRANCH_ID,
          installedSnapshots: [
            { name: '0.9', ID: SYN_WRONG_SNAPSHOT_ID, acronym: 'S09', active: false, activeSince: null, createdOn: '2025-12-01T00:00:00Z', snapshotTip: false, branchID: SYN_BRANCH_ID, branchName: 'Main' },
            { name: '1.0', ID: SYN_SNAPSHOT_ID, acronym: 'S10', active: false, activeSince: null, createdOn: '2026-01-01T00:00:00Z', snapshotTip: false, branchID: SYN_BRANCH_ID, branchName: 'Main' },
            { name: 'F1', ID: SYN_FEATURE_SNAPSHOT_ID, acronym: 'F1', active: false, activeSince: null, createdOn: '2026-01-02T00:00:00Z', snapshotTip: true, branchID: SYN_FEATURE_BRANCH_ID, branchName: 'Feature' },
          ],
        },
        {
          ID: OTHER_APP_ID,
          shortName: 'OTH',
          name: 'Other App',
          description: '',
          richDescription: '',
          lastModifiedBy: 'tester',
          lastModified_on: '2026-01-01T00:00:00Z',
          defaultVersion: 'Main',
          defaultBranchID: OTHER_BRANCH_ID,
          installedSnapshots: null,
        },
      ],
    },
  };
}

/** A branches answer (GET /bpm/repo/projects/{app}/branches) of the synthetic apps; undefined for an app it does not know. */
export function branchesResponse(appId: string): unknown {
  if (appId === SYN_APP_ID) {
    return {
      branches: [
        { id: SYN_BRANCH_ID, lastModified: 1767225600000, name: 'Main', acronym: 'Main', projectId: SYN_APP_ID, default: true },
        { id: SYN_FEATURE_BRANCH_ID, lastModified: 1767312000000, name: 'Feature', acronym: 'F', projectId: SYN_APP_ID, default: false },
      ],
    };
  }
  if (appId === OTHER_APP_ID) return { branches: [{ id: OTHER_BRANCH_ID, lastModified: 1767225600000, name: 'Main', acronym: 'Main', projectId: OTHER_APP_ID, default: true }] };
  return undefined;
}

/** A Process Designer URL of a branch (the parameters Designer adds, made up). */
export function designerUrl(base: string, branchId: string): string {
  return `${base}/WebPD/jsp/bootstrap.jsp?containerRef=${encodeURIComponent(branchId)}&locale=en&WorkflowCenter=${encodeURIComponent('/WorkflowCenter/#/')}`;
}

/**
 * An assets answer (GET /rest/bpm/wle/pd/v1/assets?containerRef=) for a
 * branch of the synthetic apps, in the shape BAW 8.6.6 writes (a few kinds,
 * empty ones too, and fields Lanescope ignores); undefined for a branch no
 * app holds (the fake servers answer 404 then).
 */
export function assetsResponse(branchId: string): unknown {
  const app =
    branchId === SYN_BRANCH_ID || branchId === SYN_FEATURE_BRANCH_ID
      ? { projectId: SYN_APP_ID, projectName: 'Synthetic App', projectShortName: 'SYN', branchName: branchId === SYN_BRANCH_ID ? 'Main' : 'Feature' }
      : branchId === OTHER_BRANCH_ID
        ? { projectId: OTHER_APP_ID, projectName: 'Other App', projectShortName: 'OTH', branchName: 'Main' }
        : undefined;
  if (!app) return undefined;
  const item = (poType: string, poId: string, name: string) => ({ poId, poVersionId: `${poId}.v`, name, poType, poSubType: [], modifiedOn: '2026-01-01T00:00:00Z', modifiedBy: 'tester', isShadow: false, isGhost: false, tags: [] });
  return {
    status: '200',
    data: {
      ...app,
      branchId,
      projectType: 'PA',
      isTip: true,
      tipRef: '2064.00000000-0000-4000-8000-00000000d001',
      snapshotSeqNum: 3,
      permission: 'WRITE',
      BPD: { displayName: 'Processes', poType: '25', poSubType: [], items: [item('25', '25.00000000-0000-4000-8000-000000000001', 'Synthetic Order')] },
      SERVICEFLOW: {
        displayName: 'Service Flows',
        poType: '1',
        poSubType: ['12'],
        items: [item('1', '1.00000000-0000-4000-8000-000000000002', 'Price Order'), item('1', '1.00000000-0000-4000-8000-000000000003', 'Apply Discount'), item('1', '1.00000000-0000-4000-8000-000000000010', 'Notify Customer')],
      },
      UCA: { displayName: 'Undercover Agents', poType: '4', poSubType: [], items: [] },
    },
  };
}
