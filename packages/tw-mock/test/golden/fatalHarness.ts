// The fatal flow: the scripts of the "TW Mock Golden Fatal" service flow,
// which runs one probe per pass so that a probe whose error try/catch cannot
// catch (see probes.ts, notOnBaw) does not stop the other probes.
//
//   Start -> Probe -> Next -> gateway (pIdx < pCount) -> Probe | Finish -> End
//   Probe has an error boundary event -> Record fatal -> Next
//
// Probe runs the probe tw.local.pIdx in a try/catch and writes its result as
// JSON text to tw.local.pResults[pIdx]: { ok } or { threw } (an error the
// script caught). When the error stops the script, the boundary event
// ("Catch all errors") leads to Record fatal, which writes
// { fatal: "<class>: <message>" } from tw.system.error. Finish joins
// the results into the harness output (harness.ts: harness, count, results),
// writes it to tw.local.resultJson and logs it, so from-log.mjs and
// normalize.mjs read it as they read the main harness.
//
// Every script holds the same probe list, so the index of a result names its
// probe in every step.

import { HELPERS, LOG_CHUNK, LOG_MARKER, PROBE_MARKER } from './harness';
import { PROBES, type Probe } from './probes';

/** Changes when the fatal flow's scripts change in a way that makes older raw results incomparable. */
export const FATAL_HARNESS_VERSION = 1;

/** Logged by Record fatal (`TW_MOCK_GOLDEN_FATAL_CAUGHT <index> <id>`): the boundary event caught the error of that probe. */
export const FATAL_CAUGHT_MARKER = 'TW_MOCK_GOLDEN_FATAL_CAUGHT';

/**
 * The calibration round: a safe probe, a probe measured as fatal on BAW 23.0.2
 * (a fraction to an Integer field: TeamWorksException Type mismatch), a safe
 * probe. It shows whether the error boundary event catches such an error and
 * whether the flow goes on after it.
 */
export const CALIBRATION_PROBES: readonly Probe[] = [
  { id: 'fatal-calibration-safe-1', question: 'Calibration: a safe probe before the fatal one.', code: 'return { sum: 1 + 1 };' },
  {
    id: 'fatal-calibration-type-mismatch',
    question: 'Calibration: a fraction to an Integer field (fatal on BAW 23.0.2 in the main harness).',
    code: String.raw`var b = new tw.object.GoldenItem();
b.qty = 2.7;
return G.d(b.qty);`,
  },
  { id: 'fatal-calibration-safe-2', question: 'Calibration: a safe probe after the fatal one.', code: "return { length: 'abc'.length };" },
];

/** The probes of the full round: every probe marked notOnBaw. */
export function fatalProbes(probes: readonly Probe[] = PROBES): Probe[] {
  return probes.filter((p) => p.notOnBaw !== undefined);
}

export interface FatalScripts {
  /** The script task "Probe". */
  probe: string;
  /** The script task "Record fatal" (after the error boundary event of Probe). */
  record: string;
  /** The script task "Next". */
  next: string;
  /** The script task "Finish". */
  finish: string;
}

/** A service flow built on the fatal flow's loop: its name and the value of "flow" in its output. */
export interface LoopFlow {
  title: string;
  flow: string;
}

export const FATAL_FLOW: LoopFlow = { title: 'TW Mock Golden Fatal', flow: 'fatal' };

export function header(step: string, loop: LoopFlow = FATAL_FLOW): string {
  return [
    `// ${loop.title} ${FATAL_HARNESS_VERSION}, script task "${step}": generated from packages/tw-mock/test/golden/. Synthetic probes only.`,
    `// Paste the whole text into the script of that task in the "${loop.title}" service flow.`,
  ].join('\n');
}

export function idList(probes: readonly { id: string }[]): string {
  return 'var ids = [\n' + probes.map((p) => '  ' + JSON.stringify(p.id)).join(',\n') + '\n];';
}

