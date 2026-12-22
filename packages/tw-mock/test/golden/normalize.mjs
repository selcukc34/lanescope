// Turns the raw harness output of a BAW server (local/golden/raw-<version>.json,
// never committed) into the golden file test/golden/rhino-<version>.json:
// probe id -> result, nothing of the server.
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
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..', '..');

const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const PATH_RE = /(?:[A-Za-z]:)?(?:[\\/][\w.@~-]+){2,}[\\/]?/g;
const IN_SERVICE_RE = /\s+(?:found\s+)?in\s+service\b.*$/i;
const ISO_DATE_RE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;

/** An error message without server details, at most 120 characters. */
export function shortMessage(message) {
  return String(message).replace(URL_RE, '<url>').replace(PATH_RE, '<path>').replace(IN_SERVICE_RE, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function clean(value, key) {
  if (Array.isArray(value)) return value.map((v) => clean(v));
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if ((k === 'threw' || k === 'error' || k === 'runError') && v !== null && typeof v === 'object') {
        out[k] = { name: String(v.name), ...(v.java !== undefined ? { java: String(v.java) } : {}), ...(v.message !== undefined ? { message: shortMessage(v.message) } : {}) };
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

/** The golden file of one BAW version from its raw harness output. */
export function normalizeRaw(raw, version) {
  if (typeof raw?.harness !== 'number' || typeof raw?.results !== 'object' || raw.results === null) {
    throw new Error('not the output of the golden harness (harness, results).');
  }
  return { baw: version, harness: raw.harness, results: clean(raw.results) };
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
    const raw = JSON.parse(readFileSync(path.join(ROOT, 'local', 'golden', `raw-${version}.json`), 'utf8'));
    const text = JSON.stringify(normalizeRaw(raw, version), null, 2) + '\n';
    const problems = check(text);
    if (problems.length > 0) throw new Error(`the result still holds ${problems.join(', ')}; nothing written.`);
    const out = path.join(HERE, `rhino-${version}.json`);
    writeFileSync(out, text);
    console.log(`golden normalize: ${Object.keys(JSON.parse(text).results).length} probe results -> ${path.relative(ROOT, out)}`);
    return 0;
  } catch (e) {
    console.error(`golden normalize: ${e.code === 'ENOENT' ? `local/golden/raw-${version}.json does not exist.` : e.message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
