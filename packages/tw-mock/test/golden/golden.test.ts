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
import { fatalProbes } from './fatalHarness';
import { CASES } from './gatewayHarness';
import { runFatalProbesInTwMock, runGatewaysInTwMock, runHarnessInTwMock } from './twMockRun';
import { UNDECLARED_ON_PURPOSE } from './variables';

interface GoldenFile {
  baw: string;
  harness: number;
  results: Record<string, unknown>;
  /** The gateway flow's cases (gatewayHarness.ts), when it was run. */
  gateways?: Record<string, unknown>;
}

const GOLDEN = readdirSync(__dirname)
  .filter((f) => /^rhino-[0-9.]+\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(path.join(__dirname, f), 'utf8')) as GoldenFile);

// fatal: an error that stopped the script (the fatal flow) or the gateway; tw-mock has none in a script.
const ERROR_KEYS = new Set(['threw', 'error', 'runError', 'fatal']);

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
const twMockFatal = runFatalProbesInTwMock().results;
const twMockGateways = runGatewaysInTwMock();
const FATAL_IDS = new Set(fatalProbes().map((p) => p.id));

describe('golden files', () => {
  it('exist, one per BAW version, hold only probe results and nothing of the server', () => {
    expect(GOLDEN.length).toBeGreaterThan(0);
    for (const file of GOLDEN) {
      expect(Object.keys(file).filter((k) => k !== 'gateways').sort()).toEqual(['baw', 'harness', 'results']);
      expect(check(JSON.stringify(file, null, 2))).toEqual([]);
      for (const id of Object.keys(file.results)) expect(PROBES.some((p) => p.id === id), id).toBe(true);
    }
  });

  it('hold every probe of the fatal flow and every gateway case once a loop flow was run (an incomplete run is refused)', () => {
    for (const file of GOLDEN) {
      if ([...FATAL_IDS].some((id) => Object.hasOwn(file.results, id))) {
        expect([...FATAL_IDS].filter((id) => !Object.hasOwn(file.results, id)), `BAW ${file.baw}: fatal flow`).toEqual([]);
      }
      if (file.gateways !== undefined) expect(Object.keys(file.gateways).sort(), `BAW ${file.baw}: gateways`).toEqual(CASES.map((c) => c.id).sort());
    }
  });

  it('name an undeclared tw.local variable in a fatal error only where a probe means to', () => {
    const meant = new Set<string>([...UNDECLARED_ON_PURPOSE, '__iterator__']);
    for (const file of GOLDEN) {
      for (const [id, result] of Object.entries(file.results)) {
        const fatal = (result as { fatal?: string }).fatal;
        const name = fatal === undefined ? undefined : /Undeclared local variable, input or output parameter (\S+)/.exec(fatal)?.[1];
        if (name !== undefined) expect(meant.has(name), `BAW ${file.baw}: ${id} stopped on ${name}, a variable the flow must declare`).toBe(true);
      }
    }
  });

  it('the known differences name probes that exist', () => {
    for (const k of KNOWN_DIFFERENCES) expect(PROBES.some((p) => p.id === k.probe), k.probe).toBe(true);
  });
});

for (const golden of GOLDEN) {
  describe(`BAW ${golden.baw} (Rhino) against tw-mock`, () => {
    // The main harness's probes and, measured one per pass in the fatal flow, the others (tw-mock runs those in a harness of their own).
    const ids = [...bawProbes(), ...fatalProbes()]
      .map((p) => p.id)
      .filter((id) => Object.hasOwn(golden.results, id) && !isSyntaxProbe(id));

    it.each(ids)('%s', (id) => {
      const baw = canonical(golden.results[id]);
      const mine = canonical(FATAL_IDS.has(id) ? twMockFatal[id] : twMock[id]);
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

    if (golden.gateways !== undefined) {
      const gateways = golden.gateways;
      // decideGateway on each case's gateway as the export holds it (twMockRun.ts caseModel); no known difference.
      it.each(Object.keys(gateways))('gateway %s', (id) => {
        expect(canonical(twMockGateways[id])).toEqual(canonical(gateways[id]));
      });
    }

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
    const out = normalizeRaw({ harness: 1, count: 3, results: { a: { ok: '2026-12-22T10:00:00Z' }, b: { ok: 1766400000000 }, c: { threw: { name: 'E', message: 'in /opt/x/y', extra: 1 } } } }, '23.0.2');
    expect(out).toEqual({ baw: '23.0.2', harness: 1, results: { a: { ok: '<date>' }, b: { ok: '<timestamp>' }, c: { threw: { name: 'E', message: 'in <path>' } } } });
    expect(check('{"a":"https://x.test"}')).toEqual(['a URL']);
    expect(check('{"a":"2026-01-15"}')).toEqual(['a date']);
    expect(check('{"a":"user@example.test"}')).toEqual(['an e-mail address']);
    expect(check('{"a":"/opt/IBM/x"}')).toEqual(['a file path']);
    expect(check('{"instanceId":"42"}')).toEqual(['an instance id']);
    expect(() => normalizeRaw({ a: 1 }, '1')).toThrow(/golden harness/);
  });

  it('merges the fatal flow into the results, keeps the gateway cases apart and refuses an incomplete run', () => {
    const main = { harness: 1, count: 1, results: { a: { ok: 1 } } };
    const fatal = { harness: 1, flow: 'fatal', expected: 2, count: 2, results: { b: { fatal: 'x.Y: not declared found in service "S"' }, c: { ok: 2 } } };
    const gateways = { harness: 1, flow: 'gateways', expected: 1, count: 1, results: { 'gw-none-no-default': { ok: { taken: 'condition', evaluated: '' } } } };
    expect(normalizeRaw(main, '23.0.2', { fatal, gateways })).toEqual({
      baw: '23.0.2',
      harness: 1,
      results: { a: { ok: 1 }, b: { fatal: 'x.Y: not declared' }, c: { ok: 2 } },
      gateways: { 'gw-default-with-condition': { ok: { taken: 'condition', evaluated: '' } } },
    });
    expect(() => normalizeRaw(main, '23.0.2', { fatal: { ...fatal, count: 1, results: { b: { ok: 1 } } } })).toThrow(/incomplete run, 1 of 2/);
    expect(() => normalizeRaw(main, '23.0.2', { fatal: { ...fatal, results: { a: { ok: 1 }, c: { ok: 2 } } } })).toThrow(/main harness and in the fatal flow/);
    expect(() => normalizeRaw(main, '23.0.2', { gateways: { ...gateways, flow: 'fatal' } })).toThrow(/not the output of the gateway flow/);
  });
});
