// Snapshots: what a case without `expect` gave (the last tw.local, the
// gateway path, a BPM error, the service calls; never the logs), as plain
// data written to YAML next to the test file:
//
//   tests/__snapshots__/<test file without .tw.yaml>.snap.yaml
//
// The data is deterministic: keys sorted, dates as ISO text, lists as
// lists, keys whose value is undefined left out. The next run compares the
// case's result with it and names each change ("tw.local.total changed:
// 120 → 125", "Book Round received amount 112.5 (was 108).").
//
// A shape snapshot (kind: shape, chain cases by default) holds the types
// instead of the values (shape.ts): a change of value is no change; a
// change of type, a field gone, a null is.

import { parseDocument, stringify } from 'yaml';
import { isEpvVariable } from './epv';
import { TwMockError } from './errors';
import { isTwList } from './list';
import { describe, keyPath } from './match';
import { TwMap } from './objects';
import { callPhrases, diffShape, LOCAL_PHRASES } from './shape';
import { isDate, isPlainObject } from './values';

/** Values: what the case gave (the default); shape: only the types (chain cases by default; see shape.ts). */
export type SnapshotKind = 'values' | 'shape';

/** The snapshot of one case. Keys appear in this order in the file. */
export interface CaseSnapshot {
  /** "shape": local and the call inputs hold shapes (shape.ts), the path as it is, a BPM error by code; left out for values. */
  kind?: 'shape';
  local: Record<string, unknown>;
  /** The target of each gateway decided, in order. */
  path?: string[];
  /** A BPM error (tw.system.throwError). */
  throws?: { code: string; message?: string };
  /** The inputs of every service call, by service. */
  calls?: Record<string, unknown[]>;
}

/** The snapshot file format version. */
export const SNAPSHOT_VERSION = 1;

