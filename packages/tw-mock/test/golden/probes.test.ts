// The golden probes and the harness built from them: ids are unique, the
// harness is strict ES5 (it runs on BAW's Rhino), and it runs end to end in
// tw-mock and reports every probe. The comparison with the results measured
// on BAW is golden.test.ts.

import type { TwxBusinessObject } from 'twx-kit';
import { describe, expect, it } from 'vitest';
import { checkEs5, createTw, runScript } from '../../src/index';
// @ts-expect-error -- a plain .mjs script without type declarations
import { joinLog } from './from-log.mjs';
import { buildHarness, HARNESS_VERSION, LOG_CHUNK, LOG_MARKER, PROBE_MARKER } from './harness';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { bawProbes, PROBES } from './probes';
import { GOLDEN_VARIABLES, renderVariableTable } from './variables';

const STRING = { raw: '/12.db884a3c-c533-44b7-bb2d-47bec8ad4022', id: '12.db884a3c-c533-44b7-bb2d-47bec8ad4022' };
const INTEGER = { raw: '/12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d', id: '12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d' };
const GOLDEN_ITEM: TwxBusinessObject = {
  kind: 'businessObject',
  id: '12.golden-item',
  name: 'GoldenItem',
  fields: [
    { name: 'name', type: STRING, isList: false, required: false, hidden: false },
    { name: 'qty', type: INTEGER, isList: false, required: false, hidden: false },
    { name: 'tags', type: STRING, isList: true, required: false, hidden: false },
  ],
};

describe('golden probes', () => {
  it('have unique ids, a question and code', () => {
    const ids = PROBES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PROBES) {
      expect(p.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(p.question.length).toBeGreaterThan(0);
      expect(p.code).toMatch(/return /);
    }
  });

  it('leave out the probes BAW cannot run: no undeclared tw.local name reaches the harness', () => {
    const left = PROBES.filter((p) => p.notOnBaw !== undefined).map((p) => p.id);
    for (const id of ['local-undeclared', 'local-in-undeclared', 'local-names', 'bo-type-unknown', 'q16-epv', 'q17-env', 'q12-for-in', 'q09-bo-json-empty', 'bo-field-coercion', 'bool-assign', 'num-integer-assign-mismatch']) {
      expect(left).toContain(id);
    }
    const harness = buildHarness(PROBES);
    for (const id of left) expect(harness).not.toContain(JSON.stringify(id));
    expect(harness).not.toMatch(/notDeclared|NotAType|NOT_AN_ENV_VARIABLE|GoldenEPV/);
    // The probes enumerate nothing and probe no member of a BAW object (the helpers are defined above them).
    const probesPart = harness.slice(harness.indexOf('var probes = [];'));
    for (const risky of ['G.keys(', 'G.own(', "' in ", 'hasOwnProperty.call(b', 'Object.keys(tw', 'G.types(tw.system', 'G.types(tw.env', 'G.types(tw.epv', 'G.types(tw.local', 'G.types(log', 'G.types(new tw', 'G.types(G.list', 'G.types(t,', 'JSON.stringify(b', 'JSON.stringify(m', 'JSON.stringify(G.list', 'JSON.stringify(new tw', 'l.length', 'l[5]', 'l[-1]', '.notAField', 'tw.system.process', 'qty = 2.7', 'qty = \'12\'', 'b.name = 5', 'b.tags = [', 'pWorkInt = 7.9', 'pWorkInt = \'12\'', 'pWorkDec = \'', 'pWorkBool = ', 'pWorkText = 12', 'pWorkDate = \'', 'pWorkList = [', 'pWorkItem = {', 'l[1] = 5']) {
      expect(probesPart, risky).not.toContain(risky);
    }
  });

  it('build a strict ES5 harness (syntax probes stay inside strings)', () => {
    expect(checkEs5(buildHarness(PROBES))).toEqual([]);
  });

  it('run end to end in tw-mock: every probe has a result', () => {
    const tw = createTw({ businessObjects: [GOLDEN_ITEM], local: { pTextDef: 'golden', pIntDef: 42, resultJson: null } });
    runScript(tw, buildHarness(PROBES), { name: 'TW Mock Golden', timeout: 20000 });
    const out = JSON.parse(tw.local.resultJson as string) as { harness: number; count: number; results: Record<string, unknown> };
    expect(out.harness).toBe(HARNESS_VERSION);
    expect(out.count).toBe(bawProbes().length);
    expect(Object.keys(out.results)).toEqual(bawProbes().map((p) => p.id));
    expect(out.results['harness-baseline']).toEqual({ ok: { sum: 2, syntax: { compiles: true, value: { type: 'number', cls: '[object Number]', value: 2 } } } });
  });

  it('log the result as numbered parts of at most LOG_CHUNK characters that from-log joins again', () => {
    const tw = createTw({ businessObjects: [GOLDEN_ITEM], local: { resultJson: null } });
    const { logs } = runScript(tw, buildHarness(PROBES), { name: 'TW Mock Golden', timeout: 20000 });
    const text = tw.local.resultJson as string;
    // One TW_MOCK_GOLDEN_PROBE line before each probe, in order.
    expect(logs.filter((l) => l.message.startsWith(PROBE_MARKER + ' ')).map((l) => l.message.slice(PROBE_MARKER.length + 1))).toEqual(bawProbes().map((p) => p.id));
    const lines = logs.filter((l) => l.message.startsWith(LOG_MARKER)).map((l) => l.message);
    const total = Math.ceil(text.length / LOG_CHUNK);
    expect(total).toBeGreaterThan(1);
    expect(lines).toHaveLength(total);
    expect(lines[0].startsWith(`${LOG_MARKER} 1/${total} `)).toBe(true);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(LOG_CHUNK + LOG_MARKER.length + 12);
    // As a pasted server log: prefixes with a server name and a path, other lines, CR LF line ends.
    const pasted = [
      '[12/22/26 10:00:00:000 CET] 0000012a LoggerImpl I   starting /opt/server/profiles/node01 on host-a',
      ...lines.map((l, i) => `[12/22/26 10:00:0${i}:000 CET] 0000012a host-a /opt/server/logs I ${l}`),
      'an unrelated line',
    ].join('\r\n');
    expect(joinLog(pasted)).toEqual(JSON.parse(text));
  });

  it('from-log: a single line, the last complete run, and errors', () => {
    const one = '{"harness":1,"count":1,"results":{"a":{"ok":1}}}';
    expect(joinLog(`x ${LOG_MARKER} ${one}`)).toEqual(JSON.parse(one));
    const older = `${LOG_MARKER} 1/2 {"harness":1,"count":0,\n${LOG_MARKER} 2/2 "results":{}}`;
    const newer = `${LOG_MARKER} 1/2 ${one.slice(0, 10)}\n${LOG_MARKER} 2/2 ${one.slice(10)}`;
    expect(joinLog(`${older}\n${newer}`).count).toBe(1);
    expect(() => joinLog('nothing here')).toThrow(/no TW_MOCK_GOLDEN_RESULT line/);
    expect(() => joinLog(`${LOG_MARKER} 1/3 {"a"\n${LOG_MARKER} 3/3 }`)).toThrow(/missing 2\/3/);
    expect(() => joinLog(`${LOG_MARKER} {"a":1}`)).toThrow(/not the output of the golden harness/);
  });
});

