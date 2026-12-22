// The HTML report (`tw-mock test --report`): structure, not a snapshot. A
// temporary project with the synthetic export and test files whose cases
// pass, fail (a script error, a gateway that goes elsewhere), are skipped and
// carry markup in their names. Checked: the Content Security Policy (no
// script, the style by its hash), no URL and nothing that loads, no code
// unless --report-include-code, the numbers, escaping; the results file
// (tw-mock-results/2) and its coverage; the usage errors.
//
// Coverage of the two files: Price Order 1/1 script, 1/2 flows (never
// Unpriced); Ship Order 1/5 scripts, 0/2 pre/post, 0/8 flows. Together
// 2/8 scripts (pre/post included), 1/10 flows.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESULTS_SCHEMA, renderReport, runCli, type TestResults } from '../src/index';

let twxBytes: Uint8Array;
let dir: string;

beforeAll(async () => {
  twxBytes = await syntheticTwxBytes({ scripting: true, scenarios: true });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'tw-mock-report-'));
  mkdirSync(path.join(dir, 'exports'));
  writeFileSync(path.join(dir, 'exports', 'OrderApp.twx'), twxBytes);
  write(
    'tests/price.tw.yaml',
    'service: Price Order',
    'cases:',
    '  - name: surcharge',
    '    local: { amount: 100 }',
    '    script: Compute Total',
    '    expect: { local: { total: 120 } }',
    '  - name: wrong way',
    '    local: { amount: 1 }',
    '    steps: [ { script: Compute Total }, { gateway: Has Total? } ]',
    '    expect: { path: Unpriced }',
    '  - name: \'<b onclick="x()">bold</b> & co\'',
    '    skip: waits for <the> rates',
    '    script: Compute Total',
  );
  write('tests/ship.tw.yaml', 'service: Ship Order', 'cases:', '  - name: fails', '    script: Fail', '    expect: { local: {} }');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(file: string, ...lines: string[]): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), `${lines.join('\n')}\n`);
}

async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCli(['test', ...argv], { stdout: (t) => (out += t), stderr: (t) => (err += t) }, { cwd: dir });
  return { code, out, err };
}

const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');

/** The value of the summary card with this label. */
function cardValue(html: string, label: string): string | undefined {
  return new RegExp(`<div class="value">([^<]*)</div><div class="label">${label}</div>`).exec(html)?.[1];
}

