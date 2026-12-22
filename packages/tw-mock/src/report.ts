// The HTML report of a `tw-mock test` run: one file that holds everything
// it needs, to show to someone who does not run tw-mock (a manager, a
// reviewer) or to keep as a CI artifact. renderReport(results) takes the
// results document (results.ts) and returns the page as text; it runs
// without Node (a GitHub Action and the browser extension can call it).
//
//   - No request leaves the page: no font, no CDN, no analytics, no link to
//     another site. The page has no script at all (script-src 'none'); its
//     styles are one inline <style> allowed by its hash; images and fonts
//     only as data: URIs (there are none). Light and dark follow the
//     system's setting; it prints on white.
//   - Every text from the export or a test file is escaped; nothing from
//     them becomes markup or an attribute that loads anything.
//   - No script or condition text unless `includeCode`: a failure's quoted
//     script line and the conditions a gateway tested are left out (a report
//     is shared; script code can hold business logic), as twx-diff leaves
//     code out of its markdown unless asked. The failure sentences are the
//     terminal's; they hold the values of the test, never a dump of tw.local.

import { itemsOf, percent, type CoverageCount, type ObjectCoverage, type ResultsCase, type ResultsFile, type TestResults } from './results';
import { sha256Base64 } from './sha256';

export interface ReportOptions {
  /** Show the script lines and conditions the terminal quotes below a failure (default false). */
  includeCode?: boolean;
  /** The page's title (default "tw-mock test report: <app>"). */
  title?: string;
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The Content Security Policy of the page: no script, its one inline stylesheet by hash, nothing loaded. */
export function reportContentSecurityPolicy(style: string): string {
  return [
    "default-src 'none'",
    "script-src 'none'",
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

/** The report as an HTML document. */
export function renderReport(results: TestResults, options: ReportOptions = {}): string {
  const style = STYLE;
  if (/<\/style/i.test(style)) throw new Error('The report styles hold "</style".');
  const title = options.title ?? `tw-mock test report${appName(results) ? `: ${appName(results)}` : ''}`;
  const body = [header(results, title, options), cards(results), placeholders(results), cases(results, options), impact(results), coverage(results), emptyScripts(results), skipped(results), warnings(results), footer(results, options)].filter(Boolean).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeAttr(reportContentSecurityPolicy(style))}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="tw-mock ${escapeAttr(results.version)}">
<title>${escapeText(title)}</title>
<style>${style}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function appName(results: TestResults): string {
  const names = [...new Set(results.exports.map((e) => e.name ?? e.file))];
  return names.join(', ');
}

/** "2026-12-22 09:15 UTC": the same text wherever the report is opened. */
function dateText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

const seconds = (ms: number) => (ms < 1 ? '<1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);

function header(results: TestResults, title: string, options: ReportOptions): string {
  const exports = results.exports.map((e) => {
    const parts = [e.name ?? e.file, e.acronym ? `(${e.acronym})` : '', e.snapshot ? `snapshot ${e.snapshot}` : e.branch ? `branch ${e.branch}` : '', e.name ? `· ${e.file}` : ''].filter(Boolean);
    return `<li>${escapeText(parts.join(' '))}</li>`;
  });
  return `<header>
<h1>${escapeText(title)}</h1>
<dl class="meta">
<dt>Export${results.exports.length === 1 ? '' : 's'}</dt><dd>${exports.length > 0 ? `<ul class="plain">${exports.join('')}</ul>` : 'none could be opened'}</dd>
<dt>Run</dt><dd>${escapeText(dateText(results.startedAt))}, ${escapeText(seconds(results.durationMs))}</dd>
<dt>tw-mock</dt><dd>${escapeText(results.version)}</dd>
<dt>Code</dt><dd>${options.includeCode ? 'script lines and conditions quoted below failures' : 'left out (tw-mock test --report-include-code quotes it)'}</dd>
</dl>
</header>`;
}

function card(label: string, value: string, note: string, tone: string): string {
  return `<div class="card ${tone}"><div class="value">${escapeText(value)}</div><div class="label">${escapeText(label)}</div>${note ? `<div class="note">${escapeText(note)}</div>` : ''}</div>`;
}

function percentText(count: CoverageCount): string {
  const p = percent(count);
  return p === null ? '–' : `${p}%`;
}

function cards(results: TestResults): string {
  const s = results.summary;
  const c = results.coverage;
  const scripts = { covered: c.scripts.covered + c.assignments.covered, total: c.scripts.total + c.assignments.total };
  const errors = s.errors + s.fileErrors;
  return `<section class="cards" aria-label="Summary">
${card('passed', String(s.passed), `of ${plural(s.cases, 'case')}${s.filteredOut > 0 ? ` (${s.filteredOut} filtered out)` : ''}`, 'pass')}
${card('failed', String(s.failed), '', s.failed > 0 ? 'fail' : 'neutral')}
${card('errors', String(errors), s.fileErrors > 0 ? `${plural(s.fileErrors, 'test file')} could not be used` : 'cases that cannot run as written', errors > 0 ? 'fail' : 'neutral')}
${card('skipped', String(s.skipped), 'by a skip: in the test file', s.skipped > 0 ? 'skip' : 'neutral')}
${card('scripts covered', percentText(scripts), `${scripts.covered} of ${scripts.total} (server scripts, pre/post assignments)`, 'neutral')}
${card('gateway flows covered', percentText(c.flows), `${c.flows.covered} of ${c.flows.total}`, 'neutral')}
</section>`;
}

const STATUS: Record<ResultsCase['status'], { mark: string; text: string }> = {
  passed: { mark: '✓', text: 'passed' },
  failed: { mark: '✗', text: 'failed' },
  error: { mark: '!', text: 'cannot run' },
  skipped: { mark: '○', text: 'skipped' },
};

function objectLabel(o: { kind: 'service' | 'process'; name: string }): string {
  return `${o.kind} ${JSON.stringify(o.name)}`;
}

function cases(results: TestResults, options: ReportOptions): string {
  const files = results.files.map((f) => fileSection(f, options));
  return `<section id="cases">
<h2>Test cases</h2>
${files.length > 0 ? files.join('\n') : '<p>No test file was run.</p>'}
</section>`;
}

function fileSection(f: ResultsFile, options: ReportOptions): string {
  const head = `<h3><span class="file">${escapeText(f.file)}</span>${f.object ? ` <span class="object">${escapeText(objectLabel(f.object))}</span>` : ''}</h3>`;
  const problems =
    f.problems.length > 0
      ? `<div class="problems"><p><strong>This test file could not be used:</strong></p><ul>${f.problems.map((p) => `<li>${escapeText(`${p.line !== undefined ? `line ${p.line}:${p.column}: ` : ''}${p.message}`)}</li>`).join('')}</ul></div>`
      : '';
  if (f.cases.length === 0) return `<article class="test-file">\n${head}\n${problems || '<p class="muted">No case ran (filtered out).</p>'}\n</article>`;
  const rows = f.cases.map((c) => caseRow(c, options));
  return `<article class="test-file">
${head}${problems ? `\n${problems}` : ''}
<table>
<thead><tr><th scope="col">Status</th><th scope="col">Case</th><th scope="col" class="num">Time</th><th scope="col">Result</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
</article>`;
}

function caseRow(c: ResultsCase, options: ReportOptions): string {
  const st = STATUS[c.status];
  const tag = c.snapshot === 'written' ? ' (snapshot written)' : c.snapshot === 'updated' ? ' (snapshot updated)' : c.snapshot === 'matched' ? ' (snapshot)' : '';
  const details = options.includeCode && c.detailsWithCode ? c.detailsWithCode : c.details;
  const text: string[] = [];
  if (c.status === 'skipped') text.push(`<p>${escapeText(c.skipReason ?? '')}</p>`);
  for (const f of c.failures) text.push(`<p class="failure">${escapeText(f)}</p>`);
  if (c.status !== 'passed' && c.status !== 'skipped' && details.length > 0) text.push(`<ul class="details">${details.map((d) => `<li>${escapeText(d)}</li>`).join('')}</ul>`);
  if (c.status === 'passed' && c.snapshot === 'missing') text.push('<p class="muted">No expectation and no snapshot.</p>');
  return `<tr class="${c.status}"><td class="status"><span class="mark" aria-hidden="true">${st.mark}</span> ${st.text}</td><td>${escapeText(c.name)}${tag ? `<span class="muted">${escapeText(tag)}</span>` : ''}</td><td class="num">${c.status === 'skipped' ? '' : escapeText(seconds(c.durationMs))}</td><td>${text.join('')}</td></tr>`;
}

function bar(count: CoverageCount): string {
  const p = percent(count);
  return `<span class="bar" aria-hidden="true"><span class="fill w${p ?? 0}"></span></span>`;
}

function countText(label: string, count: CoverageCount): string {
  return `${count.covered}/${count.total} ${label}`;
}

const SCRIPT_KIND: Record<string, string> = { script: 'script', preAssignment: 'pre-assignment', postAssignment: 'post-assignment' };

function coverage(results: TestResults): string {
  const c = results.coverage;
  const objects = c.objects.map(objectCoverage);
  return `<section id="coverage">
<h2>Coverage</h2>
<p class="muted">What the cases ran of each ${c.all ? 'service and BPD of the export (--coverage-all)' : 'service and BPD a test file names'}: server scripts, pre/post assignments, and the flows of exclusive gateways with a condition that a decision can take. A script counts when a case ran it (also when it failed); a flow when a gateway decision took it.</p>
${objects.length > 0 ? objects.join('\n') : '<p>No service or BPD was tested.</p>'}
</section>`;
}

function objectCoverage(o: ObjectCoverage): string {
  const all = itemsOf(o);
  const counts = [countText(o.scripts.total === 1 ? 'script' : 'scripts', o.scripts), countText('pre/post', o.assignments), countText(o.flows.total === 1 ? 'flow' : 'flows', o.flows)].join(' · ');
  const notRun = o.notRun.map((s) => `<li>${escapeText(`${SCRIPT_KIND[s.kind]} ${JSON.stringify(s.node.name || s.node.id)}`)}</li>`);
  const notTaken = o.notTaken.map((f) => `<li>${escapeText(`${f.gateway.name || f.gateway.id} → ${f.flow.targetName || f.flow.name || f.flow.id}${f.flow.name && f.flow.name !== f.flow.targetName ? ` (flow ${JSON.stringify(f.flow.name)})` : ''}${f.flow.isDefault ? ' (default flow)' : ''}`)}</li>`);
  const lists = [notRun.length > 0 ? `<div><h4>Never ran</h4><ul>${notRun.join('')}</ul></div>` : '', notTaken.length > 0 ? `<div><h4>Never taken</h4><ul>${notTaken.join('')}</ul></div>` : ''].filter(Boolean);
  return `<article class="object-coverage${o.tested ? '' : ' untested'}">
<div class="object-head"><h3>${escapeText(objectLabel(o))}${o.toolkit ? ` <span class="muted">toolkit ${escapeText(o.toolkit)}</span>` : ''}${o.tested ? '' : ' <span class="muted">no test file</span>'}</h3><span class="pct">${escapeText(percentText(all))}</span></div>
${bar(all)}
<p class="counts">${escapeText(counts)}</p>
${lists.length > 0 ? `<div class="uncovered">${lists.join('')}</div>` : all.total > 0 ? '<p class="muted">Everything ran.</p>' : '<p class="muted">Nothing to count.</p>'}
</article>`;
}

/** The empty server script tasks of the objects in the coverage: nothing to test, not counted. */
function emptyScripts(results: TestResults): string {
  const items = results.coverage.objects.flatMap((o) => (o.empty ?? []).map((e) => `<li>${escapeText(`${objectLabel(o)} › ${JSON.stringify(e.node.name || e.node.id)}`)}</li>`));
  if (items.length === 0) return '';
  return `<section id="empty-scripts">
<h2>Empty scripts</h2>
<p class="muted">Script tasks with no script: nothing to test, and not counted in the coverage.</p>
<ul>${items.join('')}</ul>
</section>`;
}

function skipped(results: TestResults): string {
  const byReason = new Map<string, string[]>();
  for (const f of results.files) for (const c of f.cases) if (c.status === 'skipped') byReason.set(c.skipReason ?? '', [...(byReason.get(c.skipReason ?? '') ?? []), `${c.name} (${f.file})`]);
  if (byReason.size === 0) return '';
  const items = [...byReason.entries()]
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    .map(([reason, list]) => `<li><strong>${escapeText(reason || '(no reason)')}</strong> <span class="muted">${plural(list.length, 'case')}</span><ul>${list.map((n) => `<li>${escapeText(n)}</li>`).join('')}</ul></li>`);
  return `<section id="skipped">
<h2>Skipped cases</h2>
<p class="muted">A case with skip: in its test file does not run; it is never counted as passed.</p>
<ul>${items.join('')}</ul>
</section>`;
}

/** The cases that ran with scaffold's values only: one line under the cards. */
function placeholders(results: TestResults): string {
  const n = results.summary.placeholders ?? 0;
  if (n === 0) return '';
  return `<p class="note-line" id="placeholders"><strong>${escapeText(`${plural(n, 'case')} ran with placeholder values only`)}</strong> (as tw-mock scaffold wrote them): replace them with realistic values; snapshots only catch changes on the paths these values take.</p>`;
}

const STEP_KIND: Record<string, string> = { script: 'script', preAssignment: 'pre-assignment', postAssignment: 'post-assignment', gateway: 'gateway', call: 'call' };

/** The steps that read what a failed or changed case wrote (impact warnings), by case. */
function impact(results: TestResults): string {
  const items: string[] = [];
  for (const f of results.files) {
    for (const c of f.cases) {
      if (!c.impact || c.impact.length === 0) continue;
      const rows = c.impact.map((i) => {
        const readers = i.readers.map((r) => {
          const where = (x: { file: string; line: number | null }) => `${x.file}${x.line !== null ? `:${x.line}` : ''}`;
          const parts = [r.case ? `its case: ${where(r.case)}` : 'no case of its own', r.with ? `runs with it in ${JSON.stringify(r.with.name)} (${where(r.with)})` : ''].filter(Boolean).join('; ');
          const inputs = r.inputs && r.inputs.length > 0 ? ` (input ${r.inputs.map((x) => `'${x}'`).join(', ')})` : '';
          return `<li>${escapeText(`${STEP_KIND[r.kind] ?? r.kind} ${JSON.stringify(r.node.name || r.node.id)}${inputs}`)} <span class="muted">${escapeText(parts)}</span></li>`;
        });
        return `<li>${escapeText(`${i.path} (written by ${STEP_KIND[i.writer.kind] ?? i.writer.kind} ${JSON.stringify(i.writer.node.name || i.writer.node.id)})`)} is read by:<ul>${readers.join('')}</ul></li>`;
      });
      const what = c.status === 'failed' ? 'failed' : c.snapshot === 'updated' ? 'snapshot updated' : 'snapshot changed';
      items.push(`<li><strong>${escapeText(c.name)}</strong> <span class="muted">${escapeText(`${f.file}, ${what}`)}</span><ul>${rows.join('')}</ul></li>`);
    }
  }
  if (items.length === 0) return '';
  return `<section id="impact">
<h2>Impact</h2>
<p class="muted">The cases of this run that failed or whose snapshot changed, and the other steps that read what they wrote. Each of those runs in its own case with its own fixed input, so it stays green: check it, or add a chain case (tw-mock scaffold --add-missing writes them).</p>
<ul>${items.join('')}</ul>
</section>`;
}

function warnings(results: TestResults): string {
  const byText = new Map<string, string[]>();
  for (const f of results.files) for (const c of f.cases) for (const w of c.warnings) byText.set(w, [...(byText.get(w) ?? []), `${c.name} (${f.file})`]);
  if (byText.size === 0) return '';
  const items = [...byText.entries()].map(([w, list]) => `<li>${escapeText(w)} <span class="muted">${escapeText(list.length === 1 ? list[0] : `${plural(list.length, 'case')}: ${list.join(', ')}`)}</span></li>`);
  return `<section id="warnings">
<h2>Warnings</h2>
<ul>${items.join('')}</ul>
</section>`;
}

function footer(results: TestResults, options: ReportOptions): string {
  return `<footer>
<p>Made by tw-mock ${escapeText(results.version)}, which runs the server-side JavaScript of the export in Node with a mock tw: a passing case says what these scripts do with the inputs of the test, not what a BAW server does.${options.includeCode ? ' This report quotes script code: share it as you would the export.' : ''}</p>
</footer>`;
}

/** Width classes for the bars (the policy allows no style attribute): .w0 … .w100. */
const WIDTHS = Array.from({ length: 101 }, (_, i) => `.w${i}{width:${i}%}`).join('');

const STYLE = `:root{color-scheme:light dark;--bg:#fff;--fg:#1d1f23;--muted:#5d6370;--line:#d9dce1;--panel:#f6f7f9;--pass:#1a7f37;--fail:#c62828;--skip:#8a6100;--accent:#2f5bd3;--track:#e3e6eb}
@media (prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e6e8eb;--muted:#9aa1ad;--line:#33373e;--panel:#1d2024;--pass:#4fc26b;--fail:#ff7b72;--skip:#e3b341;--accent:#7aa2ff;--track:#2b2f35}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 20px 48px}
h1{font-size:1.6em;margin:0 0 8px}
h2{font-size:1.25em;margin:36px 0 12px;padding-bottom:6px;border-bottom:1px solid var(--line)}
h3{font-size:1.02em;margin:0}
h4{font-size:.9em;margin:8px 0 4px;color:var(--muted);font-weight:600}
.meta{display:grid;grid-template-columns:max-content 1fr;gap:2px 16px;margin:0;color:var(--muted)}
.meta dt{font-weight:600}.meta dd{margin:0}
ul.plain{list-style:none;margin:0;padding:0}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:24px}
.card{border:1px solid var(--line);border-left-width:4px;border-radius:6px;padding:10px 12px;background:var(--panel)}
.card .value{font-size:1.7em;font-weight:700;line-height:1.2}
.card .label{font-weight:600}
.card .note{font-size:.82em;color:var(--muted)}
.card.pass{border-left-color:var(--pass)}.card.fail{border-left-color:var(--fail)}.card.skip{border-left-color:var(--skip)}.card.neutral{border-left-color:var(--accent)}
.test-file,.object-coverage{margin:16px 0 20px}
.test-file h3 .file{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.95em}
.object{color:var(--muted);font-weight:400}
table{width:100%;border-collapse:collapse;margin-top:8px}
th,td{text-align:left;vertical-align:top;padding:6px 8px;border-bottom:1px solid var(--line)}
th{font-size:.85em;color:var(--muted);font-weight:600}
td.num,th.num{text-align:right;white-space:nowrap}
td.status{white-space:nowrap;font-weight:600}
tr.passed td.status{color:var(--pass)}tr.failed td.status,tr.error td.status{color:var(--fail)}tr.skipped td.status{color:var(--skip)}
td p{margin:0 0 4px}
.failure{white-space:pre-wrap}
.details{margin:2px 0 0;padding-left:18px;color:var(--muted);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.85em;white-space:pre-wrap}
.muted{color:var(--muted);font-weight:400}
.problems{border:1px solid var(--fail);border-radius:6px;padding:4px 12px;margin-top:8px}
.object-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.pct{font-weight:700}
.bar{display:block;height:10px;border-radius:5px;background:var(--track);overflow:hidden;margin:6px 0}
.fill{display:block;height:100%;background:var(--accent)}
.counts{margin:0;color:var(--muted);font-size:.9em}
.uncovered{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:0 20px}
.uncovered ul{margin:0;padding-left:18px}
.untested h3{color:var(--muted)}
.note-line{margin:16px 0 0;padding:8px 12px;border:1px solid var(--line);border-left:4px solid var(--skip);border-radius:6px;background:var(--panel)}
footer{margin-top:40px;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:.85em}
@media print{:root{--bg:#fff;--fg:#000;--muted:#444;--line:#bbb;--panel:#fff;--track:#e6e6e6;--accent:#2f5bd3}body{font-size:11pt}main{max-width:none;padding:0}tr,.card,.object-coverage{break-inside:avoid}h2,h3{break-after:avoid}.bar,.fill{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
${WIDTHS}`;
