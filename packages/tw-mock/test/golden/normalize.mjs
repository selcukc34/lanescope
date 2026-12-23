// Turns the raw output of a BAW server (local/golden/raw-<version>.json, the
// main harness, and when they exist raw-<version>-fatal.json and
// raw-<version>-gateways.json, the loop flows of ROUND2.md; never committed)
// into the golden file test/golden/rhino-<version>.json: probe id -> result,
// gateway case id -> result, nothing of the server. An incomplete run of a
// loop flow (fewer results than its "expected") is refused.
//
//   npm run golden:normalize -w tw-mock -- --baw <version>
//
// What is dropped or shortened:
//   - everything but the results (the harness version stays);
//   - an error (threw, and error or runError of a syntax probe) keeps its name, its Java class and the first 120 characters
//     of its message, with URLs, file paths and "in service …" parts removed;
//   - a value that looks like a date or a time (ISO text, a time stamp of
//     today's range) is replaced by its type: the probes return none, this
//     is a second guard.
// The file is checked afterwards: no URL, path, e-mail address, host name
// pattern or date may be left (see check()).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..', '..');

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const PATH_RE = /(?:[A-Za-z]:)?(?:[\\/][\w.@~-]+){2,}[\\/]?/g;
// 'Runtime error in script ("Process: … ProcessItem: …" 48:0). ' names the flow and the line, not the error.
const SCRIPT_PREFIX_RE = /^\s*Runtime error in script \("[^"]*" \d+:\d+\)\.\s*/;
const IN_SERVICE_RE = /\s+(?:found\s+)?in\s+service\b.*$/i;
const ISO_DATE_RE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;

/** An error message without server details, at most 120 characters. */
export function shortMessage(message) {
  return String(message)
    .replace(SCRIPT_PREFIX_RE, '').replace(URL_RE, '<url>').replace(PATH_RE, '<path>').replace(IN_SERVICE_RE, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** A fatal error of the fatal flow ("<class>: <message>"): the class, and the message as shortMessage shortens it. */
export function shortFatal(text) {
  const at = String(text).indexOf(': ');
  if (at < 0) return shortMessage(text);
  const message = shortMessage(String(text).slice(at + 2));
  return message === '' ? String(text).slice(0, at) : `${String(text).slice(0, at)}: ${message}`;
}

function clean(value, key) {
  if (Array.isArray(value)) return value.map((v) => clean(v));
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if ((k === 'threw' || k === 'error' || k === 'runError') && v !== null && typeof v === 'object') {
        out[k] = { name: String(v.name), ...(v.java !== undefined ? { java: String(v.java) } : {}), ...(v.message !== undefined ? { message: shortMessage(v.message) } : {}) };
      } else if (k === 'fatal' && typeof v === 'string') {
        out[k] = shortFatal(v);
      } else {
        out[k] = clean(v, k);
      }
    }
    return out;
  }
  if (typeof value === 'string' && ISO_DATE_RE.test(value) && key !== 'epochJson') return '<date>';
  // A number in the range of time stamps from 2001 to 2286 (milliseconds) under a key that is not a probe's own fixed value.
  if (typeof value === 'number' && value > 978307200000 && value < 9999999999999) return '<timestamp>';
  return value;
}

/**
 * Gateway cases renamed after a run (gatewayHarness.ts): the raw output of an older run keeps the
 * old id. gw-none-no-default could not be drawn (Process Designer makes the only flow the default)
 * and measures a default flow with a condition.
 */
export const RENAMED_CASES = { 'gw-none-no-default': 'gw-default-with-condition' };

/** Throws unless raw is a complete run of the harness or of a loop flow ("expected": the number of probes it runs). */
function complete(raw, what) {
  if (typeof raw?.harness !== 'number' || typeof raw?.results !== 'object' || raw.results === null) {
    throw new Error(`${what}: not the output of the golden harness (harness, results).`);
  }
  const n = Object.keys(raw.results).length;
  if (typeof raw.count === 'number' && raw.count !== n) throw new Error(`${what}: holds ${n} results, the run reported ${raw.count}.`);
  if (raw.expected !== undefined && n !== raw.expected) {
    throw new Error(`${what}: an incomplete run, ${n} of ${raw.expected} results (a loop variable of another type, or the run stopped); run the flow again.`);
  }
}

