// The tw-mock command line:
//
//   tw-mock check <twx...> --es5 [--include-client-side] [--include-toolkits] [--json]
//   tw-mock extract <twx> [--out <dir>] [--force]
//   tw-mock init [dir] [--track-exports]
//   tw-mock scaffold <twx> [--out <dir>] [--service <name>...] [--process <name>...]
//                    [--include-toolkits] [--force] [--dry-run] [--no-header-date]
//   tw-mock test [paths...] [--filter <text>] [--json] [--junit <file>]
//                [--results <file> | --no-results] [--update-snapshots] [--ci] [--verbose]
//                [--report <file.html> [--report-include-code]] [--coverage-all]
//
// Exit code 0 when clean, 1 when check finds problems or a test fails, 2 on
// a usage or read error (as twx-diff). Errors are one line on stderr: "tw-mock: <message>".
// Script lines are quoted only on the terminal (check without --json);
// nothing is written to a file but by extract, init, scaffold and test (its
// results file, --junit, --report, snapshots).

import { existsSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { loadTwx, type TwMockApp } from './app';
import { sourceLineOf, type CheckProblem, type CheckResult } from './check';
import { TwMockError } from './errors';
import { extractScripts } from './extract';
import { initProject } from './init';
import { safeSegment } from './paths';
import { planScaffold, writeScaffold, type ScaffoldPlan } from './scaffold';
import { readConfig, runTests } from './testCommand';
import { VERSION } from './version';

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

export interface CliOptions {
  /** The folder relative paths are read against (default: process.cwd()). */
  cwd?: string;
}

export const USAGE = `Usage: tw-mock <command> [options]

Commands:
  check <twx...> --es5     Check every server script, condition, assignment and default
                           value against strict ES5 (BAW's Rhino engine).
      --include-client-side   also check client-side scripts (they run in the browser)
      --include-toolkits      also check the scripts of the packed toolkits
      --json                  the result as JSON on stdout (no script text)
  extract <twx>            Write every script to a file, with index.json.
      --out <dir>             the folder (default .tw-mock/extract/<app>/)
      --force                 write into a folder that is not empty
  init [dir]               Prepare a project: .gitignore, exports/, tests/, tw-mock.config.json.
      --track-exports         do not ignore *.twx (private repositories only)
  scaffold <twx>           Write a YAML test file per service and BPD that runs as written.
      --out <dir>             the folder (default: the tests folder of tw-mock.config.json)
      --service <name>        only this service (repeatable; a name or an id)
      --process <name>        only this BPD (repeatable; a name or an id)
      --include-toolkits      also the services and BPDs of the packed toolkits
      --force                 overwrite test files that exist (default: keep them)
      --dry-run               write nothing; list what would be written
      --no-header-date        leave the date out of each file's first line
  test [paths...]          Run the YAML test files (*.tw.yaml; default: the tests folder).
      --filter <text>         only the cases whose name contains the text
      --json                  the result as JSON on stdout
      --junit <file>          also write JUnit XML (Jenkins, GitHub Actions)
      --results <file>        the results file (default .tw-mock/tw-mock-results.json)
      --no-results            write no results file
      --update-snapshots      record the result of each case without expect
      --ci                    a case with neither expect nor a snapshot fails
      --verbose               the logs and warnings of every case
      --report <file.html>    also write an HTML report (one file, no network, no code)
      --report-include-code   quote script lines and conditions in the report
      --coverage-all          coverage also lists the objects no test file names

Options: --help, --version
Exit code: 0 clean or every case passed, 1 problems found or a case failed,
2 usage or read error (a test file, the configuration or an export).
`;

class UsageError extends Error {}

/** Runs the command line; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo, options: CliOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
      io.stdout(USAGE);
      return command === undefined ? 2 : 0;
    }
    if (command === '--version' || command === '-v') {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    if (rest.includes('--help') || rest.includes('-h')) {
      io.stdout(USAGE);
      return 0;
    }
    if (command === 'check') return await check(rest, io, cwd);
    if (command === 'extract') return await extract(rest, io, cwd);
    if (command === 'init') return init(rest, io, cwd);
    if (command === 'scaffold') return await scaffold(rest, io, cwd);
    if (command === 'test') return await test(rest, io, cwd);
    throw new UsageError(`unknown command ${command}.`);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`tw-mock: ${err.message}\n${USAGE}`);
    } else {
      io.stderr(`tw-mock: ${errorMessage(err)}\n`);
    }
    return 2;
  }
}

/** Flags and positional arguments; `withValue` flags take the next argument (or "=value"); `lists` holds every value of a flag given more than once. */
function parseArgs(args: readonly string[], flags: readonly string[], withValue: readonly string[] = []) {
  const set = new Set<string>();
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (withValue.includes(name)) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : args[++i];
      if (value === undefined || value === '') throw new UsageError(`${name} needs a value.`);
      values.set(name, value);
      lists.set(name, [...(lists.get(name) ?? []), value]);
    } else if (flags.includes(arg)) {
      set.add(arg);
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option ${arg}.`);
    } else {
      positional.push(arg);
    }
  }
  return { set, values, lists, positional };
}

async function open(file: string, cwd: string, toolkits: boolean): Promise<TwMockApp> {
  return loadTwx(path.resolve(cwd, file), { toolkits });
}

async function check(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, positional } = parseArgs(args, ['--es5', '--include-client-side', '--include-toolkits', '--json']);
  if (positional.length === 0) throw new UsageError('check: give one or more exports (.twx).');
  if (!set.has('--es5')) throw new UsageError('check: pass --es5 (the only check so far).');
  const options = { es5: true, includeClientSide: set.has('--include-client-side'), includeToolkits: set.has('--include-toolkits') };
  const results: Array<{ file: string; result: CheckResult }> = [];
  for (const file of positional) {
    const app = await open(file, cwd, false);
    results.push({ file: path.basename(file), result: await app.check(options) });
  }
  const total = results.reduce((t, { result }) => ({ checked: t.checked + result.checked, withProblems: t.withProblems + result.withProblems, problems: t.problems + result.problems.length }), {
    checked: 0,
    withProblems: 0,
    problems: 0,
  });
  if (set.has('--json')) {
    io.stdout(`${JSON.stringify({ version: VERSION, ...total, files: results.map(({ file, result }) => ({ file, ...result })) }, null, 2)}\n`);
  } else {
    for (const { file, result } of results) io.stdout(renderCheck(file, result));
    if (results.length > 1) io.stdout(`Total: ${summary(total.problems, total.withProblems, total.checked)}\n`);
  }
  return total.problems > 0 ? 1 : 0;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const summary = (problems: number, scripts: number, checked: number) => `${plural(problems, 'problem')} in ${plural(scripts, 'script')} of ${checked} checked`;

/** Problems by object, then by script, with the line quoted. */
export function renderCheck(file: string, result: CheckResult): string {
  const lines: string[] = [file];
  let object = '';
  let script = '';
  for (const p of result.problems) {
    const objectLine = `  ${p.scope === 'app' ? '' : `[toolkit ${p.scope}] `}${p.objectKind === 'bpd' ? 'process' : 'service'} ${JSON.stringify(p.objectName)}`;
    if (objectLine !== object) {
      lines.push(objectLine);
      object = objectLine;
      script = '';
    }
    const scriptLine = `    ${holderText(p)} (${p.kind}${p.part ? ` ${p.part}` : ''})`;
    if (scriptLine !== script) {
      lines.push(scriptLine);
      script = scriptLine;
    }
    const at = `${p.line}:${p.column}`;
    lines.push(`      ${at.padEnd(6)} ${p.message} [${p.feature}]`);
    const source = sourceLineOf(p)?.trim();
    if (source) lines.push(`      ${' '.repeat(6)} | ${source.length > 100 ? `${source.slice(0, 99)}…` : source}`);
  }
  lines.push(`${file}: ${summary(result.problems.length, result.withProblems, result.checked)}`, '');
  return lines.join('\n');
}

function holderText(p: CheckProblem): string {
  const name = JSON.stringify(p.holder);
  return p.holderKind === 'flow' ? `flow ${name}` : p.holderKind === 'variable' ? `variable ${name}` : name;
}

async function extract(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, positional } = parseArgs(args, ['--force'], ['--out']);
  if (positional.length !== 1) throw new UsageError('extract: give one export (.twx).');
  const app = await open(positional[0], cwd, false);
  const appName = app.twx.archive.package?.project.name ?? path.basename(positional[0], path.extname(positional[0]));
  const out = values.get('--out') ?? path.join('.tw-mock', 'extract', safeSegment(appName));
  const result = await extractScripts(app, path.resolve(cwd, out), { force: set.has('--force'), source: path.basename(positional[0]), label: out });
  io.stdout(`Wrote ${plural(result.files.length, 'script')} and index.json to ${path.relative(cwd, result.dir) || '.'}\n`);
  return 0;
}

function init(args: readonly string[], io: CliIo, cwd: string): number {
  const { set, positional } = parseArgs(args, ['--track-exports']);
  if (positional.length > 1) throw new UsageError('init: give at most one folder.');
  const dir = positional[0] ?? '.';
  for (const line of initProject(path.resolve(cwd, dir), { trackExports: set.has('--track-exports'), label: dir })) io.stdout(`${line}\n`);
  return 0;
}

async function scaffold(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, lists, positional } = parseArgs(args, ['--include-toolkits', '--force', '--dry-run', '--no-header-date'], ['--out', '--service', '--process']);
  if (positional.length !== 1) throw new UsageError('scaffold: give one export (.twx).');
  if (set.has('--force') && set.has('--dry-run')) throw new UsageError('scaffold: give --force or --dry-run, not both.');
  const config = readConfig(cwd);
  const twxPath = path.resolve(cwd, positional[0]);
  const app = await open(positional[0], cwd, true);
  const label = values.get('--out') ?? config.tests;
  const out = path.resolve(cwd, label);
  // The export a test finds on its own: the one .twx in the exports folder. Any other is named in each file.
  const exportsDir = path.resolve(cwd, config.exports);
  const found = existsSync(exportsDir) && statSync(exportsDir).isDirectory() ? readdirSync(exportsDir).filter((n) => n.toLowerCase().endsWith('.twx')) : [];
  const implicit = found.length === 1 && path.join(exportsDir, found[0]) === twxPath;
  const twxFor = implicit ? undefined : (file: string) => path.relative(path.dirname(path.join(out, file)), twxPath).split(path.sep).join('/');
  const plan = planScaffold(app, {
    services: lists.get('--service') ?? [],
    processes: lists.get('--process') ?? [],
    includeToolkits: set.has('--include-toolkits'),
    source: path.basename(positional[0]),
    date: set.has('--no-header-date') ? false : undefined,
    ...(twxFor ? { twxFor } : {}),
  });
  const dryRun = set.has('--dry-run');
  const result = writeScaffold(plan, out, { force: set.has('--force'), dryRun });
  io.stdout(renderScaffold(plan, result, rel(cwd, out), path.basename(positional[0]), dryRun));
  return 0;
}

function rel(cwd: string, file: string): string {
  const r = path.relative(cwd, file);
  return (r === '' ? '.' : r.startsWith('..') || path.isAbsolute(r) ? path.basename(file) : r).split(path.sep).join('/');
}

/** What scaffold did: each file, the totals, what was skipped and why, and the next command. */
export function renderScaffold(plan: ScaffoldPlan, result: { written: string[]; overwritten: string[]; kept: string[] }, folder: string, source: string, dryRun = false): string {
  const lines: string[] = [`${dryRun ? 'Would scaffold' : 'Scaffolding'} tests from ${source} into ${folder}/`];
  const byFile = new Map(plan.files.map((f) => [f.file, f]));
  const describe = (f: (typeof plan.files)[number]) =>
    [plural(f.cases, 'case'), f.skipped > 0 ? `${f.skipped} skipped` : '', f.commented > 0 ? `${f.commented} commented out` : '', f.needsValue > 0 ? `${f.needsValue} ${f.needsValue === 1 ? 'needs' : 'need'} a value` : ''].filter(Boolean).join(', ');
  for (const file of plan.files.map((f) => f.file)) {
    const f = byFile.get(file)!;
    const where = `${folder}/${file}`;
    if (result.kept.includes(file)) lines.push(`  kept ${where} (exists; --force overwrites it)`);
    else lines.push(`  ${dryRun ? 'would write' : result.overwritten.includes(file) ? 'overwrote' : 'wrote'} ${where} (${describe(f)})`);
    if (!result.kept.includes(file)) for (const skip of f.skips) lines.push(`    ○ ${skip.name} — skip: ${skip.reason}`);
  }
  const written = plan.files.filter((f) => result.written.includes(f.file));
  const sum = (key: 'cases' | 'commented' | 'needsValue' | 'skipped' | 'unreachedPaths' | 'gatewayAlone') => written.reduce((t, f) => t + f[key], 0);
  lines.push(
    `${dryRun ? 'Would write' : 'Wrote'} ${plural(written.length, 'test file')} with ${plural(sum('cases'), 'case')}${sum('commented') > 0 ? ` (and ${sum('commented')} commented out)` : ''}; ${plural(sum('needsValue'), 'value')} marked "needs a value".`,
  );
  if (sum('skipped') > 0) lines.push(`${plural(sum('skipped'), 'case')} skipped (reasons above).`);
  if (result.kept.length > 0) lines.push(`Kept ${plural(result.kept.length, 'file')} that exist (--force overwrites them).`);
  const reasons = new Map<string, number>();
  for (const s of plan.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  if (plan.skipped.length > 0) {
    const label = (r: string, n: number) =>
      r === 'nothing to run'
        ? 'with no server script, assignment or condition'
        : r === 'client-side human service'
          ? `client-side human service${n === 1 ? '' : 's'} (they run in the browser)`
          : r === 'external service'
            ? `external service${n === 1 ? '' : 's'}`
            : 'with no case that runs as written (no file)';
    lines.push(`Skipped ${plural(plan.skipped.length, 'object')}: ${[...reasons.entries()].map(([r, n]) => `${n} ${label(r, n)}`).join('; ')}.`);
    for (const s of plan.skipped.filter((x) => x.reason === 'no case runs')) lines.push(`  no file for ${s.kind} ${JSON.stringify(s.name)}${s.toolkit ? ` (toolkit ${s.toolkit})` : ''}: ${s.detail}`);
  }
  const notes = [
    sum('unreachedPaths') > 0 ? `${plural(sum('unreachedPaths'), 'gateway case')} commented out (no inputs found that reach the flow)` : '',
    sum('gatewayAlone') > 0 ? `${plural(sum('gatewayAlone'), 'gateway case')} decide the gateway alone (the scripts before it never reach the flow)` : '',
  ].filter(Boolean);
  if (notes.length > 0) lines.push(`To look at: ${notes.join('; ')}. The comments in the files say what to change.`);
  if (plan.files.length === 0) lines.push('No test file: no service or BPD of the export has a server script, an assignment or a condition tw-mock runs.');
  if (dryRun) lines.push('Dry run: nothing was written.');
  else if (written.length > 0) lines.push('', 'Next: tw-mock test --update-snapshots');
  return `${lines.join('\n')}\n`;
}

async function test(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, positional } = parseArgs(args, ['--json', '--no-results', '--update-snapshots', '--ci', '--verbose', '--report-include-code', '--coverage-all'], ['--filter', '--junit', '--results', '--report']);
  if (set.has('--update-snapshots') && set.has('--ci')) throw new UsageError('test: --update-snapshots and --ci do not go together (CI checks snapshots, it does not write them).');
  if (set.has('--no-results') && values.has('--results')) throw new UsageError('test: give --results or --no-results, not both.');
  if (set.has('--report-include-code') && !values.has('--report')) throw new UsageError('test: --report-include-code needs --report <file.html>.');
  return runTests(
    {
      cwd,
      paths: positional,
      filter: values.get('--filter'),
      json: set.has('--json'),
      junit: values.get('--junit'),
      results: set.has('--no-results') ? false : values.get('--results'),
      updateSnapshots: set.has('--update-snapshots'),
      ci: set.has('--ci'),
      verbose: set.has('--verbose'),
      report: values.get('--report'),
      reportIncludeCode: set.has('--report-include-code'),
      coverageAll: set.has('--coverage-all'),
    },
    io,
  );
}

/** One line, without the folders of the paths given. */
function errorMessage(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  if (e?.code === 'ENOENT') return `${path.basename(e.path ?? '')}: no such file or folder.`;
  if (e?.code === 'EACCES') return `${path.basename(e.path ?? '')}: permission denied.`;
  if (e?.code === 'EISDIR') return `${path.basename(e.path ?? '')}: is a folder, not an export.`;
  if (err instanceof TwMockError) return err.message;
  return e instanceof Error ? e.message : String(err);
}
