// The tw-mock command line:
//
//   tw-mock check [twx...] [--es5] [--lint] [--include-client-side] [--include-toolkits] [--json]
//   tw-mock extract [twx] [--out <dir>] [--force]
//   tw-mock init [dir] [--track-exports]
//   tw-mock scaffold [twx...] [--out <dir>] [--service <name>...] [--process <name>...]
//                    [--include-toolkits] [--force | --add-missing] [--max-chains <n>]
//                    [--dry-run] [--no-header-date]
//   tw-mock test [paths...] [--filter <text>] [--json] [--junit <file>]
//                [--results <file> | --no-results] [--update-snapshots] [--ci] [--verbose]
//                [--report <file.html> [--report-include-code]] [--coverage-all]
//
// Without a .twx, check, extract and scaffold use the exports folder of
// tw-mock.config.json (check: every export there; extract and scaffold: the
// one there). Exit code 0 when clean, 1 when check finds problems or a test
// fails, 2 on a usage or read error (as twx-diff). Errors are one line on
// stderr: "tw-mock: <message>"; a usage error adds where the options are
// ("Run 'tw-mock <command> --help' for the options.").
// Script lines are quoted only on the terminal (check without --json);
// nothing is written to a file but by extract, init, scaffold and test (its
// results file, --junit, --report, snapshots).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { loadTwx, type TwMockApp } from './app';
import { sourceLineOf, type CheckProblem, type CheckResult } from './check';
import { TwMockError } from './errors';
import { extractScripts } from './extract';
import { initProject } from './init';
import { chooseExport, exportsIn } from './exportChoice';
import { kebabName, safeSegment } from './paths';
import { DEFAULT_MAX_CHAINS, existingFileFinder, planScaffold, readExistingTests, writeScaffold, type ExistingTestFile, type ScaffoldPlan, type WriteScaffoldResult } from './scaffold';
import { parseScenarioYaml } from './yamlScenario';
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

/** The help of each command (tw-mock <command> --help). */
export const COMMAND_HELP: Readonly<Record<string, string>> = {
  check: `  check [twx...]           Check every server script, condition, assignment and default
                           value: strict ES5 (BAW's Rhino engine) and lint (mistakes that run
                           but do not work, such as listLength on a JavaScript array).
                           Without a file: every .twx in the exports folder of tw-mock.config.json.
      --es5                   only the strict ES5 check
      --lint                  only the lint check
      --include-client-side   also check client-side scripts (they run in the browser)
      --include-toolkits      also check the scripts of the packed toolkits
      --json                  the result as JSON on stdout (no script text)
`,
  extract: `  extract [twx]            Write every script to a file, with index.json.
                           Without a file: the one .twx in the exports folder.
      --out <dir>             the folder (default .tw-mock/extract/<app>/)
      --force                 write into a folder that is not empty
`,
  init: `  init [dir]               Prepare a project: .gitignore, exports/, tests/, tw-mock.config.json.
      --track-exports         do not ignore *.twx (private repositories only)
`,
  scaffold: `  scaffold [twx...]        Write a YAML test file per service and BPD that runs as written.
                           Without a file: every .twx in the exports folder. Each file names
                           its export (twx:); a name two exports would write gets the export's
                           name (quote-order.order-app-v2.tw.yaml).
      --out <dir>             the folder (default: the tests folder of tw-mock.config.json)
      --service <name>        only this service (repeatable; a name or an id)
      --process <name>        only this BPD (repeatable; a name or an id)
      --include-toolkits      also the services and BPDs of the packed toolkits
      --force                 overwrite test files that exist (default: keep them)
      --add-missing           append the cases a test file lacks (new scripts, gateway
                              flows, chains); its own lines stay as they are
      --max-chains <n>        chain cases per service or BPD at most (default 20)
      --dry-run               write nothing; list what would be written
      --no-header-date        leave the date out of each file's first line
`,
  test: `  test [paths...]          Run the YAML test files (*.tw.yaml; default: the tests folder).
                           A case without expect and without a snapshot records one.
      --filter <text>         only the cases whose name contains the text
      --json                  the result as JSON on stdout
      --junit <file>          also write JUnit XML (Jenkins, GitHub Actions)
      --results <file>        the results file (default .tw-mock/tw-mock-results.json)
      --no-results            write no results file
      --update-snapshots      rewrite the snapshots that changed and remove obsolete ones
      --ci                    write no snapshot: a missing one fails the case
      --verbose               the logs and warnings of every case, obsolete snapshot names
      --report <file.html>    also write an HTML report (one file, no network, no code)
      --report-include-code   quote script lines and conditions in the report
      --coverage-all          coverage also lists the objects no test file names
`,
};

