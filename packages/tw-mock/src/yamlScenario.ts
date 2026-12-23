// Test files (*.tw.yaml): a Scenario written in YAML, checked as it is read.
//
//   twx: ../exports/OrderApp.twx      optional (else the one export in exports/)
//   service: Price Order              or process: <BPD>; or { name, id }
//   defaults: { environment, epv, env, system, clock, services, timeout, local }
//   cases:
//     - name: normal order gets surcharge
//       local: { amount: 100 }
//       script: Compute Total         or preAssignment, postAssignment, gateway, call, steps
//       expect: { local: { total: 120 } }
//
// YAML 1.2 core schema only: no custom tags, no merge keys, unique keys.
// Every problem names the line and column, and for an unknown key the
// closest known one ("unknown key "expct" — did you mean "expect"?").

import { isMap, isScalar, isSeq, LineCounter, parseDocument, visit, type Document, type Node as YamlNode, type Pair, type YAMLError, type YAMLMap } from 'yaml';
import { TwMockError } from './errors';
import { closestNames } from './identity';
import { checkExpectation } from './match';
import { checkScenario, STEP_KINDS, type Scenario } from './scenario';

/** A problem of a test file, at a line and column (from 1) when known. */
export interface ScenarioFileProblem {
  line?: number;
  column?: number;
  message: string;
  /** For a YAML syntax error: the line before and the line itself, numbered, and a ^ under the column (for a terminal). */
  excerpt?: string[];
  /** For a YAML syntax error: what the YAML parser said (for --verbose). */
  parser?: string[];
}

/** A test file that cannot be used: every problem found. */
export class TwMockScenarioFileError extends TwMockError {
  constructor(
    /** The file as named in messages. */
    readonly file: string,
    readonly problems: readonly ScenarioFileProblem[],
  ) {
    super(problems.map((p) => `${file}${p.line !== undefined ? `:${p.line}:${p.column}` : ''}: ${p.message}`).join('\n'));
    this.name = 'TwMockScenarioFileError';
  }
}

/** A test file read and checked. */
export interface ScenarioFile {
  scenario: Scenario;
  /** The export, as written in the file (relative to the file). */
  twx?: string;
  /** Line and column of a key path inside the file (e.g. ["cases", 2, "gateway"]), when it is there. */
  positionOf(at: ReadonlyArray<string | number>): { line: number; column: number } | undefined;
}

const TOP = ['twx', 'service', 'process', 'defaults', 'cases'];
const INPUTS = ['local', 'epv', 'env', 'system', 'environment', 'clock', 'services', 'timeout'];
const CASE = ['name', 'skip', ...INPUTS, ...STEP_KINDS, 'steps', 'returns', 'each', 'expect', 'snapshot'];
const EXPECT = ['local', 'path', 'throws', 'error', 'fatal', 'logs', 'warnings', 'calls'];
const STUB = ['returns', 'calls'];
const STUB_CALL = ['when', 'returns'];
const THROWS = ['code', 'message'];
const LOG = ['level', 'message', '$contains'];
const CALLS = ['count', 'inputs'];
const REF = ['name', 'id'];
const LEVELS = ['info', 'debug', 'warn', 'error'];
/** Aliases a test file may use (each is copied where it stands). */
const MAX_ALIASES = 100;

