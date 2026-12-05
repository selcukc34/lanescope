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
            { name: '1.0', ID: '2064.syn', acronym: 'S10', active: false, activeSince: null, createdOn: '2026-01-01T00:00:00Z', snapshotTip: false, branchID: SYN_BRANCH_ID, branchName: 'Main' },
            { name: 'F1', ID: '2064.00000000-0000-4000-8000-00000000f011', acronym: 'F1', active: false, activeSince: null, createdOn: '2026-01-02T00:00:00Z', snapshotTip: true, branchID: SYN_FEATURE_BRANCH_ID, branchName: 'Feature' },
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

/** A Process Designer URL of a branch (the parameters Designer adds, made up). */
export function designerUrl(base: string, branchId: string): string {
  return `${base}/WebPD/jsp/bootstrap.jsp?containerRef=${encodeURIComponent(branchId)}&locale=en&WorkflowCenter=${encodeURIComponent('/WorkflowCenter/#/')}`;
}
