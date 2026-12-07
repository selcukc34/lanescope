// The diff report of two TWX exports in a webview panel of its own: the page
// of twx-diff-report (twx-diff-report/ui) on this host. The data is the JSON
// block the panel's HTML holds (src/views/webviewHtml.ts, buildReportHtml),
// and so is the selection it opens with; the host moves it later with a
// reportLink message (a row of the Changes tab's Other objects). The same CSP as the viewer: only
// this bundled script (by nonce) and the bundled styles, no network.

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'lanescope-core/diff-marks.css';
import 'twx-diff-report/ui.css';
import type { DeepLink, ReportData } from 'twx-diff-report';
import { mountReport } from 'twx-diff-report/ui';
import { REPORT_DATA_ELEMENT_ID, REPORT_LINK_ELEMENT_ID } from '../src/views/protocol';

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
    initialLink: () => linkOf(readJson(REPORT_LINK_ELEMENT_ID)),
    // Another row of Lanescope's Other objects: the host sends where to go.
    onLinkChange: (listener) =>
      window.addEventListener('message', (e: MessageEvent<unknown>) => {
        const msg = e.data as { type?: unknown; link?: unknown } | null;
        if (msg && msg.type === 'reportLink') listener(linkOf(msg.link));
      }),
    linkChanged: () => undefined,
  });
}

function readJson(id: string): unknown {
  try {
    return JSON.parse(document.getElementById(id)?.textContent ?? '');
  } catch {
    return undefined;
  }
}

/** A deep link from the host: an object and an element id, strings only. */
function linkOf(value: unknown): DeepLink {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const id = (x: unknown) => (typeof x === 'string' && x.length > 0 && x.length <= 256 ? x : undefined);
  const object = id(v.object);
  const node = id(v.node);
  return { ...(object !== undefined ? { object } : {}), ...(node !== undefined ? { node } : {}) };
}

start();