/** Reads a test file's text; throws TwMockScenarioFileError with every problem found. */
export function parseScenarioYaml(text: string, file: string): ScenarioFile {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { schema: 'core', resolveKnownTags: false, uniqueKeys: true, merge: false, prettyErrors: false, lineCounter, strict: true });
  const problems: ScenarioFileProblem[] = [];
  const at = (offset: number | undefined): Pick<ScenarioFileProblem, 'line' | 'column'> => {
    if (offset === undefined) return {};
    const { line, col } = lineCounter.linePos(offset);
    return { line, column: col };
  };
  problems.push(...syntaxProblems(text, [...doc.errors, ...doc.warnings], lineCounter));
  if (problems.length > 0) throw new TwMockScenarioFileError(file, problems);

  // Anchors and aliases (&steps, *steps) are allowed: each alias is checked as the node it stands for.
  let aliases = 0;
  visit(doc, {
    Alias(_key, alias) {
      if (++aliases > MAX_ALIASES) {
        problems.push({ ...at(alias.range?.[0]), message: `more than ${MAX_ALIASES} aliases (*name): write the values out.` });
        return visit.BREAK;
      }
      const target = alias.resolve(doc);
      if (!target) {
        problems.push({ ...at(alias.range?.[0]), message: `the alias *${alias.source} names no anchor (&${alias.source}) above it.` });
        return undefined;
      }
      return target.clone() as YamlNode;
    },
  });

  const add = (node: YamlNode | Pair | null | undefined, message: string) => problems.push({ ...at(offsetOf(node)), message });
  new Checker(add).top(doc);

  // Every problem of the file at once: the rules across cases (unique names, one target per case) are checked too,
  // on the parts that have the right shape, even when the checks above found problems.
  let data: Record<string, unknown> = {};
  try {
    data = (doc.toJS() ?? {}) as Record<string, unknown>;
  } catch {
    // An alias without an anchor, already reported above.
  }
  const scenario: Scenario = {
    cases: (Array.isArray(data.cases) ? data.cases : []).filter((c) => typeof c === 'object' && c !== null && !Array.isArray(c)) as Scenario['cases'],
    ...(data.service !== undefined ? { service: data.service as Scenario['service'] } : {}),
    ...(data.process !== undefined ? { process: data.process as Scenario['process'] } : {}),
    ...(data.defaults !== undefined && data.defaults !== null ? { defaults: data.defaults as Scenario['defaults'] } : {}),
  };
  const positionOf = (path: ReadonlyArray<string | number>) => {
    for (let n = path.length; n >= 0; n--) {
      const node = nodeAt(doc, path.slice(0, n));
      const offset = offsetOf(node);
      if (offset !== undefined) {
        const { line, col } = lineCounter.linePos(offset);
        return { line, column: col };
      }
    }
    return undefined;
  };
  try {
    // Only the rules on cases: the top level (service or process) is checked above.
    for (const p of checkScenario(scenario)) if (p.at[0] === 'cases') problems.push({ ...(positionOf(p.at) ?? {}), message: p.message });
  } catch {
    // A part of the wrong shape, already reported above.
  }
  if (problems.length > 0) throw new TwMockScenarioFileError(file, sorted(problems));
  return { scenario, ...(typeof data.twx === 'string' ? { twx: data.twx } : {}), positionOf };
}

/** In line order; a problem reported twice at one place (through an alias) once. */
function sorted(problems: ScenarioFileProblem[]): ScenarioFileProblem[] {
  const seen = new Set<string>();
  return [...problems]
    .sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0))
    .filter((p) => {
      const key = `${p.line}:${p.column}:${p.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * YAML syntax errors in plain words: the parser's errors at one place as one
 * problem, a common cause named when the text shows it (indentation, no
 * space after ':', a map inside { } without its own braces, unquoted text
 * holding ': ', text after a closing quote, a tab, a quote or brace not
 * closed), the line before and the
 * line quoted with a ^ under the column. The parser's own words are kept for
 * --verbose.
 */
function syntaxProblems(text: string, errors: readonly YAMLError[], lineCounter: LineCounter): ScenarioFileProblem[] {
  const lines = text.split(/\r\n|\r|\n/);
  const groups = new Map<string, { line: number; column: number; errors: YAMLError[] }>();
  for (const e of errors) {
    const { line, col } = lineCounter.linePos(e.pos[0]);
    const key = `${line}:${col}`;
    const group = groups.get(key) ?? { line, column: col, errors: [] };
    group.errors.push(e);
    groups.set(key, group);
  }
  const out: ScenarioFileProblem[] = [];
  const seen = new Set<string>();
  for (const g of groups.values()) {
    const cause = causeOf(g.line, g.column, g.errors, lines);
    const key = `${cause.line}:${cause.column}:${cause.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      line: cause.line,
      column: cause.column,
      message: cause.message,
      excerpt: excerptOf(lines, cause.line, cause.column),
      parser: g.errors.map((e) => `${yamlMessage(e.message)} (${e.code})`),
    });
  }
  return out;
}

/** The line before (when there is one) and the line, numbered, and a ^ under the column. */
function excerptOf(lines: readonly string[], line: number, column: number): string[] {
  const width = String(line).length;
  const row = (n: number) => `${String(n).padStart(width)} | ${(lines[n - 1] ?? '').replace(/\t/g, ' ')}`;
  return [...(line > 1 ? [row(line - 1)] : []), row(line), `${' '.repeat(width)} | ${' '.repeat(Math.max(0, column - 1))}^`];
}

const KEY_WITHOUT_SPACE = /^(\s*(?:-\s+)?)([A-Za-z_$][\w$.-]*):(?=[^\s:/])/;

