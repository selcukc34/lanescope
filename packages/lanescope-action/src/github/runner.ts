// GitHub Actions' workflow commands and files: log lines and annotations
// (::warning::, ::error::), step outputs ($GITHUB_OUTPUT) and the job
// summary ($GITHUB_STEP_SUMMARY), as @actions/core writes them.

import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import type { Log } from '../core/types';

/** A workflow command's message: "%", CR and LF escaped. */
export function escapeCommand(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function runnerLog(write: (line: string) => void = (l) => process.stdout.write(`${l}\n`)): Log {
  return {
    info: (m) => write(m),
    warning: (m) => write(`::warning::${escapeCommand(m)}`),
    error: (m) => write(`::error::${escapeCommand(m)}`),
  };
}

/** Appends an output to the $GITHUB_OUTPUT file (a heredoc with a random delimiter, so any value fits). */
export async function appendOutput(file: string, name: string, value: string): Promise<void> {
  let delimiter = `ghadelimiter_${randomUUID()}`;
  while (value.includes(delimiter)) delimiter = `ghadelimiter_${randomUUID()}`;
  await appendFile(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

/** Appends markdown to the $GITHUB_STEP_SUMMARY file. */
export async function appendSummary(file: string, markdown: string): Promise<void> {
  await appendFile(file, markdown.endsWith('\n') ? markdown : `${markdown}\n`);
}
