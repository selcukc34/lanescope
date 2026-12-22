// Snapshots: what a case without `expect` gave (the last tw.local, the
// gateway path, a BPM error, the service calls; never the logs), as plain
// data written to YAML next to the test file:
//
//   tests/__snapshots__/<test file without .tw.yaml>.snap.yaml
//
// The data is deterministic: keys sorted, dates as ISO text, lists as
// lists, keys whose value is undefined left out. The next run compares the
// case's result with it and names each change ("tw.local.total changed:
// 120 → 125").

import { parseDocument, stringify } from 'yaml';
import { TwMockError } from './errors';
import { isTwList } from './list';
import { describe, keyPath } from './match';
import { TwMap } from './objects';
import { isDate, isPlainObject } from './values';

/** The snapshot of one case. Keys appear in this order in the file. */
export interface CaseSnapshot {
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

/** Every difference between a stored snapshot and a new one, as sentences ("tw.local.total changed: 120 → 125"). */
export function diffSnapshots(before: unknown, after: unknown): string[] {
  const out: string[] = [];
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  diff(b.local ?? {}, a.local ?? {}, 'tw.local', out);
  diffPart(b.path, a.path, 'path', out);
  diffPart(b.throws, a.throws, 'BPM error', out);
  diffPart(b.calls, a.calls, 'service calls', out);
  return out;
}

function diffPart(before: unknown, after: unknown, label: string, out: string[]): void {
  if (before === undefined && after === undefined) return;
  if (before === undefined) return void out.push(`${label} added: ${show(after)}`);
  if (after === undefined) return void out.push(`${label} removed (was ${show(before)})`);
  if (label === 'service calls') return diff(before, after, label, out);
  if (!same(before, after)) out.push(`${label} changed: ${show(before)} → ${show(after)}`);
}

function diff(before: unknown, after: unknown, path: string, out: string[]): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      const p = path === 'service calls' ? `calls of ${JSON.stringify(key)}` : `${path}${keyPath([key])}`;
      if (!Object.hasOwn(after, key)) out.push(`${p} removed (was ${show(before[key])})`);
      else if (!Object.hasOwn(before, key)) out.push(`${p} added: ${show(after[key])}`);
      else diff(before[key], after[key], p, out);
    }
    return;
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    before.forEach((item, i) => diff(item, after[i], `${path}[${i}]`, out));
    return;
  }
  if (!same(before, after)) out.push(`${path} changed: ${show(before)} → ${show(after)}`);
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
    const entry: Record<string, unknown> = { local: snap.local };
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