/** The four scripts of the fatal flow for these probes. */
export function buildFatalScripts(probes: readonly Pick<Probe, 'id' | 'code'>[], loop: LoopFlow = FATAL_FLOW): FatalScripts {
  if (probes.length === 0) throw new Error('the fatal flow needs at least one probe.');
  const ids = idList(probes);

  const cases = probes
    .map((probe, i) => {
      const body = probe.code
        .split('\n')
        .map((line) => '    ' + line)
        .join('\n');
      return `  case ${i}:\n    run = function () {\n${body}\n    };\n    break;`;
    })
    .join('\n');

  const probe = String.raw`${header('Probe', loop)}
${HELPERS}${ids}
// pIdx and pResults are declared; only a value of their own is checked here.
if (tw.local.pIdx === undefined || tw.local.pIdx === null) { tw.local.pIdx = 0; }
if (tw.local.pResults === undefined || tw.local.pResults === null) { tw.local.pResults = new tw.object.listOf.String(); }
tw.local.pCount = ids.length;
var index = Number(tw.local.pIdx);
var run = null;
switch (index) {
${cases}
}
if (typeof log !== 'undefined' && log !== null) { log.info('${PROBE_MARKER} ' + index + ' ' + ids[index]); }
var result;
if (run === null) {
  result = { threw: { name: 'GoldenHarness', message: 'no probe ' + index } };
} else {
  try { result = { ok: run() }; } catch (e) { result = { threw: G.err(e) }; }
}
var text;
try { text = G.json(result, 0); } catch (e) { text = G.json({ threw: G.err(e) }, 0); }
tw.local.pResults[index] = text;
`;

  const record = String.raw`${header('Record fatal', loop)}
${HELPERS}${ids}
// Runs only when the error boundary event of Probe ("Catch all errors")
// caught an error: the probe tw.local.pIdx stopped its script. With "Catch all
// errors" the boundary event has no error mapping; the error is in
// tw.system.error, a TWDElement:
//   <error type="…TeamWorksJavaScriptException"><cause type="…"> … <cause type="…TeamWorksException">
//     <errorCodeString …>…</errorCodeString> … <cause type="java.lang.Throwable"></cause> …
// The result is { fatal: "<class of the innermost cause>: <its message>" }:
// the innermost cause that has fields of its own (an empty <cause> is a null
// cause), its type attribute, and the first non-empty of FIELDS. It is read
// with xpath first, from the XML text when that fails, and falls back to the
// outermost type.
var index = Number(tw.local.pIdx);
var FIELDS = ['localizedMessage', 'message', 'detailMessage', 'errorCodeString'];
// The prefix 'Runtime error in script ("Process: … ProcessItem: … Type: …" 48:0). ' names the flow and the line, not the error.
G.clip = function (s) {
  s = String(s).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').replace(/^Runtime error in script \("[^"]*" \d+:\d+\)\.\s*/, '');
  return s.length > 120 ? s.substring(0, 120) : s;
};
G.fatalText = function (type, message) {
  var t = String(type === undefined || type === null || type === '' ? 'unknown' : type);
  return message === undefined || message === null || G.clip(message) === '' ? t : t + ': ' + G.clip(message);
};
// 1. xpath on the TWDElement: the last <cause> with child elements is the innermost (the chain nests).
G.byXpath = function (err) {
  var causes = err.xpath('//cause[*]');
  var node = causes.length > 0 ? causes.item(causes.length - 1) : err;
  var type = String(node.getAttribute('type'));
  for (var f = 0; f < FIELDS.length; f++) {
    var hits = node.xpath(FIELDS[f]);
    if (hits.length > 0) {
      var text = hits.item(0).getText();
      if (text !== undefined && text !== null && G.clip(text) !== '') { return G.fatalText(type, text); }
    }
  }
  return G.fatalText(type, null);
};
// 2. The XML text of the TWDElement, parsed here (elements, the type attribute, text).
G.unescape = function (s) {
  return s.replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#([0-9]+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
};
G.parseXml = function (xml) {
  var root = { name: '#root', type: null, text: '', children: [] };
  var stack = [root];
  var re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|([^<]+)/g;
  var m;
  while ((m = re.exec(xml)) !== null) {
    var top = stack[stack.length - 1];
    var all = m[0];
    // Decided on the match text only: an unmatched group may be '' or undefined.
    if (all.indexOf('<![CDATA[') === 0) { top.text += all.substring(9, all.length - 3); continue; }
    if (all.indexOf('<!') === 0 || all.indexOf('<?') === 0) { continue; }
    if (all.charAt(0) !== '<') { top.text += G.unescape(all); continue; }
    if (all.charAt(1) === '/') { if (stack.length > 1) { stack.pop(); } continue; }
    var typeMatch = /\btype\s*=\s*"([^"]*)"/.exec(m[4] || '');
    var el = { name: m[3], type: typeMatch ? G.unescape(typeMatch[1]) : null, text: '', children: [] };
    top.children.push(el);
    if (all.charAt(all.length - 2) !== '/') { stack.push(el); }
  }
  return root.children.length > 0 ? root.children[0] : null;
};
G.byText = function (err) {
  var node = G.parseXml(String(err));
  if (node === null) { throw new Error('no element'); }
  var outer = node;
  for (;;) {
    var next = null;
    for (var c = 0; c < node.children.length; c++) {
      if (node.children[c].name === 'cause' && node.children[c].children.length > 0) { next = node.children[c]; }
    }
    if (next === null) { break; }
    node = next;
  }
  for (var f = 0; f < FIELDS.length; f++) {
    for (var k = 0; k < node.children.length; k++) {
      if (node.children[k].name === FIELDS[f] && G.clip(node.children[k].text) !== '') { return G.fatalText(node.type || outer.type, node.children[k].text); }
    }
  }
  return G.fatalText(node.type || outer.type, null);
};
// 3. The outermost type only.
G.outer = function (err) {
  try { var t = err.getAttribute('type'); if (t !== undefined && t !== null && String(t) !== '') { return G.fatalText(t, null); } } catch (e) {}
  var m = /^\s*<[A-Za-z_][\w.:-]*[^>]*?\btype\s*=\s*"([^"]*)"/.exec(String(err));
  return G.fatalText(m ? G.unescape(m[1]) : Object.prototype.toString.call(err), null);
};
var fatal = null;
var via = 'none';
var systemError = null;
try { systemError = tw.system.error; } catch (e) { fatal = 'tw.system.error threw ' + G.err(e).name; via = 'threw'; }
if (fatal === null && (systemError === undefined || systemError === null)) { fatal = 'unknown: tw.system.error is empty'; via = 'empty'; }
if (fatal === null) { try { fatal = G.byXpath(systemError); via = 'xpath'; } catch (e) { fatal = null; } }
// xpath found a class but no message: the text may hold it.
if (fatal === null || fatal.indexOf(': ') < 0) {
  try { var fromText = G.byText(systemError); if (fatal === null || fromText.indexOf(': ') >= 0) { fatal = fromText; via = 'text'; } } catch (e) {}
}
if (fatal === null) { try { fatal = G.outer(systemError); via = 'outer'; } catch (e) { fatal = 'unknown'; via = 'none'; } }
if (typeof log !== 'undefined' && log !== null) { log.info('${FATAL_CAUGHT_MARKER} ' + index + ' ' + ids[index] + ' via=' + via); }
if (tw.local.pResults === undefined || tw.local.pResults === null) { tw.local.pResults = new tw.object.listOf.String(); }
tw.local.pResults[index] = G.json({ fatal: fatal }, 0);
`;

  const next = `${header('Next', loop)}
tw.local.pIdx = tw.local.pIdx + 1;
`;

  const finish = String.raw`${header('Finish', loop)}
${HELPERS}${ids}
// Joins the results into the output of the golden harness (harness.ts).
// "expected" is the number of probes: normalize.mjs refuses a run with fewer results.
var count = tw.local.pResults === undefined || tw.local.pResults === null ? 0 : tw.local.pResults.listLength;
if (count > ids.length) { count = ids.length; }
var text = '{"harness":' + ${FATAL_HARNESS_VERSION} + ',"flow":' + G.quote(${JSON.stringify(loop.flow)}) + ',"expected":' + ids.length + ',"count":' + count + ',"results":{';
for (var q = 0; q < count; q++) {
  var one = tw.local.pResults[q];
  if (one === undefined || one === null || String(one) === '') { one = G.json({ missing: true }, 0); }
  text += (q > 0 ? ',' : '') + G.quote(ids[q]) + ':' + String(one);
}
text += '}}';
tw.local.resultJson = text;
if (typeof log !== 'undefined' && log !== null) {
  var size = ${LOG_CHUNK};
  if (text.length <= size) {
    log.info('${LOG_MARKER} ' + text);
  } else {
    var parts = Math.ceil(text.length / size);
    for (var c = 0; c < parts; c++) {
      log.info('${LOG_MARKER} ' + (c + 1) + '/' + parts + ' ' + text.substring(c * size, (c + 1) * size));
    }
  }
}
`;

  return { probe, record, next, finish };
}
