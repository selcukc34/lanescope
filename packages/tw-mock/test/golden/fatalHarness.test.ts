// The scripts of the "TW Mock Golden Fatal" service flow (fatalHarness.ts):
// strict ES5, and the loop Probe -> Next -> … -> Finish run in node:vm with a
// small stand-in for tw, the probe that stops its script replaced by Record
// fatal reading a synthetic tw.system.error.

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { checkEs5 } from '../../src/index';
// @ts-expect-error -- a plain .mjs script without type declarations
import { joinLog } from './from-log.mjs';
import { buildFatalScripts, CALIBRATION_PROBES, FATAL_CAUGHT_MARKER, fatalProbes } from './fatalHarness';
// @ts-expect-error -- a plain .mjs script without type declarations
import { shortFatal } from './normalize.mjs';
import { buildGatewayScripts, CASES, renderCaseTable } from './gatewayHarness';
import { PROBES } from './probes';
import { FATAL_FLOW_VARIABLES, GOLDEN_VARIABLES, renderVariableTable, UNDECLARED_ON_PURPOSE } from './variables';

// Hand-written, in the shape of a BAW error (TeamWorksJavaScriptException > … > TeamWorksException).
const ERROR_XML = `<error type="com.example.ScriptException" description="ScriptException">
  <cause type="com.example.RuntimeWrapper" description="RuntimeWrapper">
    <args type="[Ljava.lang.String;" description="args"></args>
    <cause type="com.example.InnerException" description="InnerException">
      <cause type="java.lang.Throwable" description="cause"></cause>
      <errorCodeString type="java.lang.String" description="errorCodeString">Type mismatch. Expected &quot;Integer&quot;</errorCodeString>
      <localizedMessage type="java.lang.String" description="localizedMessage"></localizedMessage>
    </cause>
    <message type="java.lang.String" description="message">outer wrapper</message>
  </cause>
</error>`;

class ListOfString extends Array<string> {
  get listLength(): number {
    return this.length;
  }
}

function runFlow(fatalAt: number, systemError: unknown): { logs: string[]; result: { count: number; results: Record<string, unknown> } } {
  const scripts = buildFatalScripts(CALIBRATION_PROBES);
  const logs: string[] = [];
  const local: Record<string, unknown> = { pIdx: 0 };
  const context = vm.createContext({
    log: { info: (m: string) => logs.push(m) },
    tw: { local, system: { error: systemError }, object: { GoldenItem: function GoldenItem() {}, listOf: { String: ListOfString } } },
  });
  for (let guard = 0; guard < 10; guard++) {
    vm.runInContext(local.pIdx === fatalAt ? scripts.record : scripts.probe, context);
    vm.runInContext(scripts.next, context);
    if (!((local.pIdx as number) < (local.pCount as number))) break;
  }
  vm.runInContext(scripts.finish, context);
  return { logs, result: joinLog(logs.join('\n')) };
}