const EXIT_CODES = `Exit code: 0 clean or every case passed, 1 problems found or a case failed,
2 usage or read error (a test file, the configuration or an export).
`;

export const USAGE = `Usage: tw-mock <command> [options]

Commands:
${COMMAND_HELP.check}${COMMAND_HELP.extract}${COMMAND_HELP.init}${COMMAND_HELP.scaffold}${COMMAND_HELP.test}
Options: --help, --version (tw-mock <command> --help: the options of one command)
${EXIT_CODES}`;

/** The help of one command. */
export function commandUsage(command: string): string {
  return `Usage: tw-mock ${command} [options]\n\n${COMMAND_HELP[command]}\n${EXIT_CODES}`;
}

/** A mistake in the command line: one line on stderr and where to find the options. */
class UsageError extends Error {
  constructor(
    message: string,
    readonly command?: string,
  ) {
    super(message);
  }
}

/** Runs the command line; returns the exit code. */
export async function runCli(argv: readonly string[], io: CliIo, options: CliOptions = {}): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const [command, ...rest] = argv;
  const known = command !== undefined && Object.hasOwn(COMMAND_HELP, command);
  try {
    if (command === undefined || command === '--help' || command === '-h') {
      io.stdout(USAGE);
      return command === undefined ? 2 : 0;
    }
    if (command === 'help') {
      if (rest[0] !== undefined && Object.hasOwn(COMMAND_HELP, rest[0])) io.stdout(commandUsage(rest[0]));
      else io.stdout(USAGE);
      return 0;
    }
    if (command === '--version' || command === '-v') {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    if (known && (rest.includes('--help') || rest.includes('-h'))) {
      io.stdout(commandUsage(command));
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
      const where = err.command ?? (known ? command : undefined);
      io.stderr(`tw-mock: ${err.message}\n${where !== undefined ? `Run 'tw-mock ${where} --help' for the options.` : "Run 'tw-mock --help' for the commands."}\n`);
    } else {
      io.stderr(`tw-mock: ${errorMessage(err)}\n`);
    }
    return 2;
  }
}

/** Flags and positional arguments; `withValue` flags take the next argument (or "=value"); `lists` holds every value of a flag given more than once. */
function parseArgs(command: string, args: readonly string[], flags: readonly string[], withValue: readonly string[] = []) {
  const set = new Set<string>();
  const values = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const name = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (withValue.includes(name)) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : args[++i];
      if (value === undefined || value === '') throw new UsageError(`${name} needs a value.`, command);
      values.set(name, value);
      lists.set(name, [...(lists.get(name) ?? []), value]);
    } else if (flags.includes(arg)) {
      set.add(arg);
    } else if (arg.startsWith('-')) {
      throw new UsageError(`unknown option ${arg}.`, command);
    } else {
      positional.push(arg);
    }
  }
  return { set, values, lists, positional };
}

async function open(file: string, cwd: string, toolkits: boolean): Promise<TwMockApp> {
  return loadTwx(path.resolve(cwd, file), { toolkits });
}

/**
 * The exports a command uses when none is given: the .twx files of the
 * exports folder of tw-mock.config.json (check: all of them; the others: the
 * one there). Paths relative to cwd.
 */
function defaultExports(cwd: string, command: string, all: boolean): string[] {
  if (!existsSync(path.join(cwd, 'tw-mock.config.json'))) throw new TwMockError('No export given and no tw-mock.config.json found. Run tw-mock init or pass a .twx file.');
  const config = readConfig(cwd);
  const dir = path.resolve(cwd, config.exports);
  const found = existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.twx')).sort() : [];
  if (found.length === 0) throw new TwMockError(`No export given and none in ${config.exports}/: put the .twx file there or pass one (tw-mock ${command} <file.twx>).`);
  if (!all && found.length > 1) throw new UsageError(`${found.length} exports in ${config.exports}/ (${found.join(', ')}): give one (tw-mock ${command} ${config.exports}/${found[0]}).`, command);
  return found.map((n) => path.join(config.exports, n));
}

