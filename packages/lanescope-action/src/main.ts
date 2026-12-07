// The command line the action's steps run (action.yml), one file once
// bundled (dist/lanescope-action.cjs):
//
//   lanescope-action prepare [--platform github] [--dry-run <folder>]
//   lanescope-action finish  [--platform github] [--dry-run <folder>]
//
// prepare compares and writes the reports into a work folder; the workflow
// uploads them; finish writes the comment with the reports' URLs. Inputs come
// from the environment (INPUT_PATHS, INPUT_BASELINE_TAG, …, as action.yml
// sets them; the token in INPUT_GITHUB_TOKEN), the work folder and the
// reports' URLs in LANESCOPE_WORK_DIR and LANESCOPE_REPORT_URL_<n> /
// LANESCOPE_REPORT_URL_MORE. --dry-run sends nothing to the platform's API
// and writes the comment, the summary and the outputs into a folder.
//
// The core (src/core) knows no platform; --platform picks the adapter
// (github now; bitbucket-dc is planned).

import { mkdtemp } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ReportAssets } from 'twx-diff-report';
import { loadReportAssets } from 'twx-diff-report/node';
import { DEFAULT_TWX_LIMITS, type TwxLimits } from 'twx-kit/core';
import { finish, readState } from './core/finish';
import { errorText, prepare } from './core/prepare';
import { readSettings } from './core/settings';
import { ActionError, REPORT_SLOTS, type Log, type PlatformAdapter } from './core/types';
import { contextFromEnv, GitHubAdapter } from './github/adapter';
import { DryRunGitHubAdapter } from './github/dryRun';
import { runnerLog } from './github/runner';

export interface RunDeps {
  /** Log lines (default: stdout, with GitHub's workflow commands). */
  log?: Log;
  fetcher?: typeof fetch;
  assets?: () => Promise<ReportAssets>;
  limits?: Partial<TwxLimits>;
  now?: Date;
}

const USAGE = 'Usage: lanescope-action prepare|finish [--platform github] [--dry-run <folder>]';

/** An input of action.yml from the environment: INPUT_<NAME> with "-" as "_". */
const inputOf = (env: NodeJS.ProcessEnv) => (name: string) => env[`INPUT_${name.replace(/[- ]/g, '_').toUpperCase()}`];

async function adapterFor(platform: string, env: NodeJS.ProcessEnv, workDir: string, dryRun: string | undefined, deps: RunDeps, log: Log): Promise<PlatformAdapter> {
  if (platform !== 'github') throw new ActionError(`The platform "${platform}" is not supported yet (github is).`);
  const context = await contextFromEnv(env, inputOf(env)('github-token') ?? '');
  const maxFileBytes = deps.limits?.maxFileBytes ?? DEFAULT_TWX_LIMITS.maxFileBytes;
  const options = { gitDir: path.join(workDir, 'git'), maxFileBytes, env, ...(deps.fetcher ? { fetcher: deps.fetcher } : {}) };
  if (dryRun !== undefined) return new DryRunGitHubAdapter(context, log, options).writeTo(path.resolve(dryRun));
  return new GitHubAdapter(context, log, options);
}

/** Runs a command; returns the exit code. */
export async function run(argv: readonly string[], env: NodeJS.ProcessEnv = process.env, deps: RunDeps = {}): Promise<number> {
  const log = deps.log ?? runnerLog();
  const [command, ...rest] = argv;
  let platform = 'github';
  let dryRun: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--platform') platform = rest[++i] ?? '';
    else if (rest[i] === '--dry-run') dryRun = rest[++i];
    else {
      log.error(`Unknown argument ${rest[i]}. ${USAGE}`);
      return 2;
    }
  }
  try {
    if (command === 'prepare') {
      const settings = readSettings(inputOf(env));
      const workDir = env.LANESCOPE_WORK_DIR || (await mkdtemp(path.join(env.RUNNER_TEMP || os.tmpdir(), 'lanescope-action-')));
      const adapter = await adapterFor(platform, env, workDir, dryRun, deps, log);
      const state = await prepare(adapter, settings, workDir, {
        assets: deps.assets ?? (() => loadReportAssets()),
        ...(deps.limits ? { limits: deps.limits } : {}),
        ...(deps.now ? { now: deps.now } : {}),
      });
      await adapter.setOutput('work-dir', workDir);
      for (let slot = 1; slot <= REPORT_SLOTS; slot++) {
        await adapter.setOutput(`report-${slot}`, state.apps.find((a) => a.report?.slot === slot)?.report?.file ?? '');
      }
      await adapter.setOutput('report-more', state.moreReports ?? '');
      if (state.status === 'error') log.warning(`The TWX comparison failed: ${state.error}`);
      return 0;
    }
    if (command === 'finish') {
      const workDir = env.LANESCOPE_WORK_DIR;
      if (!workDir) throw new ActionError('LANESCOPE_WORK_DIR is not set (the work-dir output of prepare).');
      const state = await readState(workDir);
      const adapter = await adapterFor(platform, env, workDir, dryRun, deps, log);
      const slots = new Map<number, string>();
      for (let slot = 1; slot <= REPORT_SLOTS; slot++) {
        const url = env[`LANESCOPE_REPORT_URL_${slot}`];
        if (url) slots.set(slot, url);
      }
      return await finish(adapter, state, { slots, ...(env.LANESCOPE_REPORT_URL_MORE ? { more: env.LANESCOPE_REPORT_URL_MORE } : {}) });
    }
    log.error(USAGE);
    return 2;
  } catch (err) {
    log.error(errorText(err));
    return 1;
  }
}
