// The HTML of a report: the data block and the inline script cannot be ended
// or turned into markup by a name (an object named with <img onerror>,
// </script> and <!--), the Content Security Policy allows only the page's
// own script and styles by hash, and the page names no URL it could load:
// the only http(s) texts in it are XML namespace names, the bpmn.io
// watermark link the bpmn-js licence requires (followed only on a click) and
// a GitHub issue named in a diagram-js message.

import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildReportData, contentSecurityPolicy, DATA_ELEMENT_ID, jsonForScript, renderReportHtml, scriptForInline, sha256Base64, type ReportData } from '../src/index';
import { loadReportAssets } from '../src/node';
import type { ReportAssets } from '../src/html';
import { HOSTILE_NAME, subProcessPair } from './pairs';

let data: ReportData;
let assets: ReportAssets;
let html: string;

beforeAll(async () => {
  const pair = await subProcessPair();
  data = await buildReportData(pair.base, pair.head, { now: new Date('2026-12-06T10:00:00Z') });
  assets = await loadReportAssets();
  html = renderReportHtml(data, assets);
}, 60_000);

/** The text between the start tag matching `open` and the next </script>. */
function block(open: RegExp): string {
  const m = open.exec(html);
  if (!m) throw new Error(`no ${open}`);
  const start = m.index + m[0].length;
  return html.slice(start, html.indexOf('</script>', start));
}

/** Every http(s) URL in a text. */
const urls = (text: string) => [...text.matchAll(/https?:\/\/[^\s"'`)<>\\]*/gi)].map((m) => m[0]);

/** The http(s) texts the page may hold: names, never loaded (see the header). */
const ALLOWED_URL = [
  /^http:\/\/www\.omg\.org\/spec\//,
  /^http:\/\/www\.w3\.org\//,
  /^http:\/\/bpmn\.io\/schema\//,
  /^http:\/\/www\.ibm\.com\/xmlns\/prod\/websphere\/ibmbpm\/pal\/bpmnextension$/,
  /^https?:\/\/bpmn\.io$/,
  /^https:\/\/github\.com\/bpmn-io\/diagram-js\/issues\/661$/,
];

describe('escaping', () => {
  it('shows a hostile name as data only: no tag, no end of the script block, no comment opener', () => {
    expect(data.objects[0].label).toBe(HOSTILE_NAME);
    // Exactly the two script elements of the page start and end.
    expect(html.match(/<script/gi)).toHaveLength(2);
    expect(html.match(/<\/script/gi)).toHaveLength(2);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<!--');
    // The title is escaped text.
    expect(html).toContain('<title>TWX changes: Synthetic App 1.0</title>');
  });

  it('keeps the data intact through the JSON block', () => {
    const json = block(new RegExp(`<script type="application/json" id="${DATA_ELEMENT_ID}">`));
    expect(json).not.toMatch(/[<>&]/);
    expect(JSON.parse(json)).toEqual(data);
  });

  it('escapes U+2028 and U+2029 in the JSON block', () => {
    expect(jsonForScript({ a: '\u2028\u2029</script>' })).toBe('{"a":"\\u2028\\u2029\\u003c/script\\u003e"}');
  });

  it("writes the page's script so HTML cannot end it early, and JavaScript still reads it", () => {
    const inline = block(/<script>/);
    expect(inline).toBe(scriptForInline(assets.script));
    expect(inline).not.toMatch(/<(!--|\/?script)/i);
    expect(() => esbuild.transformSync(inline, { loader: 'js' })).not.toThrow();
    expect(scriptForInline('x = "<!-- </script> <SCRIPT>"; y = /<script/i;')).toBe('x = "\\x3C!-- \\x3C/script> \\x3CSCRIPT>"; y = /\\x3Cscript/i;');
  });
});

describe('Content Security Policy', () => {
  it('allows only the inline script and styles, by their SHA-256', () => {
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
    expect(meta).not.toBeNull();
    const csp = meta![1].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1];
    const script = block(/<script>/);
    const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('base64');
    expect(csp).toBe(contentSecurityPolicy(script, style));
    expect(csp.split('; ')).toEqual([
      "default-src 'none'",
      `script-src 'sha256-${hash(script)}'`,
      `style-src 'sha256-${hash(style)}'`,
      'img-src data:',
      'font-src data:',
      "connect-src 'none'",
      "object-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ]);
  });

  it('computes SHA-256 as node:crypto does', () => {
    for (const text of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'é€😀\n'.repeat(100)]) {
      expect(sha256Base64(text)).toBe(createHash('sha256').update(text, 'utf8').digest('base64'));
    }
  });
});

describe('no network', () => {
  it('names no URL to load: no src or href attribute, no url() or @import with a scheme, no base', () => {
    // The page's own markup, without the script, the styles and the data.
    const markup = html.replace(/(<script[^>]*>)[\s\S]*?(<\/script>)/g, '$1$2').replace(/(<style>)[\s\S]*?(<\/style>)/g, '$1$2');
    expect(markup).not.toMatch(/\s(src|href|action|poster|srcset)=/i);
    expect(markup).not.toMatch(/<(link|base|iframe|img|object|embed)\b/i);
    expect(assets.style).not.toMatch(/@import/i);
    expect(assets.style).not.toMatch(/url\(\s*(?!['"]?(data:|#))/i);
    // Markup bpmn-js writes at run time links only to bpmn.io (the watermark and its notice) or within the page.
    const links = [...assets.script.matchAll(/\s(src|href)=\\?["']([^"'\\]*)/gi)].map((m) => m[2]);
    expect(links.filter((l) => l !== '' && !/^https?:\/\/bpmn\.io$/.test(l))).toEqual([]);
  });

  it('holds only http(s) texts that are names (namespaces, the licence watermark, a message), bpmn-js included', () => {
    const found = [...new Set(urls(html))];
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((u) => !ALLOWED_URL.some((a) => a.test(u)))).toEqual([]);
    // The watermark link is bpmn-js's own (its licence keeps it), not something the report adds.
    expect(urls(assets.style)).toEqual(['http://www.w3.org/2000/svg']);
  });
});