async function check(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, positional } = parseArgs('check', args, ['--es5', '--lint', '--include-client-side', '--include-toolkits', '--json']);
  const files = positional.length > 0 ? positional : defaultExports(cwd, 'check', true);
  // Both checks by default; --es5 or --lint picks one.
  const only = set.has('--es5') || set.has('--lint');
  const options = { es5: !only || set.has('--es5'), lint: !only || set.has('--lint'), includeClientSide: set.has('--include-client-side'), includeToolkits: set.has('--include-toolkits') };
  const results: Array<{ file: string; result: CheckResult }> = [];
  for (const file of files) {
    const app = await open(file, cwd, false);
    results.push({ file: path.basename(file), result: await app.check(options) });
  }
  const total = results.reduce((t, { result }) => ({ checked: t.checked + result.checked, withProblems: t.withProblems + result.withProblems, problems: t.problems + result.problems.length, empty: t.empty + result.empty.length }), {
    checked: 0,
    withProblems: 0,
    problems: 0,
    empty: 0,
  });
  if (set.has('--json')) {
    const checks = [options.es5 ? 'es5' : '', options.lint ? 'lint' : ''].filter(Boolean);
    io.stdout(`${JSON.stringify({ version: VERSION, checks, ...total, files: results.map(({ file, result }) => ({ file, ...result })) }, null, 2)}\n`);
  } else {
    for (const { file, result } of results) io.stdout(renderCheck(file, result));
    if (results.length > 1) io.stdout(total.problems === 0 ? `✓ Total: ${plural(total.checked, 'script')} checked, no problems.\n` : `Total: ${summary(total.problems, total.withProblems, total.checked)}\n`);
  }
  return total.problems > 0 ? 1 : 0;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const summary = (problems: number, scripts: number, checked: number) => `${plural(problems, 'problem')} in ${scripts} of ${plural(checked, 'script')}`;

/** Problems by object, then by script, with the line quoted; a clean export is one line. The empty scripts as a note. */
export function renderCheck(file: string, result: CheckResult): string {
  const notes: string[] = [];
  if (result.empty.length > 0) {
    const shown = result.empty.slice(0, 10).map((e) => `${e.scope === 'app' ? '' : `[toolkit ${e.scope}] `}${e.objectKind === 'bpd' ? 'process' : 'service'} ${JSON.stringify(e.objectName)} > ${JSON.stringify(e.holder)}`);
    notes.push(`  note: ${plural(result.empty.length, 'empty script')}, nothing to check: ${shown.join('; ')}${result.empty.length > shown.length ? `; and ${result.empty.length - shown.length} more` : ''}`);
  }
  if (result.unsigned.length > 0) {
    const shown = result.unsigned.slice(0, 10).map((u) => `${u.scope === 'app' ? '' : `[toolkit ${u.scope}] `}${u.objectKind === 'bpd' ? 'process' : 'service'} ${JSON.stringify(u.objectName)}`);
    notes.push(`  note: signature not readable, undeclared-name check off (variables not readable) in ${plural(result.unsigned.length, 'object')}: ${shown.join('; ')}${result.unsigned.length > shown.length ? `; and ${result.unsigned.length - shown.length} more` : ''}`);
  }
  if (result.problems.length === 0) return [`✓ ${file}: ${plural(result.checked, 'script')} checked, no problems.`, ...notes, ''].join('\n');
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
  lines.push(`${file}: ${summary(result.problems.length, result.withProblems, result.checked)}`, ...notes, '');
  return lines.join('\n');
}

function holderText(p: CheckProblem): string {
  const name = JSON.stringify(p.holder);
  return p.holderKind === 'flow' ? `flow ${name}` : p.holderKind === 'variable' ? `variable ${name}` : name;
}

async function extract(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, positional } = parseArgs('extract', args, ['--force'], ['--out']);
  if (positional.length > 1) throw new UsageError('give one export (.twx), not several.', 'extract');
  const file = positional[0] ?? defaultExports(cwd, 'extract', false)[0];
  const app = await open(file, cwd, false);
  const appName = app.twx.archive.package?.project.name ?? path.basename(file, path.extname(file));
  const out = values.get('--out') ?? path.join('.tw-mock', 'extract', safeSegment(appName));
  const result = await extractScripts(app, path.resolve(cwd, out), { force: set.has('--force'), source: path.basename(file), label: out });
  io.stdout(`Wrote ${plural(result.files.length, 'script')} and index.json to ${path.relative(cwd, result.dir) || '.'}\n`);
  return 0;
}

