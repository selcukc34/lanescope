// The report as one HTML file that holds everything it needs: the page's
// script and styles inline, the data as a JSON block. It makes no network
// request: the Content Security Policy allows only the inline script and
// styles by their hashes (default-src 'none', no connect, no frame, no form),
// and images and fonts only as data: URIs. Opened from a file (file://),
// e.g. out of a workflow artifact.
//
// Every text from an export is data: the JSON block escapes "<", ">" and "&"
// (so no "</script>" or "<!--" can end or change it), and the page sets
// text with textContent only. The inline script is escaped the same way
// where HTML would read it ("</script", "<!--", "<script" become "\x3C...",
// which JavaScript reads as the same string or regular expression).

import { sha256Base64 } from './sha256';
import type { ReportData } from './types';

/** The page's script (the bundled UI, an IIFE) and its styles, as built by esbuild.mjs (dist/ui). */
export interface ReportAssets {
  script: string;
  style: string;
}

/** Id of the <script type="application/json"> element that holds the data. */
export const DATA_ELEMENT_ID = 'twx-diff-report-data';

/** The data as the text of a JSON script block: nothing in it can end the block or open markup. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * A script for an inline <script> element: "</script", "<script" and "<!--"
 * (any case) start with "\x3C" instead of "<". They only occur in strings,
 * regular expressions and comments of the bundle (esbuild escapes
 * "</script" in strings already), where "\x3C" means "<".
 */
export function scriptForInline(script: string): string {
  return script.replace(/<(?=!--|\/?script)/gi, '\\x3C');
}

/** Styles for an inline <style> element; throws when they could end it. */
export function styleForInline(style: string): string {
  if (/<\/style/i.test(style)) throw new Error('The report styles hold "</style".');
  return style;
}

/** The Content Security Policy of the page: only its own inline script and styles, by hash. */
export function contentSecurityPolicy(script: string, style: string): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${sha256Base64(script)}'`,
    `style-src 'sha256-${sha256Base64(style)}'`,
    'img-src data:',
    'font-src data:',
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');

/** The title of the page: "TWX changes: <app> <snapshots>". */
export function reportTitle(data: ReportData): string {
  return `TWX changes: ${data.app.name}${data.app.snapshots ? ` ${data.app.snapshots}` : ''}`;
}

/** The report as an HTML document. */
export function renderReportHtml(data: ReportData, assets: ReportAssets): string {
  const script = scriptForInline(assets.script);
  const style = styleForInline(assets.style);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttr(contentSecurityPolicy(script, style))}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="twx-diff-report ${escapeAttr(data.generator.version)}">
<title>${escapeText(reportTitle(data))}</title>
<style>${style}</style>
</head>
<body>
<noscript>This report needs JavaScript to show the comparison.</noscript>
<script type="application/json" id="${DATA_ELEMENT_ID}">${jsonForScript(data)}</script>
<script>${script}</script>
</body>
</html>
`;
}
