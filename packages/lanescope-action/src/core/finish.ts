// The second half of a run, after the reports are uploaded: the comment with
// links to the uploaded reports, the job summary (always: the only output a
// pull request from a fork gets), the outputs, and the exit code.

import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { TwxDiffResult } from 'twx-diff';
import { commentBody, summaryBody, type ReportUrls } from './comment';
import { STATE_FILE } from './prepare';
import { ActionError, COMMENT_MARKER, type PlatformAdapter, type PrepareState } from './types';

export async function readState(workDir: string): Promise<PrepareState> {
  let text: string;
  try {
    text = await readFile(path.join(workDir, STATE_FILE), 'utf8');
  } catch {
    throw new ActionError(`No ${STATE_FILE} in the work folder; run prepare first.`);
  }
  const state = JSON.parse(text) as PrepareState;
  if (state.version !== 1) throw new ActionError(`${STATE_FILE} has an unknown version.`);
  return state;
}

/** Writes the summary, the comment and the outputs; returns the exit code (1: a comparison error with fail-on-error). */
export async function finish(adapter: PlatformAdapter, state: PrepareState, urls: ReportUrls): Promise<number> {
  const result = state.resultFile ? (JSON.parse(await readFile(state.resultFile, 'utf8')) as TwxDiffResult) : undefined;
  await adapter.writeSummary(summaryBody(state, result, urls));

  let commentUrl = '';
  if (state.settings.comment) {
    const outcome = await adapter.upsertComment(commentBody(state, result, urls), COMMENT_MARKER, { createIfMissing: state.status !== 'no-twx' });
    if (outcome.status === 'forbidden') {
      adapter.log.warning(
        `The pull request comment was not written: the token may not write to this pull request (${outcome.message ?? 'forbidden'}). ` +
          'A pull request from a fork gets a read-only token; the comparison is in the job summary.',
      );
    } else if (outcome.status !== 'skipped') {
      adapter.log.info(`Comment ${outcome.status}: ${outcome.url ?? ''}`);
    }
    commentUrl = outcome.url ?? '';
  }

  const reportUrls = state.apps.flatMap((a) => (a.report && a.report.slot > 0 && urls.slots.get(a.report.slot) ? [urls.slots.get(a.report.slot)!] : []));
  if (urls.more && state.moreReports) reportUrls.push(urls.more);
  await adapter.setOutput('has-changes', String(state.hasChanges));
  await adapter.setOutput('report-path', state.reportPath ?? '');
  await adapter.setOutput('report-url', reportUrls.join('\n'));
  await adapter.setOutput('comment-url', commentUrl);
  await adapter.setOutput('result-json', state.resultFile ?? '');

  if (state.status === 'error') {
    const message = `The TWX comparison failed: ${state.error ?? 'unknown error'}`;
    if (state.settings.failOnError) {
      adapter.log.error(message);
      return 1;
    }
    adapter.log.warning(`${message} (fail-on-error is false)`);
  }
  return 0;
}