function init(args: readonly string[], io: CliIo, cwd: string): number {
  const { set, positional } = parseArgs('init', args, ['--track-exports']);
  if (positional.length > 1) throw new UsageError('give at most one folder.', 'init');
  const dir = positional[0] ?? '.';
  for (const line of initProject(path.resolve(cwd, dir), { trackExports: set.has('--track-exports'), label: dir })) io.stdout(`${line}\n`);
  return 0;
}

async function scaffold(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, lists, positional } = parseArgs('scaffold', args, ['--include-toolkits', '--force', '--dry-run', '--no-header-date', '--add-missing'], ['--out', '--service', '--process', '--max-chains']);
  if (set.has('--force') && set.has('--dry-run')) throw new UsageError('give --force or --dry-run, not both.', 'scaffold');
  if (set.has('--force') && set.has('--add-missing')) throw new UsageError('give --force (write every file again) or --add-missing (append what a file lacks), not both.', 'scaffold');
  const maxText = values.get('--max-chains');
  const maxChains = maxText === undefined ? DEFAULT_MAX_CHAINS : Number(maxText);
  if (!Number.isInteger(maxChains) || maxChains < 0) throw new UsageError(`--max-chains takes a whole number (0 or more), not ${JSON.stringify(maxText)}.`, 'scaffold');
  // Every export given, else every one in the exports folder.
  const files = [...new Set(positional.length > 0 ? positional : defaultExports(cwd, 'scaffold', true))];
  const config = readConfig(cwd);
  const label = values.get('--out') ?? config.tests;
  const out = path.resolve(cwd, label);
  const existing = set.has('--add-missing') ? readExistingTests(out) : undefined;
  const apps = new Map<string, Promise<TwMockApp>>();
  const load = (twxPath: string) => {
    if (!apps.has(twxPath)) apps.set(twxPath, loadTwx(twxPath, { toolkits: true }));
    return apps.get(twxPath) as Promise<TwMockApp>;
  };
  const exportsFolder = exportsIn(path.resolve(cwd, config.exports));
  const planned: Array<{ file: string; twxPath: string; plan: ScaffoldPlan }> = [];
  for (const file of files) {
    const twxPath = path.resolve(cwd, file);
    const app = await load(twxPath);
    // Every file names its export (relative to the file): a second export in the folder never leaves it without one.
    const twxFor = (test: string) => path.relative(path.dirname(path.join(out, test)), twxPath).split(path.sep).join('/');
    // --add-missing: only the files of this export (by their twx:, else the export the test would choose).
    const own = existing ? await filesOf(existing.files, twxPath, out, exportsFolder, config.exports, load) : undefined;
    const plan = planScaffold(app, {
      maxChains,
      ...(own ? { existing: existingFileFinder(own) } : {}),
      services: lists.get('--service') ?? [],
      processes: lists.get('--process') ?? [],
      includeToolkits: set.has('--include-toolkits'),
      source: path.basename(file),
      date: set.has('--no-header-date') ? false : undefined,
      twxFor,
    });
    planned.push({ file, twxPath, plan });
  }
  if (planned.length > 1) separateNames(planned, out);
  const dryRun = set.has('--dry-run');
  const texts: string[] = [];
  for (const { file, plan } of planned) {
    const result = writeScaffold(plan, out, { force: set.has('--force'), dryRun });
    texts.push(renderScaffold(plan, result, rel(cwd, out), path.basename(file), dryRun, planned.length === 1 ? (existing?.unreadable ?? []) : []));
  }
  if (planned.length > 1) for (const u of existing?.unreadable ?? []) texts.push(`could not read ${rel(cwd, out)}/${u.file}: ${u.message} (nothing added to it)\n`);
  io.stdout(texts.join('\n'));
  return 0;
}

/** The existing test files of one export: those whose twx: is that export, or without twx: the files tw-mock test would run on it. */
async function filesOf(
  files: readonly ExistingTestFile[],
  twxPath: string,
  out: string,
  exportsFolder: readonly string[],
  label: string,
  load: (file: string) => Promise<TwMockApp>,
): Promise<ExistingTestFile[]> {
  const own: ExistingTestFile[] = [];
  for (const f of files) {
    const twx = f.parsed.twx;
    if (twx !== undefined) {
      if (path.resolve(path.dirname(path.join(out, f.file)), twx) === twxPath) own.push(f);
      continue;
    }
    try {
      if ((await chooseExport(f.parsed.scenario, exportsFolder, label, load)) === twxPath) own.push(f);
    } catch {
      // No export or several: not this export's file.
    }
  }
  return own;
}

