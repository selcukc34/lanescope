// Joins the TW_MOCK_GOLDEN_RESULT lines of a pasted server log into the
// harness output and writes <repository>/local/golden/raw-<BAW version>.json
// (never committed).
//
//   npm run golden:from-log -w tw-mock -- <log file> --baw <version>
//
// Only the text after the marker is used: everything before it on a line
// (time stamp, thread, logger, server name, paths) is dropped, and lines
// without the marker are ignored, so nothing of the server reaches the file.
// A line is `TW_MOCK_GOLDEN_RESULT <json>` or a numbered part
// `TW_MOCK_GOLDEN_RESULT 2/3 <part>`; when the log holds several runs, the
// last complete one wins. A relative <log file> is read from the folder npm
// was started in.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const MARKER = 'TW_MOCK_GOLDEN_RESULT';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

/**
 * The harness output in a log text. Throws when there is none, when a run
 * misses parts, or when the joined text is not the harness output.
 */
export function joinLog(text) {
  const runs = [];
  let current;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const at = line.indexOf(MARKER + ' ');
    if (at < 0) continue;
    const payload = line.slice(at + MARKER.length + 1);
    const part = /^(\d+)\/(\d+) /.exec(payload);
    if (!part) {
      runs.push({ total: 1, parts: new Map([[1, payload]]) });
      current = undefined;
      continue;
    }
    const index = Number(part[1]);
    const total = Number(part[2]);
    if (index === 1 || !current || current.total !== total) {
      current = { total, parts: new Map() };
      runs.push(current);
    }
    current.parts.set(index, payload.slice(part[0].length));
  }
  if (runs.length === 0) throw new Error(`no ${MARKER} line found.`);
  const complete = runs.filter((run) => run.parts.size === run.total && [...run.parts.keys()].every((i) => i >= 1 && i <= run.total));
  if (complete.length === 0) {
    const last = runs[runs.length - 1];
    const missing = [];
    for (let i = 1; i <= last.total; i++) if (!last.parts.has(i)) missing.push(`${i}/${last.total}`);
    throw new Error(`the result is incomplete: missing ${missing.join(', ')}.`);
  }
  const run = complete[complete.length - 1];
  let joined = '';
  for (let i = 1; i <= run.total; i++) joined += run.parts.get(i);
  let parsed;
  try {
    parsed = JSON.parse(joined);
  } catch {
    throw new Error('the joined result is not JSON (a line may have been cut or wrapped when copying).');
  }
  if (typeof parsed?.harness !== 'number' || typeof parsed?.count !== 'number' || typeof parsed?.results !== 'object' || parsed.results === null) {
    throw new Error('the joined result is not the output of the golden harness (harness, count, results).');
  }
  if (Object.keys(parsed.results).length !== parsed.count) {
    throw new Error(`the result holds ${Object.keys(parsed.results).length} probes, the harness ran ${parsed.count}.`);
  }
  return parsed;
}

/** The file name of a BAW version's raw results; the version may hold digits, dots and dashes only. */
export function rawFileName(version) {
  if (!/^[0-9]+(\.[0-9]+)*(-[0-9A-Za-z.]+)?$/.test(version ?? '')) {
    throw new Error('--baw must be a version such as 8.6.6 or 23.0.2.');
  }
  return `raw-${version}.json`;
}

function main(argv) {
  const files = [];
  let version;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baw') version = argv[++i];
    else files.push(argv[i]);
  }
  try {
    if (files.length !== 1) throw new Error('usage: npm run golden:from-log -w tw-mock -- <log file> --baw <version>');
    const name = rawFileName(version);
    const file = path.resolve(process.env.INIT_CWD ?? process.cwd(), files[0]);
    const parsed = joinLog(readFileSync(file, 'utf8'));
    const out = path.join(ROOT, 'local', 'golden', name);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(parsed, null, 2) + '\n');
    console.log(`golden from-log: ${parsed.count} probe results -> local/golden/${name}`);
    return 0;
  } catch (e) {
    console.error(`golden from-log: ${e.code === 'ENOENT' ? 'the log file does not exist.' : e.message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
