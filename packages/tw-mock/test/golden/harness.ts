// The golden harness: one ES5 script that runs every probe and writes the
// results as JSON to tw.local.resultJson. The same text runs in the script
// task of the "TW Mock Golden" service flow on a BAW server and in tw-mock
// (golden.test.ts), so both sides run identical code.
//
// The harness does not rely on JSON (a probe measures it): it serializes the
// results itself. Every probe runs in its own try/catch.

import type { Probe } from './probes';

/** Changes when the harness or a probe changes in a way that makes older raw results incomparable. */
export const HARNESS_VERSION = 1;

/**
 * The harness also logs the result with log.info: one line `TW_MOCK_GOLDEN_RESULT <json>`, or,
 * when longer than LOG_CHUNK characters, numbered parts `TW_MOCK_GOLDEN_RESULT 1/3 <part>`.
 * The JSON is ASCII only (G.quote escapes the rest), so parts can be cut anywhere.
 * from-log.mjs joins them again.
 */
export const LOG_MARKER = 'TW_MOCK_GOLDEN_RESULT';
export const LOG_CHUNK = 4000;
/** Logged before each probe (`TW_MOCK_GOLDEN_PROBE <id>`): the last one names the probe that stopped the script. */
export const PROBE_MARKER = 'TW_MOCK_GOLDEN_PROBE';

/** The helpers every probe may use (G.d, G.attempt, G.json …); the fatal flow scripts (fatalHarness.ts) use them too. */
export const HELPERS = String.raw`var G = {};
G.global = (function () { return this; })();
G.d = function (v) {
  var t = typeof v;
  var r = { type: t, cls: Object.prototype.toString.call(v) };
  if (v === null || t === 'boolean' || t === 'string') {
    r.value = v;
  } else if (t === 'number') {
    r.value = isFinite(v) ? v : String(v);
  } else if (r.cls === '[object JavaObject]') {
    // Only a Java object is asked for getClass: on a BAW object, a member it
    // lacks may be fatal (see probes.ts).
    try {
      if (typeof v.getClass === 'function') {
        r.java = String(v.getClass().getName());
        if (r.java === 'java.lang.String') { r.value = String(v); }
      }
    } catch (e) {}
  }
  return r;
};
G.err = function (e) {
  var r = { name: e !== null && e !== undefined && e.name ? String(e.name) : typeof e };
  try { r.message = String(e !== null && e !== undefined && e.message !== undefined ? e.message : e).substring(0, 200); } catch (x) {}
  try { if (e && e.javaException) { r.java = String(e.javaException.getClass().getName()); } } catch (x) {}
  return r;
};
G.attempt = function (fn) {
  try { return { ok: fn() }; } catch (e) { return { threw: G.err(e) }; }
};
G.keys = function (o) {
  var r = [];
  if (o === null || o === undefined) { return r; }
  for (var k in o) { if (r.length < 40) { r.push(String(k)); } }
  return r;
};
G.own = function (o) {
  var r = [];
  if (o === null || o === undefined) { return r; }
  for (var k in o) { if (r.length < 40 && Object.prototype.hasOwnProperty.call(o, k)) { r.push(String(k)); } }
  return r;
};
G.types = function (o, names) {
  var r = {};
  for (var i = 0; i < names.length; i++) {
    try { r[names[i]] = typeof o[names[i]]; } catch (e) { r[names[i]] = 'threw ' + G.err(e).name; }
  }
  return r;
};
G.syntax = function (src) {
  var f;
  try { f = new Function(src); } catch (e) { return { compiles: false, error: G.err(e) }; }
  try { return { compiles: true, value: G.d(f()) }; } catch (e2) { return { compiles: true, runError: G.err(e2) }; }
};
G.list = function (a) {
  var l = new tw.object.listOf.String();
  for (var i = 0; i < a.length; i++) { l[i] = a[i]; }
  return l;
};
G.quote = function (s) {
  s = String(s);
  var out = '"';
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    var n = s.charCodeAt(i);
    if (c === '"' || c === '\\') { out += '\\' + c; }
    else if (n < 32 || n > 126) { var h = n.toString(16); out += '\\u' + '0000'.substring(h.length) + h; }
    else { out += c; }
  }
  return out + '"';
};
G.json = function (v, depth) {
  var t = typeof v;
  if (v === null || t === 'undefined') { return 'null'; }
  if (t === 'number') { return isFinite(v) ? String(v) : G.quote(String(v)); }
  if (t === 'boolean') { return v ? 'true' : 'false'; }
  if (t === 'string') { return G.quote(v); }
  if (depth > 10) { return G.quote('<too deep>'); }
  var cls = Object.prototype.toString.call(v);
  var parts = [];
  if (cls === '[object Array]') {
    for (var i = 0; i < v.length; i++) { parts.push(G.json(v[i], depth + 1)); }
    return '[' + parts.join(',') + ']';
  }
  if (cls !== '[object Object]') { return G.quote('<' + cls + '>'); }
  for (var k in v) {
    if (Object.prototype.hasOwnProperty.call(v, k) && typeof v[k] !== 'undefined' && typeof v[k] !== 'function') {
      parts.push(G.quote(k) + ':' + G.json(v[k], depth + 1));
    }
  }
  return '{' + parts.join(',') + '}';
};
`;

/** The harness text: ES5, to paste into the script task (or to run in tw-mock). Probes marked notOnBaw are left out. */
export function buildHarness(all: readonly Probe[]): string {
  // A probe marked notOnBaw would stop the whole script on BAW.
  const probes = all.filter((p) => p.notOnBaw === undefined);
  const lines: string[] = [];
  lines.push('// TW Mock Golden harness ' + HARNESS_VERSION + ': generated from packages/tw-mock/test/golden/probes.ts. Synthetic probes only.');
  lines.push('// Paste into the script task of the "TW Mock Golden" service flow; it writes tw.local.resultJson.');
  lines.push(HELPERS);
  lines.push('var probes = [];');
  for (const probe of probes) {
    const body = probe.code
      .split('\n')
      .map((line) => '  ' + line)
      .join('\n');
    lines.push(`probes.push({ id: ${JSON.stringify(probe.id)}, run: function () {\n${body}\n} });`);
  }
  lines.push(String.raw`var results = {};
var order = [];
var logs = typeof log !== 'undefined' && log !== null && typeof log.info === 'function';
for (var p = 0; p < probes.length; p++) {
  // When a probe stops the script (an error try/catch cannot catch), the last of these lines names it.
  if (logs) { log.info('${PROBE_MARKER} ' + probes[p].id); }
  var result;
  try { result = { ok: probes[p].run() }; } catch (e) { result = { threw: G.err(e) }; }
  results[probes[p].id] = result;
  order.push(probes[p].id);
}
var text = '{"harness":' + ${HARNESS_VERSION} + ',"count":' + order.length + ',"results":{';
for (var q = 0; q < order.length; q++) {
  var one;
  try { one = G.json(results[order[q]], 0); } catch (e) { one = G.json({ threw: G.err(e) }, 0); }
  text += (q > 0 ? ',' : '') + G.quote(order[q]) + ':' + one;
}
text += '}}';
tw.local.resultJson = text;
if (logs) {
  var size = ${LOG_CHUNK};
  if (text.length <= size) {
    log.info('${LOG_MARKER} ' + text);
  } else {
    var parts = Math.ceil(text.length / size);
    for (var c = 0; c < parts; c++) {
      log.info('${LOG_MARKER} ' + (c + 1) + '/' + parts + ' ' + text.substring(c * size, (c + 1) * size));
    }
  }
}`);
  return lines.join('\n') + '\n';
}
