// lanescope-core where Node's APIs are missing: ./smokeEntry is bundled for
// the browser with esbuild (platform "browser", no shims) and run on the
// bytes of twx-kit's synthetic export, twice:
//
// 1. In a fresh V8 context (node:vm) that holds only standard JavaScript and
//    the web APIs a browser has (self, TextDecoder, TextEncoder, timers,
//    atob): no process, Buffer, require, global or setImmediate. Runs
//    everywhere (CI).
// 2. In headless Chrome (--dump-dom), when Chrome is found: the same bundle
//    as a classic script in a page. Skipped elsewhere; LANESCOPE_CHROME names
//    the binary.
//
// Each run opens the export, runs a Raw XML search and a keyword search,
// builds the call graph and the first level of the Explorer trees, and draws
// a process as diagram XML (ELK in the same thread for one without bounds).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as vm from 'node:vm';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRICE_SERVICE_ID, syntheticTwxBytes } from 'twx-kit/testing';
import { runSmoke, type SmokeResult } from './smokeEntry';

const RAW_QUERY = 'Price Order';
const KEYWORD = 'review';

let bundle: string;
let bytes: Uint8Array;
const tmp = mkdtempSync(path.join(tmpdir(), 'lanescope-core-smoke-'));

beforeAll(async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'smokeEntry.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'lanescopeSmoke',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  });
  bundle = result.outputFiles[0].text;
  bytes = await syntheticTwxBytes();
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/**
 * The script a page or a context runs: Node's globals looked up before the
 * bundle runs (jszip's browser build installs a setImmediate polyfill), the
 * bundle, then the smoke run over base64 bytes; the result as JSON.
 */
function runner(): string {
  const base64 = btoa(String.fromCharCode(...bytes));
  return `const nodeGlobals = {};
for (const name of ['process', 'Buffer', 'require', 'global', 'setImmediate', '__dirname']) nodeGlobals[name] = typeof globalThis[name];
${bundle}
;(async () => {
  try {
    const bin = atob(${JSON.stringify(base64)});
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    const result = await lanescopeSmoke.runSmoke(data, ${JSON.stringify(RAW_QUERY)}, ${JSON.stringify(KEYWORD)}, ${JSON.stringify(PRICE_SERVICE_ID)});
    report(JSON.stringify({ ...result, nodeGlobals }));
  } catch (err) {
    report(JSON.stringify({ error: String(err && err.stack || err) }));
  }
})();`;
}

type Reported = SmokeResult & { nodeGlobals: Record<string, string>; error?: string };

function withoutGlobals(result: Reported): SmokeResult {
  const answers: Partial<Reported> = { ...result };
  delete answers.nodeGlobals;
  return answers as SmokeResult;
}

function expectSmoke(result: Reported): void {
  expect(result.error).toBeUndefined();
  expect(Object.values(result.nodeGlobals)).toEqual(Array(6).fill('undefined'));
  expect(result.processes.length).toBeGreaterThan(0);
  expect(result.raw.files).toBeGreaterThan(0);
  expect(result.raw.lines).toBeGreaterThan(0);
  expect(result.keyword.objects.length).toBeGreaterThan(0);
  expect(result.calls.nodes).toBeGreaterThan(1);
  expect(result.calls.callersOfService.length).toBeGreaterThan(0);
  expect(result.contents.length).toBeGreaterThan(0);
  expect(result.callRoots.length).toBeGreaterThan(0);
  expect(result.diagram.shapes).toBeGreaterThan(0);
  expect(result.diagram.elkShapes).toBe(result.diagram.shapes);
  expect(result.diagram.xmlStart).toBe('<?xml');
}

describe('lanescope-core bundled for the browser', () => {
  it('runs in a V8 context without Node APIs (no process, Buffer, require)', async () => {
    let reported: string | undefined;
    const done = new Promise<void>((resolve) => {
      const context = vm.createContext({
        TextDecoder,
        TextEncoder,
        atob,
        btoa,
        setTimeout,
        clearTimeout,
        queueMicrotask,
        report: (json: string) => {
          reported = json;
          resolve();
        },
      });
      // A browser's global object is `self` (windows and workers alike).
      vm.runInContext('globalThis.self = globalThis;', context);
      vm.runInContext(runner(), context, { filename: 'lanescope-core-smoke.js' });
    });
    await done;
    const result = JSON.parse(reported!) as Reported;
    expectSmoke(result);
    // The same answers as in Node.
    expect(withoutGlobals(result)).toEqual(await runSmoke(bytes, RAW_QUERY, KEYWORD, PRICE_SERVICE_ID));
  });

  const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const LINUX_CHROME = '/usr/bin/google-chrome';
  const chrome = process.env.LANESCOPE_CHROME ?? [MAC_CHROME, LINUX_CHROME].find((p) => existsSync(p));

  it.skipIf(!chrome)('runs in headless Chrome', async () => {
    const page = path.join(tmp, 'smoke.html');
    // The result goes into the page; --dump-dom prints it once the virtual time budget is spent.
    const script = `function report(json) { const pre = document.createElement('pre'); pre.id = 'result'; pre.textContent = json; document.body.append(pre); }\n${runner()}`;
    // A file of its own: inline, the "<!--" of bpmn-moddle's XML parser would change how the page ends the script.
    writeFileSync(path.join(tmp, 'smoke.js'), script);
    writeFileSync(page, '<!doctype html><html><body><script src="smoke.js"></script></body></html>');
    const run = spawnSync(
      chrome!,
      ['--headless=new', '--disable-gpu', '--no-sandbox', `--user-data-dir=${path.join(tmp, 'profile')}`, '--virtual-time-budget=20000', '--dump-dom', pathToFileURL(page).href],
      { encoding: 'utf8', timeout: 60_000 },
    );
    const match = /<pre id="result">([\s\S]*?)<\/pre>/.exec(run.stdout);
    expect(match, run.stderr).not.toBeNull();
    const json = match![1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const result = JSON.parse(json) as Reported;
    expectSmoke(result);
    expect(withoutGlobals(result)).toEqual(await runSmoke(bytes, RAW_QUERY, KEYWORD, PRICE_SERVICE_ID));
  }, 90_000);
});