/**
 * Several exports that would write a file of the same name: each gets the
 * export's name before .tw.yaml ("quote-order.order-app-v2.tw.yaml"), but
 * one whose file is there already and names that export in twx: keeps it.
 */
function separateNames(planned: ReadonlyArray<{ twxPath: string; plan: ScaffoldPlan }>, out: string): void {
  const count = new Map<string, number>();
  for (const { plan } of planned) for (const f of plan.files) if (f.mode !== 'add') count.set(f.file.toLowerCase(), (count.get(f.file.toLowerCase()) ?? 0) + 1);
  for (const { twxPath, plan } of planned) {
    const slug = kebabName(path.basename(twxPath).replace(/\.twx$/i, '')) || 'export';
    for (const f of plan.files) {
      if (f.mode === 'add' || (count.get(f.file.toLowerCase()) ?? 0) < 2) continue;
      const there = path.join(out, f.file);
      if (existsSync(there) && twxOf(there, out, f.file) === twxPath) continue;
      f.file = f.file.replace(/\.tw\.yaml$/i, `.${slug}.tw.yaml`);
      // The older names stand for the file of the other export.
      delete f.legacyFiles;
    }
  }
}

/** The export a test file names in twx: (a full path), or undefined. */
function twxOf(full: string, out: string, file: string): string | undefined {
  try {
    const twx = parseScenarioYaml(readFileSync(full, 'utf8'), file).twx;
    return twx === undefined ? undefined : path.resolve(path.dirname(path.join(out, file)), twx);
  } catch {
    return undefined;
  }
}

function rel(cwd: string, file: string): string {
  const r = path.relative(cwd, file);
  return (r === '' ? '.' : r.startsWith('..') || path.isAbsolute(r) ? path.basename(file) : r).split(path.sep).join('/');
}