/**
 * The golden file of one BAW version: the main harness's results, the fatal flow's results merged
 * into them (each probe runs in one of the two), and the gateway flow's results apart (gateways).
 */
export function normalizeRaw(raw, version, flows = {}) {
  complete(raw, 'the main harness');
  const results = clean(raw.results);
  if (flows.fatal !== undefined) {
    if (flows.fatal.flow !== 'fatal') throw new Error('the fatal flow file is not the output of the fatal flow ("flow": "fatal").');
    complete(flows.fatal, 'the fatal flow');
    for (const [id, value] of Object.entries(flows.fatal.results)) {
      if (Object.hasOwn(results, id)) throw new Error(`the probe ${id} has a result in the main harness and in the fatal flow.`);
      results[id] = clean(value);
    }
  }
  const out = { baw: version, harness: raw.harness, results };
  if (flows.gateways !== undefined) {
    if (flows.gateways.flow !== 'gateways') throw new Error('the gateway flow file is not the output of the gateway flow ("flow": "gateways").');
    complete(flows.gateways, 'the gateway flow');
    out.gateways = {};
    for (const [id, value] of Object.entries(flows.gateways.results)) out.gateways[RENAMED_CASES[id] ?? id] = clean(value);
  }
  return out;
}

/** What must not be in a golden file: returns the problems found (empty when clean). */
export function check(text) {
  const problems = [];
  if (URL_RE.test(text)) problems.push('a URL');
  URL_RE.lastIndex = 0;
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) problems.push('an e-mail address');
  if (/"\d{4}-\d\d-\d\d(?:T[^"]*)?"/.test(text.replace(/"\\"1970-01-01T00:00:00\.000Z\\""/g, ''))) problems.push('a date');
  if (/(?:^|[\s"'(])(?:\/(?:opt|home|usr|var|tmp|Users|IBM|ibm)\b|[A-Za-z]:\\)/.test(text)) problems.push('a file path');
  if (/instanceId"\s*:\s*"/.test(text)) problems.push('an instance id');
  return problems;
}

function main(argv) {
  const at = argv.indexOf('--baw');
  const version = at >= 0 ? argv[at + 1] : undefined;
  try {
    if (!/^[0-9]+(\.[0-9]+)*$/.test(version ?? '')) throw new Error('usage: npm run golden:normalize -w tw-mock -- --baw <version> (e.g. 23.0.2)');
    const read = (suffix) => JSON.parse(readFileSync(path.join(ROOT, 'local', 'golden', `raw-${version}${suffix}.json`), 'utf8'));
    const optional = (suffix) => (existsSync(path.join(ROOT, 'local', 'golden', `raw-${version}${suffix}.json`)) ? read(suffix) : undefined);
    const golden = normalizeRaw(read(''), version, { fatal: optional('-fatal'), gateways: optional('-gateways') });
    const text = JSON.stringify(golden, null, 2) + '\n';
    const problems = check(text);
    if (problems.length > 0) throw new Error(`the result still holds ${problems.join(', ')}; nothing written.`);
    const out = path.join(HERE, `rhino-${version}.json`);
    writeFileSync(out, text);
    const gateways = golden.gateways === undefined ? 'no gateway flow' : `${Object.keys(golden.gateways).length} gateway cases`;
    console.log(`golden normalize: ${Object.keys(golden.results).length} probe results, ${gateways} -> ${path.relative(ROOT, out)}`);
    return 0;
  } catch (e) {
    console.error(`golden normalize: ${e.code === 'ENOENT' ? `local/golden/raw-${version}.json does not exist.` : e.message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