/** A value as snapshot data: lists as arrays, dates as ISO text, maps as objects, keys sorted, undefined left out. */
export function toSnapshotValue(value: unknown, seen = new Set<object>()): unknown {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return value.toString();
  if (isDate(value)) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (isEpvVariable(value)) return value.text;
  if (typeof value !== 'object') return String(value);
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (isTwList(value) || Array.isArray(value)) {
      const items = isTwList(value) ? value.listToNativeArray() : value;
      return items.map((item) => toSnapshotValue(item, seen) ?? null);
    }
    const entries: Array<[string, unknown]> =
      value instanceof TwMap ? value.keyArray().map((k, i) => [String(k), value.valueArray()[i]]) : Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const s = toSnapshotValue(v, seen);
      if (s !== undefined) out[k] = s;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** One difference between a stored snapshot and a new one: the sentence, and where it is (for --verbose). */
export interface SnapshotChange {
  text: string;
  at: string;
}

/** Every difference between a stored snapshot and a new one, as sentences ("tw.local.total changed: 120 → 125"). */
export function diffSnapshots(before: unknown, after: unknown): string[] {
  return snapshotChanges(before, after).map((c) => c.text);
}

/** The kind of a snapshot: shape or values. */
export const snapshotKind = (s: unknown): SnapshotKind => (isPlainObject(s) && s.kind === 'shape' ? 'shape' : 'values');

/**
 * Every difference between a stored snapshot and a new one of the same kind,
 * with where it is. Values: "tw.local.total changed: 120 → 125", "Book Round
 * received amount 112.5 (was 108)."; shapes: "tw.local.total is now text (was
 * a number).", "Book Round received amount as text (was a number).".
 */
export function snapshotChanges(before: unknown, after: unknown): SnapshotChange[] {
  const out: SnapshotChange[] = [];
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  if (snapshotKind(b) === 'shape' || snapshotKind(a) === 'shape') {
    diffShape(b.local ?? {}, a.local ?? {}, 'tw.local', LOCAL_PHRASES, out);
    // The way through the gateways is structure: another way runs other steps.
    diffPart(b.path, a.path, 'path', out);
    diffPart(b.throws, a.throws, 'BPM error', out);
    diffShapeCalls(b.calls, a.calls, out);
    return out;
  }
  diff(b.local ?? {}, a.local ?? {}, 'tw.local', out);
  diffPart(b.path, a.path, 'path', out);
  diffPart(b.throws, a.throws, 'BPM error', out);
  diffCalls(b.calls, a.calls, out);
  return out;
}

function diffPart(before: unknown, after: unknown, label: string, out: SnapshotChange[]): void {
  if (before === undefined && after === undefined) return;
  if (before === undefined) return void out.push({ text: `${label} added: ${show(after)}`, at: label });
  if (after === undefined) return void out.push({ text: `${label} removed (was ${show(before)})`, at: label });
  if (!same(before, after)) out.push({ text: `${label} changed: ${show(before)} → ${show(after)}`, at: label });
}

function diff(before: unknown, after: unknown, path: string, out: SnapshotChange[]): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      const p = `${path}${keyPath([key])}`;
      if (!Object.hasOwn(after, key)) out.push({ text: `${p} removed (was ${show(before[key])})`, at: p });
      else if (!Object.hasOwn(before, key)) out.push({ text: `${p} added: ${show(after[key])}`, at: p });
      else diff(before[key], after[key], p, out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    before.forEach((item, i) => diff(item, after[i], `${path}[${i}]`, out));
    return;
  }
  if (!same(before, after)) out.push({ text: `${path} changed: ${show(before)} → ${show(after)}`, at: path });
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const callsOf = (service: string) => `calls of ${JSON.stringify(service)}`;
const services = (b: Record<string, unknown>, a: Record<string, unknown>) => [...new Set([...Object.keys(b), ...Object.keys(a)])].sort();

/** The service calls, in words: "Book Round received amount 112.5 (was 108).", "(call 2 of 3)" when there are several. */
function diffCalls(before: unknown, after: unknown, out: SnapshotChange[]): void {
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  for (const service of services(b, a)) {
    const was = Array.isArray(b[service]) ? (b[service] as unknown[]) : [];
    const now = Array.isArray(a[service]) ? (a[service] as unknown[]) : [];
    const at = callsOf(service);
    if (now.length === 0 && was.length > 0) {
      out.push({ text: `${service} is no longer called (it was called ${times(was.length)}).`, at });
      continue;
    }
    if (was.length === 0 && now.length > 0) {
      out.push({ text: `${service} is now called ${times(now.length)} (it was not called).`, at });
      continue;
    }
    if (was.length !== now.length) out.push({ text: `${service} is called ${times(now.length)} (was ${times(was.length)}).`, at });
    const n = Math.min(was.length, now.length);
    for (let i = 0; i < n; i++) {
      const who = now.length > 1 ? `${service} (call ${i + 1} of ${now.length})` : service;
      diffInputs(was[i], now[i], who, '', `${at}[${i}]`, out);
    }
  }
}

function diffInputs(before: unknown, after: unknown, who: string, path: string, at: string, out: SnapshotChange[]): void {
  const what = path === '' ? 'its inputs' : path;
  if (isPlainObject(before) && isPlainObject(after)) {
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      const p = path === '' ? key : `${path}.${key}`;
      const there = `${at}${keyPath([key])}`;
      if (!Object.hasOwn(after, key)) out.push({ text: `${who} no longer receives ${p} (it was ${show(before[key])}).`, at: there });
      else if (!Object.hasOwn(before, key)) out.push({ text: `${who} now receives ${p} ${show(after[key])}.`, at: there });
      else diffInputs(before[key], after[key], who, p, there, out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    before.forEach((item, i) => diffInputs(item, after[i], who, `${path}[${i}]`, `${at}[${i}]`, out));
    return;
  }
  if (!same(before, after)) out.push({ text: `${who} received ${what} ${show(after)} (was ${show(before)}).`, at });
}

/** The service calls of shape snapshots: the distinct shapes of each service's inputs. */
function diffShapeCalls(before: unknown, after: unknown, out: SnapshotChange[]): void {
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  for (const service of services(b, a)) {
    const was = Array.isArray(b[service]) ? (b[service] as unknown[]) : [];
    const now = Array.isArray(a[service]) ? (a[service] as unknown[]) : [];
    const at = callsOf(service);
    if (now.length === 0 && was.length > 0) out.push({ text: `${service} is no longer called (it was).`, at });
    else if (was.length === 0 && now.length > 0) out.push({ text: `${service} is now called (it was not).`, at });
    else if (same(was, now)) continue;
    else if (was.length === 1 || now.length === 1) {
      // One shape on one side: what each shape of the other side has that differs from it (each sentence once).
      const found: SnapshotChange[] = [];
      if (was.length === 1) for (const n of now) diffShape(was[0], n, '', callPhrases(service), found);
      else for (const w of was) diffShape(w, now[0], '', callPhrases(service), found);
      const seen = new Set<string>();
      for (const f of found) if (!seen.has(f.text) && seen.add(f.text)) out.push(f);
    } else out.push({ text: `${service} receives inputs of ${now.length} shapes (was ${was.length} other ones).`, at });
  }
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function show(value: unknown): string {
  return describe(value);
}

/** The header of a snapshot file. */
export function snapshotHeader(testFile: string): string {
  return [
    `# tw-mock snapshots of ${testFile}: what each case without "expect" gave.`,
    '# Written by `tw-mock test` (new cases) and `tw-mock test --update-snapshots` (changes) from the inputs of the test file.',
    '# Review changes like code. Never make snapshots from real customer data.',
  ].join('\n');
}

/** A snapshot file's text: the header, the version, then each case in the order given. */
export function renderSnapshotFile(testFile: string, cases: ReadonlyArray<[name: string, snapshot: CaseSnapshot]>): string {
  const body: Record<string, unknown> = {};
  for (const [name, snap] of cases) {
    const entry: Record<string, unknown> = snap.kind === 'shape' ? { kind: 'shape', local: snap.local } : { local: snap.local };
    if (snap.path !== undefined) entry.path = snap.path;
    if (snap.throws !== undefined) entry.throws = snap.throws;
    if (snap.calls !== undefined) entry.calls = snap.calls;
    body[name] = entry;
  }
  return `${snapshotHeader(testFile)}\n${stringify({ version: SNAPSHOT_VERSION, cases: body }, { lineWidth: 0, minContentWidth: 0, aliasDuplicateObjects: false })}`;
}

/** The cases of a snapshot file, by name. */
export function parseSnapshotFile(text: string, label: string): Map<string, CaseSnapshot> {
  const doc = parseDocument(text, { schema: 'core', resolveKnownTags: false, uniqueKeys: true, merge: false });
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) throw new TwMockError(`${label}: ${problem.message.split('\n')[0]}`);
  const data = doc.toJS({ maxAliasCount: 0 }) as unknown;
  if (data === null || data === undefined) return new Map();
  if (!isPlainObject(data) || (data.cases !== undefined && data.cases !== null && !isPlainObject(data.cases))) {
    throw new TwMockError(`${label}: not a tw-mock snapshot file (expected "version" and "cases").`);
  }
  if (data.version !== SNAPSHOT_VERSION) throw new TwMockError(`${label}: snapshot version ${JSON.stringify(data.version)} is not ${SNAPSHOT_VERSION}; run with --update-snapshots.`);
  return new Map(Object.entries((data.cases ?? {}) as Record<string, CaseSnapshot>));
}