/** What scaffold did: each file, the totals, what was skipped and why, and the next command. */
export function renderScaffold(
  plan: ScaffoldPlan,
  result: Pick<WriteScaffoldResult, 'written' | 'overwritten' | 'kept'> & Partial<Pick<WriteScaffoldResult, 'legacy' | 'appended'>>,
  folder: string,
  source: string,
  dryRun = false,
  unreadable: ReadonlyArray<{ file: string; message: string }> = [],
): string {
  const lines: string[] = [`${dryRun ? 'Would scaffold' : 'Scaffolding'} tests from ${source} into ${folder}/`];
  const describe = (f: (typeof plan.files)[number]) =>
    [
      plural(f.cases, 'case'),
      f.chains > 0 ? `${f.chains === 1 ? '1 is a chain' : `${f.chains} are chains`}` : '',
      f.skipped > 0 ? `${f.skipped} skipped` : '',
      f.commented > 0 ? `${f.commented} commented out` : '',
      f.needsValue > 0 ? `${f.needsValue} ${f.needsValue === 1 ? 'needs' : 'need'} a value` : '',
    ]
      .filter(Boolean)
      .join(', ');
  const added = plan.files.filter((f) => f.mode === 'add');
  for (const f of plan.files) {
    const where = `${folder}/${result.legacy?.[f.file] ?? f.file}`;
    if (f.mode === 'add') {
      for (const st of f.stale ?? []) lines.push(`  ${where}: ${st}`);
      if (f.twxAdded !== undefined) lines.push(`  ${dryRun ? 'would add' : 'added'} twx: ${f.twxAdded} to ${where} (the one export that holds its ${f.kind})`);
      if (f.cannotAdd !== undefined) lines.push(`  cannot add to ${where}: ${f.cannotAdd}; it lacks ${plural(f.added?.length ?? 0, 'case')}: ${(f.added ?? []).map((a) => JSON.stringify(a.name)).join(', ')}`);
      else if ((f.added?.length ?? 0) > 0) {
        lines.push(`  ${dryRun ? 'would add to' : 'added to'} ${where}: ${plural(f.added!.length, 'case')}`);
        for (const a of f.added!) lines.push(`    + ${JSON.stringify(a.name)} (${a.what}${a.commented ? ', commented out' : ''})`);
      } else if (f.twxAdded === undefined) lines.push(`  up to date ${where}`);
      continue;
    }
    if (result.kept.includes(f.file)) lines.push(`  kept ${where} (exists; --force overwrites it, --add-missing appends what it lacks)`);
    else lines.push(`  ${dryRun ? 'would write' : result.overwritten.includes(f.file) ? 'overwrote' : 'wrote'} ${where} (${describe(f)})`);
    if (!result.kept.includes(f.file)) for (const skip of f.skips) lines.push(`    ○ ${skip.name} — skip: ${skip.reason}`);
  }
  for (const u of unreadable) lines.push(`  could not read ${folder}/${u.file}: ${u.message} (nothing added to it)`);
  const written = plan.files.filter((f) => f.mode === 'new' && result.written.includes(f.file));
  const sum = (key: 'cases' | 'commented' | 'needsValue' | 'skipped' | 'unreachedPaths' | 'gatewayAlone' | 'chains' | 'chainsCommented' | 'chainsNotWritten', files = written) => files.reduce((t, f) => t + f[key], 0);
  lines.push(
    `${dryRun ? 'Would write' : 'Wrote'} ${plural(written.length, 'test file')} with ${plural(sum('cases'), 'case')}${sum('chains') > 0 ? ` (${sum('chains')} chain${sum('chains') === 1 ? '' : 's'})` : ''}${sum('commented') > 0 ? ` (and ${sum('commented')} commented out)` : ''}; ${plural(sum('needsValue'), 'value')} marked "needs a value".`,
  );
  const appended = added.filter((f) => (f.added?.length ?? 0) > 0 && f.cannotAdd === undefined);
  if (added.length > 0) lines.push(`${dryRun ? 'Would add' : 'Added'} ${plural(appended.reduce((t, f) => t + (f.added?.length ?? 0), 0), 'case')} to ${plural(appended.length, 'test file')} that exist${appended.length === 1 ? 's' : ''}; ${added.length - appended.length} up to date or not changed.`);
  const stale = added.reduce((t, f) => t + (f.stale?.length ?? 0), 0);
  if (stale > 0) lines.push(`${plural(stale, 'case')} refer${stale === 1 ? 's' : ''} to a step that no longer exists (above): scaffold never removes a case.`);
  if (sum('skipped') > 0) lines.push(`${plural(sum('skipped'), 'case')} skipped (reasons above).`);
  const notWritten = sum('chainsNotWritten', [...written, ...appended]);
  if (notWritten > 0) lines.push(`${notWritten} chain${notWritten === 1 ? '' : 's'} not written; raise with --max-chains.`);
  if (plan.emptyScripts.length > 0 && written.length > 0) lines.push(`${plural(plan.emptyScripts.length, 'empty script')}: nothing to test (a comment in the file; not counted in coverage).`);
  if (result.kept.length > 0) lines.push(`Kept ${plural(result.kept.length, 'file')} that exist${result.kept.length === 1 ? 's' : ''} (--force overwrites them; --add-missing appends what they lack).`);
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
    sum('chainsCommented') > 0 ? `${plural(sum('chainsCommented'), 'chain case')} commented out (no inputs found that take its way)` : '',
  ].filter(Boolean);
  if (notes.length > 0) lines.push(`To look at: ${notes.join('; ')}. The comments in the files say what to change.`);
  if (plan.files.length === 0) lines.push('No test file: no service or BPD of the export has a server script, an assignment or a condition tw-mock runs.');
  if (dryRun) lines.push('Dry run: nothing was written.');
  else if (written.length > 0 || appended.length > 0) lines.push('', 'Next: tw-mock test (records a snapshot for each case without expect)');
  return `${lines.join('\n')}\n`;
}

async function test(args: readonly string[], io: CliIo, cwd: string): Promise<number> {
  const { set, values, positional } = parseArgs('test', args, ['--json', '--no-results', '--update-snapshots', '--ci', '--verbose', '--report-include-code', '--coverage-all'], ['--filter', '--junit', '--results', '--report']);
  if (set.has('--update-snapshots') && set.has('--ci')) throw new UsageError('--update-snapshots and --ci do not go together (CI checks snapshots, it does not write them).', 'test');
  if (set.has('--no-results') && values.has('--results')) throw new UsageError('give --results or --no-results, not both.', 'test');
  if (set.has('--report-include-code') && !values.has('--report')) throw new UsageError('--report-include-code needs --report <file.html>.', 'test');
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
