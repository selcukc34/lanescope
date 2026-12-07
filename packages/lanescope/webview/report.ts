// The diff report of two TWX exports in a webview panel of its own: the page
// of twx-diff-report (twx-diff-report/ui) on this host. The data is the JSON
// block the panel's HTML holds (src/views/webviewHtml.ts, buildReportHtml);
// the selection is kept in the page only. The same CSP as the viewer: only
// this bundled script (by nonce) and the bundled styles, no network.

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'lanescope-core/diff-marks.css';
import 'twx-diff-report/ui.css';
import type { DeepLink, ReportData } from 'twx-diff-report';
import { mountReport } from 'twx-diff-report/ui';
import { REPORT_DATA_ELEMENT_ID } from '../src/views/protocol';

function start(): void {
  let data: ReportData;
  try {
    data = JSON.parse(document.getElementById(REPORT_DATA_ELEMENT_ID)?.textContent ?? '') as ReportData;
  } catch {
    const p = document.createElement('p');
    p.textContent = 'This report holds no readable data.';
    document.body.append(p);
    return;
  }
  const root = document.createElement('div');
  root.id = 'report';
  document.body.append(root);
  mountReport(root, {
    data,
    initialLink: (): DeepLink => ({}),
    onLinkChange: () => undefined,
    linkChanged: () => undefined,
  });
}

start();
