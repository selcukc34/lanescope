// The twx-diff command line:
//
//   twx-diff <base> <head> [--format text|markdown|json] [--include-toolkits] [--include-code]
//
// Each side is a .twx file or a folder of them. Exit code 0 when nothing
// differs, 1 when something does, 2 on an error (as git diff --exit-code).
// Errors are one line on stderr: "twx-diff: <message>".

import * as path from 'node:path';
import { renderMarkdown } from './render/markdown';
import { renderText } from './render/text';
import { diffPaths } from './node';

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

const USAGE = `Usage: twx-diff <base> <head> [--format text|markdown|json] [--include-toolkits] [--include-code]

Compares two exports (.twx) of the same app, or two folders of exports (paired by app).
  --format             text (default), markdown (for a pull request comment) or json (the full result)
  --include-toolkits   also compare the objects of toolkits whose snapshot changed
  --include-code       show script changes and mapping expressions (text and markdown)
Exit code: 0 no differences, 1 differences, 2 error.
`;

type Format = 'text' | 'markdown' | 'json';

/** Runs the command line; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let format: Format = 'text';
  let includeToolkitContents = false;
  let includeCode = false;
  const files: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      io.stdout(USAGE);
      return 0;
    } else if (arg === '--format' || arg.startsWith('--format=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (value !== 'text' && value !== 'markdown' && value !== 'json') {
        io.stderr(`twx-diff: --format must be text, markdown or json.\n${USAGE}`);
        return 2;
      }
      format = value;
    } else if (arg === '--include-toolkits') {
      includeToolkitContents = true;
    } else if (arg === '--include-code') {
      includeCode = true;
    } else if (arg.startsWith('-')) {
      io.stderr(`twx-diff: unknown option ${arg}.\n${USAGE}`);
      return 2;
    } else {
      files.push(arg);
    }
  }
  if (files.length !== 2) {
    io.stderr(`twx-diff: give two exports (or folders) to compare.\n${USAGE}`);
    return 2;
  }
  try {
    const result = await diffPaths(files[0], files[1], { includeToolkitContents });
    if (format === 'json') io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    else if (format === 'markdown') io.stdout(renderMarkdown(result, { includeCode }));
    else io.stdout(renderText(result, { includeCode }));
    return result.hasChanges ? 1 : 0;
  } catch (err) {
    io.stderr(`twx-diff: ${errorMessage(err, files)}\n`);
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