/** What most likely went wrong, in plain words, and where to point. */
function causeOf(line: number, column: number, errors: readonly YAMLError[], lines: readonly string[]): { line: number; column: number; message: string } {
  const codes = new Set(errors.map((e) => e.code));
  const textOf = (n: number) => lines[n - 1] ?? '';
  const first = (n: number) => textOf(n).search(/\S/) + 1;
  const raw = errors.map((e) => yamlMessage(e.message)).join(' ');
  if (codes.has('TAB_AS_INDENT')) return { line, column, message: 'a tab is used for indentation: YAML takes spaces only.' };
  if (/missing closing "?quote/i.test(raw) || /missing closing/i.test(raw)) return { line, column, message: 'a quote is not closed: end the text with the same quote it starts with (" or \').' };
  // name: "a: b" more: text after the closing quote.
  if (/at node end/.test(raw) && /["']\s*$/.test(textOf(line).slice(0, column - 1))) {
    return { line, column, message: 'text after a closing quote: put all of the text inside the quotes (name: "a: b more").' };
  }
  if (/end with a \}/.test(raw)) return { line, column, message: 'a { is not closed: end the map with } on the same line, or write it as indented lines.' };
  if (/end with a \]/.test(raw)) return { line, column, message: 'a [ is not closed: end the list with ] on the same line, or write it as - items.' };
  // "name:a": the key and its value without a space read as one text.
  for (const n of [line, line - 1]) {
    const m = KEY_WITHOUT_SPACE.exec(textOf(n));
    if (m && n >= 1) return { line: n, column: m[1].length + m[2].length + 2, message: `':' needs a space after it: write "${m[2]}: …", not "${m[2]}:…".` };
  }
  if (codes.has('BLOCK_IN_FLOW')) {
    return { line, column, message: 'inside { }, a value that is itself a map needs braces of its own ({ local: { total: 1 } }), or write the map as indented lines.' };
  }
  if (codes.has('BLOCK_AS_IMPLICIT_KEY') || codes.has('MULTILINE_IMPLICIT_KEY')) {
    // "skip: needs: a value": the value holds ": ", so YAML reads another key.
    const after = textOf(line).slice(column - 1);
    if (/:\s/.test(after) || /:$/.test(after.trim())) {
      return { line, column, message: `the value holds ':' followed by a space, so YAML reads another key: put the text in quotes ("${after.trim().replace(/"/g, '\\"')}").` };
    }
    // The key on the next line is indented more than the keys around it.
    const next = line + 1;
    if (next <= lines.length && textOf(next).trim() !== '') {
      return { line: next, column: first(next), message: 'this line is indented more than the key above it: the keys of one map (and of one case) start at the same column.' };
    }
  }
  if (codes.has('BAD_INDENT') || /without - indicator/.test(raw) || /indent/i.test(raw)) {
    return { line, column, message: 'the indentation does not match the lines above: the keys of one map (and of one case) start at the same column, and a case starts with "- " under the one before.' };
  }
  if (codes.has('DUPLICATE_KEY')) return { line, column, message: `${yamlMessage(errors[0].message).replace(/^Map keys must be unique$/, 'a key is given twice in one map (keys must be unique)')}.` };
  return { line, column, message: `${yamlMessage(errors[0].message)}.` };
}

/** The first line of a yaml error, without the position (given apart). */
function yamlMessage(message: string): string {
  return message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
}

function offsetOf(node: YamlNode | Pair | null | undefined): number | undefined {
  if (!node) return undefined;
  if ('key' in node && node.key && typeof node.key === 'object' && 'range' in (node.key as object)) return (node.key as YamlNode).range?.[0];
  return (node as YamlNode).range?.[0];
}

/** The key node of a path's last key (so a message points at the key), else the value node. */
function nodeAt(doc: Document, path: ReadonlyArray<string | number>): YamlNode | Pair | undefined {
  if (path.length === 0) return doc.contents ?? undefined;
  const parent = path.length === 1 ? doc.contents : (doc.getIn(path.slice(0, -1), true) as YamlNode | undefined);
  const last = path[path.length - 1];
  if (isMap(parent)) return parent.items.find((p) => isScalar(p.key) && String(p.key.value) === String(last));
  if (isSeq(parent) && typeof last === 'number') return (parent.items[last] as YamlNode | undefined) ?? undefined;
  return undefined;
}

type Add = (node: YamlNode | Pair | null | undefined, message: string) => void;

