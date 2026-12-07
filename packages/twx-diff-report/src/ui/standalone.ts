// The script of the HTML report: reads the data the page holds (a JSON block,
// renderReportHtml) and mounts the report, with the selection kept in the
// URL hash (#object=..&node=..), so a link opens the report on an object and
// an element, and editing the hash moves there.

import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-js.css';
import 'lanescope-core/diff-marks.css';
import './report.css';
import { formatDeepLink, parseDeepLink, type DeepLink } from '../deepLink';
import { DATA_ELEMENT_ID } from '../html';
import type { ReportData } from '../types';
import { mountReport } from './app';
import { h, replace } from './dom';

function start(): void {
  const block = document.getElementById(DATA_ELEMENT_ID);
  let data: ReportData;
  try {
    data = JSON.parse(block?.textContent ?? '') as ReportData;
  } catch {
    replace(document.body, h('p', {}, 'This report holds no readable data.'));
    return;
  }
  const root = h('div', { id: 'report' });
  document.body.append(root);
  mountReport(root, {
    data,
    initialLink: () => parseDeepLink(location.hash),
    onLinkChange: (listener) => window.addEventListener('hashchange', () => listener(parseDeepLink(location.hash))),
    linkChanged: (link: DeepLink) => {
      const hash = formatDeepLink(link);
      // replaceState: selecting does not fill the history; a link or an edited hash still moves (hashchange).
      if (hash !== location.hash) history.replaceState(null, '', hash || location.pathname + location.search);
    },
  });
}

start();
