// twx-diff-report/node: reports from files. A side is a .twx file or a folder
// of them (paired by app, as twx-diff pairs them): one report per app, and an
// index.html beside them for folders. The page's built script and styles
// (ReportAssets) are part of the command line's bundle; run from source they
// are read from the built files (dist/ui, or TWX_DIFF_REPORT_UI_DIR).

import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { pairExports } from 'twx-diff';
import { exportPaths, openExport } from 'twx-diff/node';
import type { NamedTwx } from 'twx-diff';
import { TwxReadError } from 'twx-kit/core';
import { buildAppReportData, type ReportOptions } from './build';
import { contentSecurityPolicy, renderReportHtml, type ReportAssets } from './html';
import { dataBytes } from './size';
import type { ReportData } from './types';

/** Set by esbuild.mjs in the command line's bundle: the page's script and styles. */
declare const __TWX_DIFF_REPORT_UI__: ReportAssets | undefined;

/** Names of the built page files in a folder (esbuild.mjs). */
export const UI_FILES = { script: 'report-ui.js', style: 'report-ui.css' } as const;

/** The page's script and styles: from the bundle, else from `dir`, TWX_DIFF_REPORT_UI_DIR or this package's dist/ui. */
export async function loadReportAssets(dir?: string): Promise<ReportAssets> {
  if (dir === undefined && typeof __TWX_DIFF_REPORT_UI__ !== 'undefined') return __TWX_DIFF_REPORT_UI__;
  const folder = dir ?? process.env.TWX_DIFF_REPORT_UI_DIR ?? path.join(__dirname, '..', 'dist', 'ui');
  const script = path.join(folder, UI_FILES.script);
  if (!existsSync(script)) throw new Error(`The report page is not built (${UI_FILES.script} not found); run npm run build -w twx-diff-report.`);
  const [js, css] = await Promise.all([readFile(script, 'utf8'), readFile(path.join(folder, UI_FILES.style), 'utf8')]);
  return { script: js, style: css };
}

export interface ReportFile {
  /** The app's name and the report's path. */
  app: string;
  path: string;
  /** Size of the HTML file, and of the data it holds. */
  bytes: number;
  dataBytes: number;
  status: ReportData['app']['status'];
  notes: string[];
}

export interface WrittenReports {
  /** One per app; for folders the index comes first. */
  files: ReportFile[];
  index?: string;
  hasChanges: boolean;
}

export interface NodeReportOptions extends ReportOptions {
  /** The page's script and styles (default: loadReportAssets()). */
  assets?: ReportAssets;
}

async function isFolder(target: string): Promise<boolean> {
  return (await stat(target)).isDirectory();
}

/** A file name for an app's report: its acronym, else its name, made safe; unique among `used`. */
function reportName(data: ReportData, used: Set<string>): string {
  const base = (data.app.shortName || data.app.name || data.app.key).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'app';
  let name = `${base}.html`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}-${i}.html`;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Compares two .twx files (one report, written to `out`) or two folders of
 * them (one report per app in the folder `out`, and index.html). Throws
 * twx-diff's TwxDiffError or twx-kit's TwxReadError for exports that cannot
 * be compared.
 */
export async function writeReports(base: string, head: string, out: string, options: NodeReportOptions = {}): Promise<WrittenReports> {
  const assets = options.assets ?? (await loadReportAssets());
  const [baseIsFolder, headIsFolder] = await Promise.all([isFolder(base), isFolder(head)]);
  const write = async (data: ReportData, file: string): Promise<ReportFile> => {
    const html = renderReportHtml(data, assets);
    await writeFile(file, html);
    return { app: data.app.name, path: file, bytes: Buffer.byteLength(html), dataBytes: dataBytes(data), status: data.app.status, notes: data.notes };
  };
  if (!baseIsFolder && !headIsFolder) {
    const [b, h] = await Promise.all([openExport(base, options.limits), openExport(head, options.limits)]);
    const data = await buildAppReportData(b, h, options);
    await mkdir(path.dirname(path.resolve(out)), { recursive: true });
    const file = await write(data, out);
    return { files: [file], hasChanges: data.app.status !== 'unchanged' };
  }
  const open = async (target: string) => {
    const files = await exportPaths(target);
    if (files.length === 0) throw new TwxReadError(`${path.basename(target)} holds no .twx file.`);
    const list: NamedTwx[] = [];
    for (const f of files) list.push(await openExport(f, options.limits));
    return list;
  };
  const [b, h] = await Promise.all([open(base), open(head)]);
  const info = (list: NamedTwx[]) => list.map((t) => ({ t, fileName: t.fileName, ...(t.file.archive.package ? { package: t.file.archive.package } : {}) }));
  const pairing = pairExports(info(b), info(h));
  const jobs: Array<[NamedTwx | undefined, NamedTwx | undefined]> = [
    ...pairing.pairs.map((p): [NamedTwx, NamedTwx] => [p.base.t, p.head.t]),
    ...pairing.added.map((x): [undefined, NamedTwx] => [undefined, x.t]),
    ...pairing.removed.map((x): [NamedTwx, undefined] => [x.t, undefined]),
  ];
  await mkdir(out, { recursive: true });
  const used = new Set(['index.html']);
  const files: ReportFile[] = [];
  const reports: ReportData[] = [];
  for (const [bt, ht] of jobs) {
    const data = await buildAppReportData(bt, ht, options);
    files.push(await write(data, path.join(out, reportName(data, used))));
    reports.push(data);
  }
  const index = path.join(out, 'index.html');
  await writeFile(index, renderIndexHtml(reports, files.map((f) => path.basename(f.path))));
  return { files, index, hasChanges: reports.some((r) => r.app.status !== 'unchanged') };
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const INDEX_STYLE = `body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#1f2328;background:#fff}
@media (prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}a{color:#4493f8}}
table{border-collapse:collapse}th,td{text-align:left;padding:4px 12px;border-bottom:1px solid #8884}td.n{text-align:right}`;

/** The index of the reports of a folder comparison: a static page, no script. */
export function renderIndexHtml(reports: ReportData[], files: string[]): string {
  const rows = reports
    .map((r, i) => {
      const o = r.summary.objects;
      return `<tr><td><a href="${escapeHtml(encodeURI(files[i]))}">${escapeHtml(r.app.name)}</a></td><td>${escapeHtml(r.app.snapshots)}</td><td>${escapeHtml(r.app.status)}</td><td class="n">${o.added}</td><td class="n">${o.removed}</td><td class="n">${o.changed + o.renamed}</td></tr>`;
    })
    .join('\n');
  const generated = reports[0]?.generator.generatedAt ?? '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(contentSecurityPolicy('', INDEX_STYLE).replace(/script-src '[^']*'/, "script-src 'none'"))}">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>TWX changes</title>
<style>${INDEX_STYLE}</style>
</head>
<body>
<h1>TWX changes</h1>
<p>${reports.length} app(s) compared${generated ? `, ${escapeHtml(generated)}` : ''}.</p>
<table>
<thead><tr><th>App</th><th>Snapshots</th><th>Status</th><th>Added</th><th>Removed</th><th>Changed</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`;
}

export { runCli, type CliIo } from './cli';