/** Walks the document and reports what does not fit the format. */
class Checker {
  constructor(private readonly add: Add) {}

  top(doc: Document): void {
    const root = doc.contents;
    if (!isMap(root)) return this.add(root, 'a test file is a map with service (or process) and cases.');
    const pairs = this.keys(root, TOP, 'top level');
    if (!pairs.has('service') && !pairs.has('process')) this.add(root, 'name the service (service: <name>) or the BPD (process: <name>) the cases run.');
    if (pairs.has('service') && pairs.has('process')) this.add(pairs.get('process'), 'give service or process, not both.');
    const twx = pairs.get('twx');
    if (twx) this.string(twx.value, 'twx');
    for (const k of ['service', 'process']) {
      const p = pairs.get(k);
      if (p) this.ref(p.value, k);
    }
    const defaults = pairs.get('defaults');
    if (defaults && defaults.value !== null && !(isScalar(defaults.value) && defaults.value.value === null)) {
      if (!isMap(defaults.value)) this.add(defaults.value, 'defaults is a map (the inputs every case starts from).');
      else this.inputs(this.keys(defaults.value, INPUTS, 'defaults'));
    }
    const cases = pairs.get('cases');
    if (!cases) return this.add(root, 'cases is missing: a list of cases (- name: …).');
    if (!isSeq(cases.value) || cases.value.items.length === 0) return this.add(cases.value ?? cases, 'cases is a list with at least one case (- name: …).');
    for (const item of cases.value.items) this.case(item as YamlNode);
  }