describe('the variables of the golden service', () => {
  const declared = GOLDEN_VARIABLES.map((v) => v.name);
  const usedBy = (code: string) => [...code.matchAll(/tw\.local\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!);

  it('are every tw.local name the harness probes use, and each is used by a probe (the second round\'s too)', () => {
    const used = new Set([...bawProbes().flatMap((p) => usedBy(p.code)), 'resultJson']);
    expect([...used].filter((n) => !declared.includes(n))).toEqual([]);
    const any = new Set([...PROBES.flatMap((p) => usedBy(p.code)), 'resultJson']);
    expect(declared.filter((n) => !any.has(n))).toEqual([]);
    expect(new Set(declared).size).toBe(declared.length);
  });

  it('are the table of README.md "Rebuilding the golden app from scratch"', () => {
    const readme = readFileSync(path.join(__dirname, 'README.md'), 'utf8');
    const table = /<!-- golden-variables:start -->\n([\s\S]*?)\n<!-- golden-variables:end -->/.exec(readme)?.[1];
    expect(table).toBe(renderVariableTable());
  });

  it('a default entered by value or form has its exact text; a list or business object default is entered with the form', () => {
    for (const v of GOLDEN_VARIABLES) {
      if (v.default === undefined) continue;
      expect(v.designer, v.name).toBeDefined();
      expect(v.entered, v.name).toBeDefined();
      if (v.isList || v.type === 'GoldenItem') expect(v.entered, v.name).toBe('form');
      if (v.type === 'String' && v.entered === 'value') expect(v.designer, v.name).toMatch(/^'.*' \(\d+ characters?/);
    }
  });
});