describe('tw-mock test --report', () => {
  it('writes one page with a strict policy: no script, its style by hash, nothing that loads', async () => {
    const { code, out, err } = await run('--report', 'reports/out.html');
    expect(err).toBe('');
    expect(code).toBe(1);
    expect(out).toContain('Coverage: 2/8 scripts, 1/10 gateway flows (details in reports/out.html)\n');
    const html = read('reports/out.html');
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en">')).toBe(true);

    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    expect(csp).toContain(`style-src 'sha256-${createHash('sha256').update(style, 'utf8').digest('base64')}'`);

    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<(script|link|img|iframe|object|embed|form|base|svg)\b/i);
    // No attribute that loads, links, styles or runs anything, in any tag.
    expect(html).not.toMatch(/<[a-z][^>]*\s(src|href|style|action|on\w+)=/i);
    expect(html).not.toMatch(/@import|url\(/i);
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('@media print');
  });

  it('shows the counts, the failures as on the terminal and the coverage; escapes every name', async () => {
    const { out } = await run('--report', 'out.html');
    const html = read('out.html');
    expect(cardValue(html, 'passed')).toBe('1');
    expect(cardValue(html, 'failed')).toBe('2');
    expect(cardValue(html, 'errors')).toBe('0');
    expect(cardValue(html, 'skipped')).toBe('1');
    expect(cardValue(html, 'scripts covered')).toBe('25%');
    expect(cardValue(html, 'gateway flows covered')).toBe('10%');

    // The failure sentences are the terminal's.
    for (const sentence of ['Script &quot;Fail&quot; of service &quot;Ship Order&quot; failed at line 2: missingHelper is not defined', 'Has Total? went to']) {
      expect(html).toContain(sentence.replace(/&quot;/g, '"'));
    }
    expect(out).toContain('Script "Fail" of service "Ship Order" failed at line 2: missingHelper is not defined');
    // A detail without code is shown; the ones that quote code are not.
    expect(html).toContain('&quot;Unpriced&quot; is the default flow: adjust local so that no condition holds'.replace(/&quot;/g, '"'));
    expect(html).not.toContain('missingHelper(weight)');
    expect(html).not.toContain('tested:');
    expect(html).not.toContain('tw.local.total &gt; 0');

    // Names are text: markup in a case name or a skip reason is escaped.
    expect(html).toContain('&lt;b onclick="x()"&gt;bold&lt;/b&gt; &amp; co');
    expect(html).not.toContain('<b onclick');
    expect(html).toContain('waits for &lt;the&gt; rates');

    // Coverage: per object, with what never ran and which flows were never taken.
    expect(html).toContain('<h3>service "Price Order"</h3>');
    expect(html).toContain('<h3>service "Ship Order"</h3>');
    expect(html).toMatch(/<h4>Never ran<\/h4><ul>.*<li>script "Log Step"<\/li>/);
    expect(html).toContain('<h4>Never taken</h4>');
    expect(html).toContain('id="skipped"');
    expect(html).not.toContain('no test file');
  });

  it('--report-include-code quotes the script line and the conditions; the results file still holds no code', async () => {
    await run('--report', 'out.html', '--report-include-code');
    const html = read('out.html');
    expect(html).toContain('2 | missingHelper(weight);');
    expect(html).toContain('tested: tw.local.total &gt; 0 → true');
    expect(html).toContain('This report quotes script code');
    const results = read('.tw-mock/tw-mock-results.json');
    expect(results).not.toContain('missingHelper(weight)');
    expect(results).not.toContain('tested:');
    expect(results).not.toContain('detailsWithCode');
  });

  it('writes tw-mock-results/2: the exports, coverage, and the details without code', async () => {
    const results = (await json()) as TestResults;
    expect(results.schema).toBe(RESULTS_SCHEMA);
    expect(RESULTS_SCHEMA).toBe('tw-mock-results/2');
    expect(results.exports).toEqual([{ file: 'exports/OrderApp.twx', name: expect.any(String), acronym: expect.any(String), snapshot: expect.anything(), branch: expect.anything() }]);
    expect(results.coverage.all).toBe(false);
    expect(results.coverage.objects.map((o) => [o.name, o.tested])).toEqual([
      ['Price Order', true],
      ['Ship Order', true],
    ]);
    const wrong = results.files[0].cases.find((c) => c.name === 'wrong way');
    expect(wrong?.details).toEqual(['"Unpriced" is the default flow: adjust local so that no condition holds']);
  });

  it('--coverage-all also lists the objects no test file names, at 0 %', async () => {
    const { out } = await run('--report', 'out.html', '--coverage-all', '--no-results');
    const html = read('out.html');
    expect(html).toContain('service "Quote Order"</h3>'.replace('</h3>', ' <span class="muted">no test file</span></h3>'));
    expect(out).toMatch(/Coverage: 2\/\d+ scripts, 1\/\d+ gateway flows/);
    expect(out).not.toContain('Coverage: 2/8 scripts');
  });

  it('usage: --report-include-code needs --report; --report needs a file', async () => {
    const a = await run('--report-include-code');
    expect(a.code).toBe(2);
    expect(a.err).toContain('tw-mock: test: --report-include-code needs --report <file.html>.');
    const b = await run('--report');
    expect(b.code).toBe(2);
    expect(b.err).toContain('--report needs a value.');
  });

  it('without --report the summary says how to see the details', async () => {
    const { out } = await run('--no-results');
    expect(out).toContain('Coverage: 2/8 scripts, 1/10 gateway flows (run with --report for details)\n');
  });
});

/** The --json document of a run in the project. */
async function json(): Promise<unknown> {
  const { out } = await run('--json', '--no-results');
  return JSON.parse(out);
}

describe('renderReport', () => {
  const empty: TestResults = {
    schema: RESULTS_SCHEMA,
    version: '0.0.0',
    startedAt: '2026-12-22T09:15:00.000Z',
    durationMs: 12,
    summary: { files: 0, fileErrors: 0, cases: 0, passed: 0, failed: 0, errors: 0, skipped: 0, filteredOut: 0, snapshots: { written: 0, updated: 0, matched: 0, changed: 0, missing: 0 } },
    exports: [],
    coverage: { all: false, scripts: { covered: 0, total: 0 }, assignments: { covered: 0, total: 0 }, flows: { covered: 0, total: 0 }, objects: [] },
    files: [],
  };

  it('renders a run with nothing in it, in UTC whatever the time zone', () => {
    const html = renderReport(empty);
    expect(html).toContain('<title>tw-mock test report</title>');
    expect(html).toContain('2026-12-22 09:15 UTC');
    expect(cardValue(html, 'scripts covered')).toBe('–');
    expect(html).toContain('No test file was run.');
  });

  it('shows code only when asked, even when the document holds it', () => {
    const doc: TestResults = {
      ...empty,
      files: [
        {
          file: 'tests/a.tw.yaml',
          twx: 'exports/A.twx',
          object: { kind: 'service', name: 'A', id: '1.a' },
          problems: [],
          cases: [
            {
              name: 'c',
              status: 'failed',
              skipReason: null,
              durationMs: 1,
              failures: ['It failed.'],
              details: ['plain detail'],
              detailsWithCode: ['3 | secretLogic();', 'plain detail'],
              warnings: ['a warning'],
              snapshot: null,
              ran: [],
              thrown: null,
              scriptError: null,
              calls: {},
            },
          ],
        },
      ],
    };
    expect(renderReport(doc)).not.toContain('secretLogic');
    expect(renderReport(doc)).toContain('plain detail');
    expect(renderReport(doc, { includeCode: true })).toContain('3 | secretLogic();');
    expect(renderReport(doc)).toContain('<h2>Warnings</h2>');
  });
});