describe('golden fatal flow', () => {
  it('is strict ES5 in every script, for the calibration and for every notOnBaw probe', () => {
    for (const probes of [CALIBRATION_PROBES, fatalProbes()]) {
      const scripts = buildFatalScripts(probes);
      for (const text of [scripts.probe, scripts.record, scripts.next, scripts.finish]) expect(checkEs5(text)).toEqual([]);
    }
  });

  it('runs every notOnBaw probe', () => {
    expect(fatalProbes().map((p) => p.id)).toEqual(PROBES.filter((p) => p.notOnBaw !== undefined).map((p) => p.id));
  });

  it('records the innermost cause of tw.system.error and goes on with the next probe', () => {
    const { logs, result } = runFlow(1, { toString: () => ERROR_XML });
    expect(result.count).toBe(3);
    expect(result.results).toEqual({
      'fatal-calibration-safe-1': { ok: { sum: 2 } },
      'fatal-calibration-type-mismatch': { fatal: 'com.example.InnerException: Type mismatch. Expected "Integer"' },
      'fatal-calibration-safe-2': { ok: { length: 3 } },
    });
    expect(logs).toContain(`${FATAL_CAUGHT_MARKER} 1 fatal-calibration-type-mismatch via=text`);
  });

  it('falls back to the outermost type when the error cannot be read', () => {
    const { result } = runFlow(1, { toString: () => 'not xml', getAttribute: () => 'com.example.Outer' });
    expect(result.results['fatal-calibration-type-mismatch']).toEqual({ fatal: 'com.example.Outer' });
  });

  it('shortens a fatal message as other errors are shortened', () => {
    expect(shortFatal('a.B: not declared found in service X')).toBe('a.B: not declared');
    expect(shortFatal('a.B')).toBe('a.B');
    expect(shortFatal('a.B: ' + 'x'.repeat(200))).toBe('a.B: ' + 'x'.repeat(120));
  });

  it('builds the gateway loop: strict ES5, one result per case, a failing case recorded as fatal', () => {
    const scripts = buildGatewayScripts();
    for (const text of Object.values(scripts)) expect(checkEs5(text)).toEqual([]);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    const logs: string[] = [];
    const local: Record<string, unknown> = { pIdx: 0 };
    const context = vm.createContext({
      log: { info: (m: string) => logs.push(m) },
      tw: { local, system: { error: { toString: () => ERROR_XML } }, object: { listOf: { String: ListOfString } } },
    });
    for (let guard = 0; guard < 20; guard++) {
      vm.runInContext(scripts.setCase, context);
      // Stands in for "Call case": case 4 fails, the others take their first flow.
      const n = local.gCase as number;
      if (n === 4) vm.runInContext(scripts.record, context);
      else {
        local.gTaken = 'condition';
        local.gEval = n === 1 ? 'B;' : null;
        vm.runInContext(scripts.recordGateway, context);
      }
      vm.runInContext(scripts.next, context);
      if (!((local.pIdx as number) < (local.pCount as number))) break;
    }
    vm.runInContext(scripts.finish, context);
    const result = joinLog(logs.join('\n'));
    expect(result.flow).toBe('gateways');
    expect(Object.keys(result.results)).toEqual(CASES.map((c) => c.id));
    expect(result.results['gw-q20-order']).toEqual({ ok: { taken: 'condition', evaluated: 'B;' } });
    expect(result.results['gw-default-with-condition']).toEqual({ fatal: 'com.example.InnerException: Type mismatch. Expected "Integer"' });
  });

  it('are the case table of ROUND2.md', () => {
    const doc = readFileSync(path.join(__dirname, 'ROUND2.md'), 'utf8');
    const table = /<!-- golden-cases:start -->\n([\s\S]*?)\n<!-- golden-cases:end -->/.exec(doc)?.[1];
    expect(table).toBe(renderCaseTable());
  });

  // A probe that reads a variable the fatal flow does not declare stops with UndeclaredVariableRuntimeException
  // and measures nothing (seen on BAW 23.0.2 before the flow declared the main flow's variables).
  it('declares every tw.local name the fatal probes use, as the main flow does', () => {
    const names = (code: string) => [
      ...[...code.matchAll(/tw\.local\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]!),
      ...[...code.matchAll(/['"]([A-Za-z_$][\w$]*)['"]\s+in\s+tw\.local\b/g)].map((m) => m[1]!),
    ];
    const declared = new Set(FATAL_FLOW_VARIABLES.map((v) => v.name));
    const onPurpose = new Set<string>(UNDECLARED_ON_PURPOSE);
    const missing = fatalProbes().flatMap((p) => names(p.code).filter((n) => !declared.has(n) && !onPurpose.has(n)).map((n) => `${p.id}: ${n}`));
    expect(missing).toEqual([]);
    expect(names("'pList' in tw.local; tw.local.pItem")).toEqual(['pItem', 'pList']);
    for (const v of GOLDEN_VARIABLES) expect(FATAL_FLOW_VARIABLES.find((f) => f.name === v.name)).toEqual(v);
    expect(new Set(FATAL_FLOW_VARIABLES.map((v) => v.name)).size).toBe(FATAL_FLOW_VARIABLES.length);
    for (const n of UNDECLARED_ON_PURPOSE) expect(declared.has(n)).toBe(false);
  });

  it('are the fatal flow\'s variable table of ROUND2.md', () => {
    const doc = readFileSync(path.join(__dirname, 'ROUND2.md'), 'utf8');
    const table = /<!-- golden-fatal-variables:start -->\n([\s\S]*?)\n<!-- golden-fatal-variables:end -->/.exec(doc)?.[1];
    expect(table).toBe(renderVariableTable(FATAL_FLOW_VARIABLES));
  });
});
