// The full report of a comparison (Changes → Open full report), in a tab of
// the extension (report.html): twx-diff-report's page (twx-diff-report/ui) on
// a host of its own, as Lanescope's diff report panel and the HTML file are
// hosts of it. The data is not in the URL: the panel's worker stored it in
// the extension's IndexedDB (../storage/idb) and the hash names it by id,
// with the selection after it, as the HTML report's deep links:
//
//   report.html#report=<id>&object=<object id>&node=<element id>
//
// Editing the hash (or a link) moves the selection; selecting writes it
// back without filling the history. The page runs under the extension's
// CSP (script-src 'self'): this bundled script and its styles only.

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'lanescope-core/diff-marks.css';
import 'twx-diff-report/ui.css';
import type { ReportData } from 'twx-diff-report';
// The page only (not the root entry: it would bundle the report builder and ELK).
import { formatDeepLink, mountReport, parseDeepLink } from 'twx-diff-report/ui';
import { idbReportStore } from '../storage/idb';
import { MISSING_REPORT_MESSAGE, reportHash, reportIdOf } from './hash';

/** twx-diff-report's REPORT_DATA_VERSION (its type is the constant). */
const REPORT_VERSION: ReportData['reportVersion'] = 1;

function message(text: string): void {
  const p = document.createElement('p');
  p.className = 'report-message';
  p.textContent = text;
  document.body.replaceChildren(p);
}

async function start(): Promise<void> {
  const id = reportIdOf(location.hash);
  if (id === undefined) {
    message('No report named. Open a report from the Changes tab of Lanescope.');
    return;
  }
  let data: ReportData | undefined;
  try {
    const stored = await idbReportStore().get(id);
    const d = stored?.data as Partial<ReportData> | undefined;
    if (d && d.reportVersion === REPORT_VERSION && Array.isArray(d.objects)) data = d as ReportData;
  } catch {
    data = undefined;
  }
  if (!data) {
    message(MISSING_REPORT_MESSAGE);
    return;
  }
  document.title = `Changes: ${data.app.name}`;
  const root = document.createElement('div');
  root.id = 'report';
  document.body.replaceChildren(root);
  mountReport(root, {
    data,
    initialLink: () => parseDeepLink(location.hash),
    onLinkChange: (listener) => window.addEventListener('hashchange', () => listener(parseDeepLink(location.hash))),
    linkChanged: (link) => {
      const hash = reportHash(id, formatDeepLink(link));
      if (hash !== location.hash) history.replaceState(null, '', hash);
    },
  });
}

void start();
