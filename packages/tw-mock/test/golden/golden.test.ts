// Golden tests: the probes' results measured on BAW (rhino-<version>.json,
// one file per BAW version) against the same probes run in tw-mock. Every
// probe must give the same result, except the known differences
// (knownDifferences.ts, after the canonical rules) and the syntax probes,
// which are checked against the measured table (rhinoSyntax.ts).

import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkEs5, RHINO_ACCEPTS } from '../../src/index';
// @ts-expect-error -- a plain .mjs script without type declarations
import { check, normalizeRaw, shortMessage } from './normalize.mjs';
import { KNOWN_DIFFERENCES, type KnownDifference } from './knownDifferences';
import { bawProbes, PROBES } from './probes';
import { isSyntaxProbe, RHINO_SYNTAX } from './rhinoSyntax';
import { runHarnessInTwMock } from './twMockRun';

interface GoldenFile {
  baw: string;
  harness: number;
  results: Record<string, unknown>;
}

const GOLDEN = readdirSync(__dirname)
  .filter((f) => /^rhino-[0-9.]+\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(path.join(__dirname, f), 'utf8')) as GoldenFile);

const ERROR_KEYS = new Set(['threw', 'error', 'runError']);

/** Both sides, as compared: the class of undefined and null dropped, an error reduced to the fact that it happened. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const v = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const nothing = v.type === 'undefined' || (Object.hasOwn(v, 'value') && v.value === null && v.type === 'object');
  for (const [k, item] of Object.entries(v)) {
    if (k === 'cls' && nothing) continue;
    out[k] = ERROR_KEYS.has(k) ? true : canonical(item);
  }
  return out;
}

function at(value: unknown, dotted: string): unknown {
  let v: unknown = value;
  for (const key of dotted.split('.')) v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
  return v;
}

function without(value: unknown, paths: readonly string[]): unknown {
  const copy = structuredClone(value) as Record<string, unknown>;
  for (const dotted of paths) {
    const keys = dotted.split('.');
    let v: unknown = copy;
    for (const key of keys.slice(0, -1)) v = v !== null && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
    if (v !== null && typeof v === 'object') delete (v as Record<string, unknown>)[keys[keys.length - 1]!];
  }
  return copy;
}

function knownFor(probe: string, baw: string): KnownDifference[] {
  return KNOWN_DIFFERENCES.filter((k) => k.probe === probe && (k.baw === undefined || k.baw.includes(baw)));
}

const twMock = runHarnessInTwMock().results;

describe('golden files', () => {
  it('exist, one per BAW version, hold only probe results and nothing of the server', () => {
    expect(GOLDEN.length).toBeGreaterThan(0);
    for (const file of GOLDEN) {
      expect(Object.keys(file).sort()).toEqual(['baw', 'harness', 'results']);
      expect(check(JSON.stringify(file, null, 2))).toEqual([]);
      for (const id of Object.keys(file.results)) expect(PROBES.some((p) => p.id === id), id).toBe(true);
    }
  });

  it('the known differences name probes that exist', () => {
    for (const k of KNOWN_DIFFERENCES) expect(PROBES.some((p) => p.id === k.probe), k.probe).toBe(true);
  });
});

for (const golden of GOLDEN) {
  describe(`BAW ${golden.baw} (Rhino) against tw-mock`, () => {
    const ids = bawProbes()
      .map((p) => p.id)
      .filter((id) => Object.hasOwn(golden.results, id) && !isSyntaxProbe(id));

    it.each(ids)('%s', (id) => {
      const baw = canonical(golden.results[id]);
      const mine = canonical(twMock[id]);
      const known = knownFor(id, golden.baw);
      if (known.length === 0) {
        expect(mine).toEqual(baw);
        return;
      }
      const paths = known.flatMap((k) => k.paths ?? []);
      if (known.some((k) => k.paths === undefined)) {
        expect(mine, `${id} is listed as a known difference but now matches BAW`).not.toEqual(baw);
        return;
      }
      for (const p of paths) expect(at(mine, p), `${id}: ${p} is listed as a known difference but now matches BAW`).not.toEqual(at(baw, p));
      expect(without(mine, paths)).toEqual(without(baw, paths));
    });

    it('syntax: what Rhino compiles is the table in rhinoSyntax.ts', () => {
      const table = RHINO_SYNTAX[golden.baw];
      expect(table, `rhinoSyntax.ts has no table for BAW ${golden.baw}`).toBeDefined();
      const measured: Record<string, boolean> = {};
      for (const [id, result] of Object.entries(golden.results)) {
        if (isSyntaxProbe(id)) measured[id] = (result as { ok: { compiles: boolean } }).ok.compiles;
      }
      expect(measured).toEqual(table);
    });
  });
}

describe('the hint in check messages', () => {
  // Syntax probe -> the feature the hint names; es-trailing-comma-call has no feature of its own (an es5-syntax finding).
  const HINTED: Record<string, string> = {
    'es-arrow-function': 'arrow-function',
    'es-template-literal': 'template-literal',
    'es-tagged-template': 'tagged-template',
    'es-shorthand-method': 'shorthand-method',
    'es-destructuring-array': 'array-destructuring',
    'es-const-assign': 'const',
    'rhino-for-each': 'for-each',
    'rhino-e4x': 'e4x',
  };

  it('names exactly what the measured table accepts beyond ES5', () => {
    for (const [baw, table] of Object.entries(RHINO_SYNTAX)) {
      const accepted = Object.entries(table)
        .filter(([id, compiles]) => compiles && !id.startsWith('es5-') && id !== 'es-trailing-comma-call')
        .map(([id]) => HINTED[id]);
      expect([...(RHINO_ACCEPTS[baw] ?? [])].sort()).toEqual(accepted.sort());
    }
  });
});

describe('strict ES5 stays the default', () => {
  const syntaxProbes = PROBES.filter((p) => isSyntaxProbe(p.id));

  it.each(syntaxProbes.map((p) => [p.id, JSON.parse(/G\.syntax\(("(?:[^"\\]|\\.)*")\)/.exec(p.code)![1]!) as string] as const))(
    '%s: flagged unless plain ES5, whatever Rhino accepts',
    (id, src) => {
      const findings = checkEs5(`function probe() {\n${src}\n}`);
      if (id.startsWith('es5-')) expect(findings).toEqual([]);
      else expect(findings.length).toBeGreaterThan(0);
    },
  );
});

describe('normalize.mjs', () => {
  it('shortens error messages and removes server details', () => {
    expect(shortMessage('Undeclared local variable x found in service "Golden" in app')).toBe('Undeclared local variable x');
    expect(shortMessage('at /opt/server/profiles/node01/logs/a.log line 3')).toBe('at <path> line 3');
    expect(shortMessage('see https://host.example.test:9443/x')).toBe('see <url>');
    expect(shortMessage('x'.repeat(200))).toHaveLength(120);
  });

  it('keeps only the results, replaces dates and time stamps, and the check finds what must not be committed', () => {
    const out = normalizeRaw({ harness: 1, count: 2, results: { a: { ok: '2026-12-22T10:00:00Z' }, b: { ok: 1766400000000 }, c: { threw: { name: 'E', message: 'in /opt/x/y', extra: 1 } } } }, '23.0.2');
    expect(out).toEqual({ baw: '23.0.2', harness: 1, results: { a: { ok: '<date>' }, b: { ok: '<timestamp>' }, c: { threw: { name: 'E', message: 'in <path>' } } } });
    expect(check('{"a":"https://x.test"}')).toEqual(['a URL']);
    expect(check('{"a":"2026-01-15"}')).toEqual(['a date']);
    expect(check('{"a":"user@example.test"}')).toEqual(['an e-mail address']);
    expect(check('{"a":"/opt/IBM/x"}')).toEqual(['a file path']);
    expect(check('{"instanceId":"42"}')).toEqual(['an instance id']);
    expect(() => normalizeRaw({ a: 1 }, '1')).toThrow(/golden harness/);
  });
});