  /** The pairs of a map by key; an unknown key is reported with the closest known one. */
  private keys(map: YAMLMap, allowed: readonly string[], where: string): Map<string, Pair<YamlNode, YamlNode | null>> {
    const out = new Map<string, Pair<YamlNode, YamlNode | null>>();
    for (const pair of map.items as Array<Pair<YamlNode, YamlNode | null>>) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
        this.add(pair.key, `a key in ${where} is not text.`);
        continue;
      }
      const key = pair.key.value;
      if (!allowed.includes(key)) {
        const close = closestNames(key, allowed.map((name) => ({ name })), 1);
        this.add(pair.key, `unknown key ${JSON.stringify(key)} in ${where}${close.length > 0 ? ` — did you mean ${JSON.stringify(close[0].name)}?` : ` (keys: ${allowed.join(', ')})`}`);
        continue;
      }
      out.set(key, pair);
    }
    return out;
  }

  private inputs(pairs: Map<string, Pair<YamlNode, YamlNode | null>>): void {
    for (const k of ['local', 'epv', 'env', 'system']) {
      const p = pairs.get(k);
      if (p) this.map(p.value, k);
    }
    const environment = pairs.get('environment');
    if (environment) {
      const v = environment.value;
      if (isScalar(v) && typeof v.value === 'number') {
        this.add(v, `environment ${String(v.source ?? v.value)} is read as a number; write the envTypeId in quotes ("${String(v.source ?? v.value)}") or a name: development, test, staging, production.`);
      } else this.string(v, 'environment');
    }
    const clock = pairs.get('clock');
    if (clock) {
      const v = clock.value;
      if (!isScalar(v) || (typeof v.value !== 'string' && typeof v.value !== 'number') || !Number.isFinite(typeof v.value === 'number' ? v.value : Date.parse(v.value))) {
        this.add(v ?? clock, 'clock is a date and time such as 2026-01-15T09:00:00Z.');
      }
    }
    const timeout = pairs.get('timeout');
    if (timeout && !(isScalar(timeout.value) && typeof timeout.value.value === 'number' && timeout.value.value > 0)) this.add(timeout.value ?? timeout, 'timeout is a number of milliseconds (more than 0).');
    const services = pairs.get('services');
    if (services) {
      if (!isMap(services.value)) this.add(services.value ?? services, 'services is a map: the name of each service a script calls, and its stub ({ returns: … } or { calls: [ … ] }).');
      else for (const pair of services.value.items as Array<Pair<YamlNode, YamlNode | null>>) this.stub(pair);
    }
  }

  private stub(pair: Pair<YamlNode, YamlNode | null>): void {
    const name = isScalar(pair.key) ? String(pair.key.value) : '?';
    if (!isMap(pair.value)) return this.add(pair.value ?? pair, `the stub of ${JSON.stringify(name)} is a map: { returns: … } or { calls: [ { when: …, returns: … } ] }.`);
    const keys = this.keys(pair.value, STUB, `the stub of ${JSON.stringify(name)}`);
    if (keys.has('returns') && keys.has('calls')) this.add(keys.get('calls'), 'give returns or calls, not both.');
    if (!keys.has('returns') && !keys.has('calls')) this.add(pair.value, `the stub of ${JSON.stringify(name)} needs returns or calls.`);
    const calls = keys.get('calls');
    if (calls) {
      if (!isSeq(calls.value) || calls.value.items.length === 0) return this.add(calls.value ?? calls, 'calls is a list: - { when: { … }, returns: … }.');
      for (const item of calls.value.items as YamlNode[]) {
        if (!isMap(item)) {
          this.add(item, 'each call stub is a map: { when: { … }, returns: … }.');
          continue;
        }
        const k = this.keys(item, STUB_CALL, 'a call stub');
        const when = k.get('when');
        if (when) this.map(when.value, 'when');
      }
    }
  }

  private case(node: YamlNode): void {
    if (!isMap(node)) return this.add(node, 'each case is a map (- name: …).');
    const pairs = this.keys(node, CASE, 'a case');
    const name = pairs.get('name');
    if (!name) this.add(node, 'the case has no name.');
    else this.string(name.value, 'name');
    const skip = pairs.get('skip');
    if (skip) this.string(skip.value, 'skip (the reason the case does not run)');
    this.inputs(pairs);
    for (const k of STEP_KINDS) {
      const p = pairs.get(k);
      if (p) this.ref(p.value, k);
    }
    const steps = pairs.get('steps');
    if (steps) {
      if (!isSeq(steps.value) || steps.value.items.length === 0) this.add(steps.value ?? steps, `steps is a list: - script: <name> (or ${STEP_KINDS.slice(1).join(', ')}).`);
      else {
        for (const step of steps.value.items as YamlNode[]) {
          if (!isMap(step)) {
            this.add(step, `each step is a map with one key: ${STEP_KINDS.join(', ')}.`);
            continue;
          }
          const k = this.keys(step, STEP_KINDS, 'a step');
          for (const [kind, p] of k) this.ref(p.value, kind);
        }
      }
    }
    const returns = pairs.get('returns');
    if (returns) this.map(returns.value, 'returns (the output values of the call steps, by output name)');
    const each = pairs.get('each');
    if (each) {
      if (!isMap(each.value) || each.value.items.length === 0) this.add(each.value ?? each, 'each is a map: a tw.local name and the list of its values ({ amount: [1, 10] }).');
      else {
        for (const p of each.value.items as Array<Pair<YamlNode, YamlNode | null>>) {
          if (!isSeq(p.value) || p.value.items.length === 0) this.add(p.value ?? p, `each: ${isScalar(p.key) ? String(p.key.value) : '?'} needs a list of values ([1, 10, 1000]).`);
        }
      }
    }
    const expect = pairs.get('expect');
    if (expect) this.expect(expect.value);
    const snapshot = pairs.get('snapshot');
    if (snapshot && !(isScalar(snapshot.value) && (snapshot.value.value === 'shape' || snapshot.value.value === 'values'))) {
      this.add(snapshot.value ?? snapshot, 'snapshot is shape (types, missing fields, nulls) or values (exact values).');
    }
  }

  private expect(node: YamlNode | null): void {
    if (!isMap(node)) return this.add(node, 'expect is a map (local, path, throws, error, fatal, logs, warnings, calls).');
    const pairs = this.keys(node, EXPECT, 'expect');
    const local = pairs.get('local');
    if (local) {
      this.map(local.value, 'expect.local');
      this.matchers(local.value);
    }
    const path = pairs.get('path');
    if (path) {
      if (isSeq(path.value)) for (const item of path.value.items as YamlNode[]) this.string(item, 'path');
      else this.string(path.value, 'path');
    }
    const throws = pairs.get('throws');
    if (throws) {
      if (!isMap(throws.value)) this.add(throws.value ?? throws, 'throws is a map: { code: <error code>, message: <a part of the message> }.');
      else {
        const k = this.keys(throws.value, THROWS, 'throws');
        if (k.size === 0) this.add(throws.value, 'throws needs code or message.');
        const message = k.get('message');
        if (message) this.string(message.value, 'throws.message');
        const code = k.get('code');
        if (code) this.matchers(code.value);
      }
    }
    if (pairs.has('throws') && pairs.has('error')) this.add(pairs.get('error'), 'give throws (a BPM error) or error (a script error), not both.');
    const error = pairs.get('error');
    if (error) this.string(error.value, 'error');
    const fatal = pairs.get('fatal');
    if (fatal) {
      const v = fatal.value;
      if (!(isScalar(v) && (v.value === true || typeof v.value === 'string'))) this.add(v ?? fatal, 'fatal is true or a part of the message of the fatal error (an error that stops the script on BAW).');
      if (pairs.has('throws')) this.add(fatal.value ?? fatal, 'give throws (a BPM error) or fatal (an error that stops the script on BAW), not both.');
    }
    const logs = pairs.get('logs');
    if (logs) {
      if (!isSeq(logs.value)) this.add(logs.value ?? logs, 'logs is a list: - { level: info, $contains: "text" }.');
      else {
        for (const item of logs.value.items as YamlNode[]) {
          if (!isMap(item)) {
            this.add(item, 'each log expectation is a map: { level, message } or { level, $contains }.');
            continue;
          }
          const k = this.keys(item, LOG, 'a log expectation');
          const level = k.get('level');
          if (level && !(isScalar(level.value) && LEVELS.includes(String(level.value.value)))) this.add(level.value ?? level, `level is one of ${LEVELS.join(', ')}.`);
          const contains = k.get('$contains');
          if (contains) this.string(contains.value, '$contains');
          if (k.has('message') && k.has('$contains')) this.add(k.get('$contains'), 'give message or $contains, not both.');
          const message = k.get('message');
          if (message) this.matchers(message.value);
        }
      }
    }
    const warnings = pairs.get('warnings');
    if (warnings) {
      const v = warnings.value;
      if (isScalar(v) && v.value === 'none') {
        // fine
      } else if (isSeq(v)) this.matchers(v);
      else this.add(v ?? warnings, 'warnings is none (no warning allowed) or a list of warnings expected ($contains: …).');
    }
    const calls = pairs.get('calls');
    if (calls) {
      if (!isMap(calls.value)) this.add(calls.value ?? calls, 'calls is a map: the service name and { count, inputs }.');
      else {
        for (const pair of calls.value.items as Array<Pair<YamlNode, YamlNode | null>>) {
          const name = isScalar(pair.key) ? String(pair.key.value) : '?';
          if (!isMap(pair.value)) {
            this.add(pair.value ?? pair, `calls: ${JSON.stringify(name)} is a map: { count: 1, inputs: { … } }.`);
            continue;
          }
          const k = this.keys(pair.value, CALLS, `calls of ${JSON.stringify(name)}`);
          const count = k.get('count');
          if (count) this.matchers(count.value);
          const inputs = k.get('inputs');
          if (inputs) {
            this.map(inputs.value, 'inputs');
            this.matchers(inputs.value);
          }
        }
      }
    }
  }

  /** Matchers in an expectation: an unknown "$" key at its position, with the closest name. */
  private matchers(node: YamlNode | null): void {
    if (!node) return;
    const value = node.toJSON() as unknown;
    for (const p of checkExpectation(value)) {
      let at: YamlNode | Pair | undefined = node;
      let current: YamlNode | null | undefined = node;
      for (const key of p.at) {
        if (isMap(current)) {
          const pair = current.items.find((x) => isScalar(x.key) && String(x.key.value) === String(key)) as Pair<YamlNode, YamlNode | null> | undefined;
          at = pair ?? at;
          current = pair?.value;
        } else if (isSeq(current) && typeof key === 'number') {
          current = current.items[key] as YamlNode;
          at = current ?? at;
        } else break;
      }
      this.add(at, p.message);
    }
  }

  private map(node: YamlNode | null, what: string): void {
    if (node === null || (isScalar(node) && node.value === null)) return;
    if (!isMap(node)) this.add(node, `${what} is a map (name: value lines).`);
  }

  private string(node: YamlNode | null, what: string): void {
    if (!isScalar(node) || typeof node.value !== 'string' || node.value === '') {
      this.add(node, `${what} is text${isScalar(node) && node.value !== null && typeof node.value !== 'string' ? ` (write ${JSON.stringify(String(node.source ?? node.value))} in quotes)` : ''}.`);
    }
  }

  private ref(node: YamlNode | null, what: string): void {
    if (isMap(node)) {
      const k = this.keys(node, REF, what);
      if (k.size === 0) this.add(node, `${what} names a name, an id, or both: { name: …, id: … }.`);
      for (const p of k.values()) this.string(p.value, `${what}.${isScalar(p.key) ? String(p.key.value) : '?'}`);
      return;
    }
    this.string(node, what);
  }
}
