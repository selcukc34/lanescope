// The twx-diff-report command line:
//
//   twx-diff-report <base> <head> [-o <file or folder>] [--include-toolkits] [--max-size <MB>]
//
// Two .twx files give one report (default twx-diff-report.html); two
// folders give one report per app and index.html in the folder -o names
// (default twx-diff-report/). Exit code as twx-diff: 0 nothing differs,
// 1 something does, 2 an error ("twx-diff-report: <message>" on stderr, one
// line). stdout lists the files written, with their sizes and any note.

import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { writeReports } from './node';
import { DEFAULT_MAX_BYTES } from './size';

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

const USAGE = `Usage: twx-diff-report <base> <head> [-o <file or folder>] [--include-toolkits] [--max-size <MB>]

Writes an HTML report of the changes between two exports (.twx) of the same app, or
between two folders of exports (paired by app: one report per app and an index.html).
  -o, --out            the report file (default twx-diff-report.html), or the folder for two folders (default twx-diff-report)
  --include-toolkits   also compare the objects of toolkits whose snapshot changed
  --max-size           largest report in MB (default ${DEFAULT_MAX_BYTES / 1024 / 1024}); diagrams, then code, are left out above it
Exit code: 0 no differences, 1 differences, 2 error.
`;

const MB = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;

/** Runs the command line; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let out: string | undefined;
  let includeToolkitContents = false;
  let maxBytes = DEFAULT_MAX_BYTES;
  const inputs: string[] = [];
  const fail = (message: string) => {
    io.stderr(`twx-diff-report: ${message}\n${USAGE}`);
    return 2;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => (arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i]);
    if (arg === '--help' || arg === '-h') {
      io.stdout(USAGE);
      return 0;
    } else if (arg === '-o' || arg === '--out' || arg.startsWith('--out=')) {
      out = value();
      if (!out) return fail('-o needs a file or folder name.');
    } else if (arg === '--include-toolkits') {
      includeToolkitContents = true;
    } else if (arg === '--max-size' || arg.startsWith('--max-size=')) {
      const mb = Number(value());
      if (!Number.isFinite(mb) || mb <= 0) return fail('--max-size takes a number of megabytes.');
      maxBytes = Math.round(mb * 1024 * 1024);
    } else if (arg.startsWith('-')) {
      return fail(`unknown option ${arg}.`);
    } else {
      inputs.push(arg);
    }
  }
  if (inputs.length !== 2) return fail('give two exports (or folders) to compare.');
  try {
    const folders = (await stat(inputs[0])).isDirectory() || (await stat(inputs[1])).isDirectory();
    const target = out ?? (folders ? 'twx-diff-report' : 'twx-diff-report.html');
    const written = await writeReports(inputs[0], inputs[1], target, { includeToolkitContents, maxBytes });
    for (const f of written.files) {
      io.stdout(`${f.path}: ${f.app} (${f.status}), ${MB(f.bytes)}\n`);
      for (const note of f.notes) io.stdout(`  note: ${note}\n`);
    }
    if (written.index) io.stdout(`${written.index}: index of ${written.files.length} report(s)\n`);
    return written.hasChanges ? 1 : 0;
  } catch (err) {
    io.stderr(`twx-diff-report: ${errorMessage(err, inputs)}\n`);
    return 2;
  }
}

/** One line, without the directories of the paths given. */
function errorMessage(err: unknown, files: string[]): string {
  const e = err as NodeJS.ErrnoException;
  if (e?.code === 'ENOENT') return `${path.basename(e.path ?? '')}: no such file or folder.`;
  if (e?.code === 'EACCES') return `${path.basename(e.path ?? '')}: permission denied.`;
  let message = e instanceof Error ? e.message : String(err);
  for (const f of files) {
    const dir = path.dirname(path.resolve(f));
    if (dir.length > 1) message = message.split(dir + path.sep).join('');
  }
  return message.replace(/\s+/g, ' ').trim();
}
