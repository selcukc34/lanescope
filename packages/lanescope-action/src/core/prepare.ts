// The first half of a run, before the reports are uploaded: finds the
// changed exports, compares them with the baseline (twx-diff), writes the
// JSON result and one HTML report per app (twx-diff-report), and leaves what
// the second half (finish) needs in state.json in the work folder.

import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { diffApps, resultOf, type AppDiff } from 'twx-diff';
import { buildAppReportData, renderReportHtml, type ReportAssets } from 'twx-diff-report';
import type { TwxLimits } from 'twx-kit/core';
import { changedTwxPaths, selectExports } from './exports';
import { ActionError, REPORT_SLOTS, type ActionSettings, type PlatformAdapter, type PrepareState } from './types';

export interface PrepareOptions {
  /** The report page's script and styles (twx-diff-report/node's loadReportAssets in the bundle). */
  assets: () => Promise<ReportAssets>;
  /** twx-kit's limits (tests use small ones). */
  limits?: Partial<TwxLimits>;
  /** The time the reports name (tests). */
  now?: Date;
}

export const STATE_FILE = 'state.json';

/** A file name for an app's report: its acronym, else its name, made safe; unique among `used`. */
function reportName(app: AppDiff, sha: string, used: Set<string>): string {
  const base = (app.shortName || app.name || app.key).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'app';
  let name = `twx-diff-${base}-${sha.slice(0, 7)}.html`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `twx-diff-${base}-${i}-${sha.slice(0, 7)}.html`;
  used.add(name.toLowerCase());
  return name;
}

/** The message of an error, on one line and without the stack. */
export function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim();
}

/**
 * Runs the comparison into `workDir` and returns (and writes) its state. An
 * ActionError (configuration, platform) is thrown; any other error while
 * reading or comparing exports becomes the state "error" (the job fails or
 * not by fail-on-error, in finish).
 */
export async function prepare(adapter: PlatformAdapter, settings: ActionSettings, workDir: string, options: PrepareOptions): Promise<PrepareState> {
  await mkdir(workDir, { recursive: true });
  const state: PrepareState = { version: 1, status: 'no-twx', settings, hasChanges: false, apps: [] };
  const save = async () => {
    await writeFile(path.join(workDir, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
    return state;
  };

  const changed = changedTwxPaths(await adapter.changedFiles(), settings.paths);
  if (changed.size === 0) {
    adapter.log.info('This pull request changes no file that matches paths; nothing to compare.');
    return save();
  }
  adapter.log.info(`Changed exports: ${[...changed].join(', ')}`);
  const head = await adapter.head();
  const baseline = await adapter.resolveBaseline(settings.baseline);
  state.head = head;
  state.baseline = baseline;
  adapter.log.info(`Baseline: ${baseline.kind} ${baseline.name} (${baseline.sha.slice(0, 7)}); head ${head.sha.slice(0, 7)}.`);

  try {
    const selected = await selectExports(adapter, { base: baseline, head }, settings.paths, changed, options.limits);
    const diffOptions = { includeToolkitContents: settings.includeToolkits };
    const apps: AppDiff[] = [];
    for (const job of selected.jobs) apps.push(await diffApps(job.base, job.head, diffOptions));
    const result = resultOf(apps);
    state.resultFile = path.join(workDir, 'result.json');
    await writeFile(state.resultFile, `${JSON.stringify(result, null, 2)}\n`);
    state.hasChanges = result.hasChanges;
    state.apps = apps.map((a) => ({ key: a.key, name: a.shortName && a.shortName !== a.name ? `${a.name} (${a.shortName})` : a.name }));

    if (settings.report && selected.jobs.length > 0) {
      const assets = await options.assets();
      const folder = path.join(workDir, 'reports');
      const more = path.join(folder, 'more');
      await mkdir(folder, { recursive: true });
      const used = new Set<string>();
      for (let i = 0; i < selected.jobs.length; i++) {
        const job = selected.jobs[i];
        const data = await buildAppReportData(job.base, job.head, {
          ...diffOptions,
          ...(options.now ? { now: options.now } : {}),
        });
        for (const note of data.notes) adapter.log.warning(`Report of ${state.apps[i].name}: ${note}`);
        const slot = i < REPORT_SLOTS ? i + 1 : 0;
        if (slot === 0) await mkdir(more, { recursive: true });
        const file = path.join(slot === 0 ? more : folder, reportName(apps[i], head.sha, used));
        await writeFile(file, renderReportHtml(data, assets));
        state.apps[i].report = { file, slot };
      }
      state.reportPath = selected.jobs.length === 1 ? state.apps[0].report!.file : folder;
      if (selected.jobs.length > REPORT_SLOTS) state.moreReports = more;
    }
    state.status = 'changes';
  } catch (err) {
    if (err instanceof ActionError) throw err;
    state.status = 'error';
    state.error = errorText(err);
  }
  return save();
}
