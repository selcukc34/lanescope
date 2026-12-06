// twx-diff-report: a self-contained HTML report of the comparison of two
// .twx exports of one app (twx-diff), with the changed processes and
// services drawn (lanescope-core/diagram, bpmn-js in the page), script and
// mapping code diffs, and tables. This entry is Node-free:
//
//   const data = await buildReportData(baseBytes, headBytes, { baseName, headName })
//   const html = renderReportHtml(data, assets)     // assets: the built page script and styles
//
// Reading files, the built assets and the command line are in
// twx-diff-report/node; the page itself (mountReport) in twx-diff-report/ui.

export * from './types';
export { buildAppReportData, buildReportData, groupOf, marksOf, type ReportOptions } from './build';
export { DATA_ELEMENT_ID, contentSecurityPolicy, jsonForScript, renderReportHtml, reportTitle, scriptForInline, type ReportAssets } from './html';
export { formatDeepLink, parseDeepLink, type DeepLink, type DiagramView } from './deepLink';
export { DEFAULT_MAX_BYTES, UI_RESERVE_BYTES, dataBytes, fitToSize, utf8Length } from './size';
export { sha256Base64 } from './sha256';
export { VERSION } from './version';
