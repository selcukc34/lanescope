// The webview bundle in a real browser, with the real bpmn-js and the real
// Content Security Policy: what unit tests of the host cannot see (diff
// markers on the canvas, the Changes tab, a click or Enter on one of its
// rows selecting the element, the Trace tab and its rows). Runs headless Chrome over the DevTools
// protocol with Node's own fetch and WebSocket, so it needs no dependency.
//
// Skipped where Chrome is not found (CI). Set LANESCOPE_CHROME to the
// Chrome or Chromium binary to run it elsewhere.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOB_DESCRIPTION_MD } from '../paths';
import { readBpmnPackage } from '../../src/input/bpmnInput';
import { readProcessPackage } from '../../src/bpmn/bpmnReader';
import type { ProcessPackage } from 'lanescope-core/model';
import type { HostMessage, RenderMessage } from '../../src/views/protocol';
import { ViewerSession, type RawHost, type Timers } from '../../src/views/viewerSession';
import { readRawArchive } from 'lanescope-core/raw-text';
import { syntheticTwxBytes } from 'twx-kit/testing';
import JSZip from 'jszip';
import { buildCsp, buildReportHtml } from '../../src/views/webviewHtml';
import { buildAppReportData } from 'twx-diff-report';
import { openTwx } from 'twx-kit/core';
import { readTwxPackage } from '../../src/twx/twxFile';
import { hasLocalTwx, localTwx } from '../localFixtures';
import { NOTIFY_TASK_ID, V1_ZIP, V2_ZIP } from '../bobV2';
import { BPD_ID, DISCOUNT_SERVICE_ID, KIT_ENTRY, NOTIFY_SERVICE_ID, PARCEL_BO_ID, PRICE_SERVICE_ID, ROUTE_SERVICE_ID, SEND_NOTICE_ID, syntheticTwxPackage } from '../syntheticPackage';
import { BPD_ENTRY, CHECK_STOCK_ID, editedTwxPackage, packageOf, renameInBpd, subProcessPair, syntheticPair } from '../twxPairs';

const DESCRIPTION_MD = BOB_DESCRIPTION_MD;

/**
 * Renders of a package with a description attached: the first one (as found
 * next to the file), the one after a pick (with showTrace), and the level a
 * message from the webview opens.
 */
async function traceRenders(pkg: ProcessPackage, md: string) {
  const renders: RenderMessage[] = [];
  const s = new ViewerSession({
    fileName: 'order.zip',
    load: async () => pkg,
    post: (m) => void (m.type === 'render' && renders.push(m)),
    descriptions: { read: async () => md, attached: () => undefined },
  });
  await s.handleMessage({ type: 'ready' });
  await s.setDescription('/work/order-description.md');
  const found = renders[renders.length - 1];
  await s.setDescription('/work/order-description.md', true);
  const picked = renders[renders.length - 1];
  return { found, picked, open: async (msg: unknown) => (await s.handleMessage(msg), renders[renders.length - 1]) };
}

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CHROME = process.env.LANESCOPE_CHROME ?? (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
const ROOT = path.join(__dirname, '..', '..');
const MANAGER_TASK_ID = 'bpmnid-8bb2f288-e134-5909-b32a-670be5367f60';
const ROUTE_GATEWAY_ID = 'bpmnid-77703ca3-6892-5eb3-99bb-7aace6e9d4d5';
const SYSTEM_LANE_ID = 'bpmnid-b5e70782-904e-5775-923d-ee932662da40';
const EXCEPTION_FLOW_ID = 'bpmnid-e60e39f8-8ad4-5c29-a934-8bc13a6f4a3e';

/**
 * Stands in for the VS Code webview API and records what the page posts,
 * reports and keeps. A \`?state=<json>\` query is the state VS Code hands a
 * webview rebuilt after its editor tab was hidden.
 */
const STUB = `
window.__posted = [];
window.__state = (() => { const s = new URLSearchParams(location.search).get('state'); return s === null ? undefined : JSON.parse(s); })();
window.__errors = [];
window.acquireVsCodeApi = () => ({
  postMessage: (m) => window.__posted.push(m),
  getState: () => window.__state,
  setState: (s) => { window.__state = s; },
});
window.addEventListener('error', (e) => window.__errors.push(String(e.message)));
document.addEventListener('securitypolicyviolation', (e) => window.__errors.push('CSP ' + e.violatedDirective));
// The page's short timers (the search and selection debounces, diagram-js's
// own), so a test can wait until they have run instead of sleeping. Timers of
// a second or more (the load watchdog, the Copy label) are not waited for.
(() => {
  const realSetTimeout = window.setTimeout.bind(window);
  const realClearTimeout = window.clearTimeout.bind(window);
  const pending = new Set();
  window.setTimeout = (fn, ms, ...args) => {
    const id = realSetTimeout(() => { pending.delete(id); fn(...args); }, ms);
    if ((Number(ms) || 0) < 1000) pending.add(id);
    return id;
  };
  window.clearTimeout = (id) => { pending.delete(id); realClearTimeout(id); };
  let settles = 0;
  // Resolves once every message posted before it was handled (a render draws
  // within its message's task: bpmn-js imports without timers) and no short
  // timer is left.
  window.__settled = () => new Promise((resolve) => {
    const token = '__settled:' + ++settles;
    const check = () => (pending.size === 0 ? resolve(true) : realSetTimeout(check, 10));
    const onMessage = (e) => { if (e.data === token) { window.removeEventListener('message', onMessage); check(); } };
    window.addEventListener('message', onMessage);
    window.postMessage(token, '*');
  });
  // Waits until \`condition()\` is true, without adding a timer the page would wait for.
  window.__until = (condition) => new Promise((resolve) => { const t = () => (condition() ? resolve(true) : realSetTimeout(t, 20)); t(); });
})();
`;

/** A few VS Code theme variables, as the webview gets them (dark theme). */
const THEME = [
  '--vscode-editor-background:#1e1e1e',
  '--vscode-editor-foreground:#d4d4d4',
  '--vscode-foreground:#cccccc',
  '--vscode-focusBorder:#0078d4',
  '--vscode-textLink-foreground:#3794ff',
  '--vscode-gitDecoration-addedResourceForeground:#81b88b',
  '--vscode-gitDecoration-modifiedResourceForeground:#e2c08d',
].join(';');

class Page {
  private id = 0;
  private readonly pending = new Map<number, (m: { result?: unknown; error?: unknown }) => void>();

  constructor(private readonly ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: unknown };
      if (m.id !== undefined) this.pending.get(m.id)?.(m);
    };
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<{ result?: unknown; error?: unknown }> {
    const id = ++this.id;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluates an expression in the page (awaiting a promise) and returns its value. */
  async eval<T>(expression: string): Promise<T> {
    const m = (await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as {
      result?: { result?: { value?: T }; exceptionDetails?: { text: string } };
    };
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.text);
    return m.result?.result?.value as T;
  }

  /** A real mouse click in the middle of the first button whose text includes `text`. */
  async clickButton(text: string): Promise<void> {
    const at = await this.eval<{ x: number; y: number } | null>(
      `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + Math.min(10, r.width / 2), y: r.y + r.height / 2 }; })()`,
    );
    if (!at) throw new Error(`No button "${text}"`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }
  }

  /** A real mouse click in the middle of the first element matching `selector`. */
  async clickSelector(selector: string): Promise<void> {
    const at = await this.eval<{ x: number; y: number } | null>(
      `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    if (!at) throw new Error(`Nothing matches ${selector}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }
  }

  async pressKey(key: string, code = key, keyCode = 0): Promise<void> {
    for (const type of ['keyDown', 'keyUp']) {
      await this.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode });
    }
  }

  /** A real mouse click at a point of the page. */
  async clickAt(x: number, y: number): Promise<void> {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  }

  async pressEnter(): Promise<void> {
    for (const type of ['keyDown', 'keyUp']) {
      await this.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    }
  }

  /** Opens the harness afresh and posts `render` as the host would. */
  async open(url: string, render: RenderMessage, before = ''): Promise<void> {
    await this.send('Page.navigate', { url });
    await this.eval(`new Promise((r) => { const t = () => (document.querySelector('.tab') ? r(true) : setTimeout(t, 20)); t(); })`);
    await this.eval(`(async () => { ${before}; window.postMessage(${JSON.stringify(render)}, '*'); })()`);
    await this.eval(`window.__until(() => document.querySelector('.djs-element') && document.querySelector('.overlay').hidden)`);
    // The first render tells the host its selection after a debounce: wait for it, so it never
    // lands in __posted after a test has emptied it.
    await this.eval(`window.__until(() => window.__posted.some((m) => m.type === 'selectionChanged'))`);
    await this.settle();
  }

  /** Waits until the page has handled what was posted to it and its debounces have run. */
  async settle(): Promise<void> {
    await this.eval('window.__settled()');
  }

  /** Posts a host message to the page, then waits until the page has settled. */
  async post(message: unknown): Promise<void> {
    await this.eval(`window.postMessage(${JSON.stringify(message)}, '*')`);
    await this.settle();
  }
}

/** A Bob process with a sub-process that opens (Prepare) and an empty one. */
const SUB_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="http://example.com/sub">
  <bpmn:process id="order" name="Order">
    <bpmn:startEvent id="start" name="Start"/>
    <bpmn:subProcess id="prepare" name="Prepare">
      <bpmn:startEvent id="prepStart" name="Prepare Start"/>
      <bpmn:task id="pick" name="Pick Items"/>
      <bpmn:endEvent id="prepEnd" name="Prepare End"/>
      <bpmn:sequenceFlow id="sf1" sourceRef="prepStart" targetRef="pick"/>
      <bpmn:sequenceFlow id="sf2" sourceRef="pick" targetRef="prepEnd"/>
    </bpmn:subProcess>
    <bpmn:subProcess id="empty" name="Empty"/>
    <bpmn:endEvent id="end" name="End"/>
    <bpmn:sequenceFlow id="f1" sourceRef="start" targetRef="prepare"/>
    <bpmn:sequenceFlow id="f2" sourceRef="prepare" targetRef="empty"/>
    <bpmn:sequenceFlow id="f3" sourceRef="empty" targetRef="end"/>
  </bpmn:process>
</bpmn:definitions>`;

/** The first render of a package, as the host posts it. */
async function plainRender(pkg: ProcessPackage): Promise<RenderMessage> {
  const renders: RenderMessage[] = [];
  const s = new ViewerSession({ fileName: 'order.bpmn', load: async () => pkg, post: (m) => void (m.type === 'render' && renders.push(m)) });
  await s.handleMessage({ type: 'ready' });
  return renders[renders.length - 1];
}

async function renderOf(open: ProcessPackage, base: ProcessPackage): Promise<{ withShow: RenderMessage; again: RenderMessage }> {
  const renders: RenderMessage[] = [];
  const s = new ViewerSession({
    fileName: 'order-delivery-process.v2.zip',
    load: async () => open,
    post: (m) => void (m.type === 'render' && renders.push(m)),
    comparer: { chooseBase: async () => '/work/order-delivery-process.zip', loadBase: async () => base, failed: () => undefined },
  });
  await s.start();
  await s.handleMessage({ type: 'ready' });
  await s.requestCompare();
  const withShow = renders[renders.length - 1];
  // A reloaded webview gets the same render back, without the one-time flag.
  await s.handleMessage({ type: 'ready' });
  return { withShow, again: renders[renders.length - 1] };
}

/**
 * Compare With… between two TWX exports (twx-diff): the render after the
 * base was picked, with "Synthetic Order" chosen, and (`level`) the one of a
 * sub-process level opened then.
 */
async function twxRenders(pair: { base: Uint8Array; head: Uint8Array }, level?: string): Promise<{ root: RenderMessage; level?: RenderMessage }> {
  const renders: RenderMessage[] = [];
  const head = await packageOf(pair.head, '/work/Synthetic App - 1.1.twx');
  const base = await packageOf(pair.base, '/work/Synthetic App - 1.0.twx');
  const s = new ViewerSession({
    fileName: 'Synthetic App - 1.1.twx',
    load: async () => head,
    post: (m) => void (m.type === 'render' && renders.push(m)),
    comparer: { chooseBase: async () => '/work/Synthetic App - 1.0.twx', loadBase: async () => base, failed: () => undefined },
    reports: { show: () => ({ open: true, show: () => undefined }), failed: () => undefined },
  });
  await s.start();
  await s.handleMessage({ type: 'ready' });
  await s.handleMessage({ type: 'selectProcess', processId: head.processes.find((p) => p.name === 'Synthetic Order')!.id });
  await s.requestCompare();
  const root = renders[renders.length - 1];
  if (level === undefined) return { root };
  await s.handleMessage({ type: 'openCallee', calleeId: level, path: s.currentPath });
  return { root, level: renders[renders.length - 1] };
}

/** The transform of the diagram's viewport: the same text means the same view (position and zoom). */
const viewport = `document.querySelector('.djs-container .viewport').getAttribute('transform')`;

/** Where an element is in the canvas: its distance from each edge and from the middle (CSS pixels). */
const placement = (id: string) => `(() => {
  const e = document.querySelector('[data-element-id="${id}"] .djs-visual').getBoundingClientRect();
  const c = document.querySelector('.canvas').getBoundingClientRect();
  return { left: e.left - c.left, top: e.top - c.top, right: c.right - e.right, bottom: c.bottom - e.bottom,
    fromMiddle: Math.hypot(e.left + e.width / 2 - (c.left + c.width / 2), e.top + e.height / 2 - (c.top + c.height / 2)) };
})()`;
type Placement = { left: number; top: number; right: number; bottom: number; fromMiddle: number };
const scaleOf = (transform: string) => Number(/matrix\(([^ ,)]+)/.exec(transform)?.[1]);

// Each test drives the page and waits for it (page loads, host answers, the
// page's debounces: see window.__settled), never for a fixed time, so a test
// takes a few seconds and more under load; the default 5 s is too tight.
// Local only: skipped where Chrome is not found.
const BROWSER_TEST_TIMEOUT_MS = 30_000;

describe.skipIf(!CHROME)('webview in a real browser', { timeout: BROWSER_TEST_TIMEOUT_MS }, () => {
  let dir: string;
  let url: string;
  let chrome: ChildProcess;
  let page: Page;
  let ws: WebSocket;
  let render: RenderMessage;
  let renderAgain: RenderMessage;
  /** A TWX process compared with a version where a task inside the sub-process "Check Stock" has another name. */
  let subRender: RenderMessage;
  /** SUB_BPMN: a sub-process that opens and an empty one. */
  let drillRender: RenderMessage;
  /** Two TWX exports compared with twx-diff: twx-diff's synthetic pair, and the sub-process "Check Stock" of a pair that changes a script inside it. */
  let twxRender: RenderMessage;
  let twxCheckStock: RenderMessage;
  /** The diff report panel's page (webview/report.ts) with twx-diff-report's data of twx-diff's synthetic pair. */
  let reportUrl: string;
  /** The same, opened at the business object Parcel (the link a row of Other objects gives). */
  let reportAtParcelUrl: string;
  let trace: Awaited<ReturnType<typeof traceRenders>>;
  let v1Package: ProcessPackage;
  let subTrace: Awaited<ReturnType<typeof traceRenders>>;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'lanescope-browser-'));
    const site = path.join(dir, 'site');
    mkdirSync(site);
    await esbuild.build({
      entryPoints: [path.join(ROOT, 'webview/main.ts')],
      outfile: path.join(site, 'main.js'),
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      logLevel: 'silent',
    });
    await esbuild.build({
      entryPoints: [path.join(ROOT, 'webview/report.ts')],
      outfile: path.join(site, 'report.js'),
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      logLevel: 'silent',
    });
    writeFileSync(path.join(site, 'stub.js'), STUB);
    writeFileSync(
      path.join(site, 'index.html'),
      `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${buildCsp('file:', 'N0NCE')}">
<link rel="stylesheet" href="main.css"><title>Lanescope</title></head>
<body class="vscode-dark" style="${THEME}"><div id="root"></div>
<script nonce="N0NCE" src="stub.js"></script><script nonce="N0NCE" src="main.js"></script></body></html>`,
    );
    url = pathToFileURL(path.join(site, 'index.html')).href;

    const v1 = await readProcessPackage(await readBpmnPackage(V1_ZIP));
    const v2 = await readProcessPackage(await readBpmnPackage(V2_ZIP));
    ({ withShow: render, again: renderAgain } = await renderOf(v2, v1));
    // Renamed in the export itself: two TWX exports are compared by twx-diff.
    const renamed = await editedTwxPackage({ subProcess: true }, { [BPD_ENTRY]: renameInBpd('Count Items', 'Count All Items') });
    drillRender = await plainRender(
      await readProcessPackage({ path: '/work/order.bpmn', format: 'bpmn', bpmnFileName: 'order.bpmn', bpmnText: SUB_BPMN, xsdFiles: {} }),
    );
    ({ withShow: subRender } = await renderOf(renamed, await syntheticTwxPackage({ subProcess: true })));
    ({ root: twxRender } = await twxRenders(await syntheticPair()));
    const pair = await syntheticPair();
    const reportData = await buildAppReportData(
      { fileName: 'Synthetic App - 1.0.twx', file: await openTwx(pair.base, { path: 'Synthetic App - 1.0.twx' }) },
      { fileName: 'Synthetic App - 1.1.twx', file: await openTwx(pair.head, { path: 'Synthetic App - 1.1.twx' }) },
    );
    const reportHtml = buildReportHtml({ cspSource: 'file:', scriptUri: 'report.js', styleUri: 'report.css', nonce: 'N0NCE', title: 'Changes', data: reportData });
    // The stub records errors and CSP violations; it runs first, with the nonce, as the page's own script does.
    writeFileSync(path.join(site, 'report.html'), reportHtml.replace('<script nonce="N0NCE" src="report.js">', '<script nonce="N0NCE" src="stub.js"></script><script nonce="N0NCE" src="report.js">'));
    reportUrl = pathToFileURL(path.join(site, 'report.html')).href;
    const atParcel = buildReportHtml({ cspSource: 'file:', scriptUri: 'report.js', styleUri: 'report.css', nonce: 'N0NCE', title: 'Changes', data: reportData, link: { object: PARCEL_BO_ID } });
    writeFileSync(path.join(site, 'report-parcel.html'), atParcel);
    reportAtParcelUrl = pathToFileURL(path.join(site, 'report-parcel.html')).href;
    ({ level: twxCheckStock } = (await twxRenders(await subProcessPair(), `sub:${CHECK_STOCK_ID}`)) as { level: RenderMessage });
    v1Package = v1;
    trace = await traceRenders(v1, readFileSync(DESCRIPTION_MD, 'utf8'));
    subTrace = await traceRenders(
      await readProcessPackage({ path: '/work/order.bpmn', format: 'bpmn', bpmnFileName: 'order.bpmn', bpmnText: SUB_BPMN, xsdFiles: {} }),
      '## Main process steps\n- Prepare\n- Pick Items\n',
    );

    const profile = path.join(dir, 'profile');
    chrome = spawn(CHROME!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--allow-file-access-from-files', '--no-first-run', '--window-size=1400,900', 'about:blank'], {
      stdio: 'ignore',
    });
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let i = 0; i < 200 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
    const port = readFileSync(portFile, 'utf8').split('\n')[0];
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
    ws = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    page = new Page(ws);
    await page.send('Page.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  }, 60_000);

  afterAll(async () => {
    ws?.close();
    if (chrome && chrome.exitCode === null) {
      const exited = new Promise((r) => chrome.once('exit', r));
      chrome.kill();
      await exited;
    }
    // Chrome's helpers may still be closing files in the profile for a moment.
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('marks added and changed elements and opens the Changes tab after Compare…', async () => {
    // The user was on the Data tab.
    await page.open(url, render, `document.getElementById('tab-data').click()`);
    const shown = await page.eval<{ tab: string; state: unknown; added: string[]; changed: string[]; errors: string[] }>(`({
      tab: document.querySelector('.tab.active').textContent,
      state: window.__state,
      added: [...document.querySelectorAll('.ls-diff-added')].map((e) => e.getAttribute('data-element-id')),
      changed: [...document.querySelectorAll('.ls-diff-changed')].map((e) => e.getAttribute('data-element-id')),
      errors: window.__errors,
    })`);
    expect(shown.tab).toBe('Changes (10)');
    expect(shown.state).toEqual({ tab: 'changes' });
    expect(shown.added.sort()).toEqual(Object.entries(render.diff!.marks).filter(([, m]) => m === 'added').map(([id]) => id).sort());
    expect(shown.changed.sort()).toEqual(Object.entries(render.diff!.marks).filter(([, m]) => m === 'changed').map(([id]) => id).sort());
    expect(shown.errors).toEqual([]);
  });

  it('makes only added and changed diagram rows buttons; removed and business object rows are plain text', async () => {
    await page.open(url, render);
    const rows = await page.eval<{ buttons: string[]; plain: string[] }>(`({
      buttons: [...document.querySelectorAll('.change-list button.link')].map((b) => b.textContent),
      plain: [...document.querySelectorAll('.change-list .change-label')].map((s) => s.textContent),
    })`);
    expect(rows.buttons).toEqual([
      'Task "Notify Customer SF"',
      'Flow "To Order Auto Approved"',
      'User task "Manager Review"',
      'User task "Handle Exception"',
      'Flow "Valid"',
      'Flow "AUTO_APPROVE"',
      'Flow "To Notify Customer SF"',
    ]);
    expect(rows.plain).toEqual(['Task "Lookup Country Info SF"', 'Flow "To Determine Order Route SF"', 'Business object "OrderRequest"']);
  });

  it('selects the element of a clicked row, scrolls it into view and shows its details', async () => {
    await page.open(url, render);
    // Zoomed in far enough that the new task is out of view.
    await page.eval(`(() => { const plus = [...document.querySelectorAll('button')].find((b) => b.textContent === '+'); for (let i = 0; i < 8; i++) plus.click(); })()`);
    const inView = `(() => { const t = document.querySelector('[data-element-id="${NOTIFY_TASK_ID}"]').getBoundingClientRect(); const c = document.querySelector('.canvas').getBoundingClientRect(); return t.left >= c.left && t.right <= c.right && t.top >= c.top && t.bottom <= c.bottom; })()`;
    expect(await page.eval<boolean>(inView)).toBe(false);

    await page.clickButton('Task "Notify Customer SF"');
    const after = await page.eval<{ selected: string[]; glow: string; details: string; tab: string }>(`({
      selected: [...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id')),
      glow: getComputedStyle(document.querySelector('.djs-element.selected .djs-visual')).filter,
      details: document.querySelector('[aria-labelledby="tab-details"] h2').textContent,
      tab: document.querySelector('.tab.active').textContent,
    })`);
    expect(after.selected).toEqual([NOTIFY_TASK_ID]);
    expect(after.glow).toMatch(/drop-shadow/);
    expect(after.details).toBe('Notify Customer SF');
    expect(after.tab).toBe('Details');
    expect(await page.eval<boolean>(inView)).toBe(true);
    // Bob output: the Details hold the element only, as before (a Changes section is for two TWX exports).
    expect(await page.eval<number>(`document.querySelectorAll('[aria-labelledby="tab-details"] .change').length`)).toBe(0);
  });

  it('works from the keyboard: Enter on a focused row', async () => {
    await page.open(url, render);
    await page.eval(`[...document.querySelectorAll('.change-list button.link')].find((b) => b.textContent === 'User task "Manager Review"').focus()`);
    await page.pressEnter();
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id'))`)).toEqual([MANAGER_TASK_ID]);
    expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Details');
  });

  it('marks a sub-process with inner changes, and a row of an element inside it selects the sub-process', async () => {
    const checkId = Object.values(subRender.elements).find((e) => e.name === 'Check Stock')!.id;
    await page.open(url, subRender);
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.djs-element.ls-diff-changed')].map((e) => e.getAttribute('data-element-id'))`)).toEqual([checkId]);
    await page.clickButton('Script task "Count All Items" in Check Stock');
    const after = await page.eval<{ selected: string[]; details: string; errors: string[] }>(`({
      selected: [...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id')),
      details: document.querySelector('[aria-labelledby="tab-details"] h2').textContent,
      errors: window.__errors,
    })`);
    expect(after).toEqual({ selected: [checkId], details: 'Check Stock', errors: [] });
    // Selected from the Changes tab: its drill-down arrow shows.
    expect(
      await page.eval<string[]>(
        `[...document.querySelectorAll('.ls-drilldown')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.closest('.djs-overlays').getAttribute('data-container-id'))`,
      ),
    ).toEqual([checkId]);
  });

  it('two TWX exports (twx-diff): marks, a row to its Details with its changes, and the other objects', async () => {
    await page.open(url, twxRender);
    const shown = await page.eval<{ tab: string; added: string[]; changed: string[]; colours: string[]; other: string; open: boolean; errors: string[] }>(`({
      tab: document.querySelector('.tab.active').textContent,
      added: [...document.querySelectorAll('.djs-element.ls-diff-added')].map((e) => e.getAttribute('data-element-id')).sort(),
      changed: [...document.querySelectorAll('.djs-element.ls-diff-changed')].map((e) => e.getAttribute('data-element-id')).sort(),
      colours: ['node_score', 'node_done'].map((id) => getComputedStyle(document.querySelector('[data-element-id="' + id + '"] .djs-visual > :first-child')).stroke),
      other: document.querySelector('.other-objects > summary').textContent,
      open: document.querySelector('.other-objects').open,
      errors: window.__errors,
    })`);
    // 3 added, 2 removed, 3 changed elements of Synthetic Order, and 9 other objects.
    expect(shown).toEqual({
      tab: 'Changes (17)',
      added: ['flow_score-in', 'flow_score-out', 'node_score'],
      changed: ['node_approval', 'node_done', 'node_review'],
      colours: ['rgb(129, 184, 139)', 'rgb(226, 192, 141)'],
      other: 'Other objects (9)',
      open: false,
      errors: [],
    });
    expect(await page.eval<string>(`document.querySelector('.not-listed').textContent`)).toBe('Not listed: 1 object regenerated by BAW with no visible change, 1 with layout changes only');

    await page.clickButton('Service task "Score"');
    const details = await page.eval<{ selected: string[]; title: string; change: string; code: string[] }>(`({
      selected: [...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id')),
      title: document.querySelector('[aria-labelledby="tab-details"] h2').textContent,
      change: document.querySelector('[aria-labelledby="tab-details"] .change .change-line').textContent,
      code: [...document.querySelectorAll('[aria-labelledby="tab-details"] .code-change')].map((c) => c.textContent),
    })`);
    expect(details).toEqual({ selected: ['node_score'], title: 'Score', change: 'AddedService task "Score" (input mappings: amount)', code: ['Input mapping added: amount+tw.local.total'] });

    await page.eval(`document.getElementById('tab-changes').click()`);
    await page.clickSelector('.other-objects > summary');
    const other = await page.eval<{ open: boolean; rows: string[] }>(`({
      open: document.querySelector('.other-objects').open,
      rows: [...document.querySelectorAll('.other-objects .change-line')].map((r) => r.textContent),
    })`);
    expect(other.open).toBe(true);
    // The removed service leads to the report: its row says so ("↗ report").
    expect(other.rows.slice(0, 3)).toEqual(['Client-side human serviceUnnamed client-side human service 00000000', 'Service flowNotify Customer↗ report', 'Service flowPrice Order']);
    expect(other.rows).toHaveLength(9);
    expect(await page.eval<string[]>('window.__errors')).toEqual([]);
  });

  it('two TWX exports: Open report asks the host for the diff report', async () => {
    await page.open(url, twxRender);
    await page.eval('window.__posted.length = 0');
    await page.clickButton('Open report');
    expect(await page.eval<unknown[]>(`window.__posted.filter((m) => m.type === 'openReport')`)).toEqual([{ type: 'openReport' }]);
    // Bob output: no such button.
    await page.open(url, render);
    expect(await page.eval<number>(`[...document.querySelectorAll('button')].filter((b) => b.textContent === 'Open report').length`)).toBe(0);
  });

  it('the diff report panel: twx-diff-report\'s page under the viewer\'s CSP, with its list and marks', async () => {
    await page.send('Page.navigate', { url: reportUrl });
    await page.eval(`new Promise((r) => { const t = () => (location.href === ${JSON.stringify(reportUrl)} && window.__until && document.querySelector('.object-item') ? r(true) : setTimeout(t, 20)); t(); })`);
    await page.eval(`window.__until(() => document.querySelectorAll('[data-side="head"] .ls-diff-added').length > 0)`);
    const shown = await page.eval<{ items: number; title: string; marked: number; errors: string[] }>(`({
      items: document.querySelectorAll('.object-item').length,
      title: document.title,
      marked: document.querySelectorAll('[data-side="head"] .ls-diff-added, [data-side="head"] .ls-diff-changed').length,
      errors: window.__errors,
    })`);
    // As twx-diff-report's own test of the pair: 10 objects listed (layout-only and regenerated hidden), 6 marks on Synthetic Order.
    expect(shown).toEqual({ items: 10, title: 'Changes', marked: 6, errors: [] });
    await page.eval(`[...document.querySelectorAll('.object-item')].find((e) => e.dataset.key === ${JSON.stringify(PRICE_SERVICE_ID)}).click()`);
    await page.eval(`window.__until(() => document.querySelectorAll('.sections .code-block tr.added').length > 0)`);
    expect(await page.eval<string[]>(`window.__errors`)).toEqual([]);
    // Another row of Other objects: the host sends the panel where to go (a removed service, shown on its base side).
    const head = `document.querySelector('main .object-head h2')?.firstChild?.textContent`;
    await page.eval(`window.postMessage({ type: 'reportLink', link: { object: ${JSON.stringify(NOTIFY_SERVICE_ID)} } }, '*')`);
    await page.eval(`window.__until(() => ${head} === 'Notify Customer')`);
    // A link the page does not know, or of another shape, changes nothing it cannot show.
    await page.eval(`window.postMessage({ type: 'reportLink', link: { object: 42 } }, '*')`);
    await page.settle();
    expect(await page.eval<string[]>(`window.__errors`)).toEqual([]);
  });

  it('the diff report panel opens at the object its link names', async () => {
    await page.send('Page.navigate', { url: reportAtParcelUrl });
    await page.eval(`new Promise((r) => { const t = () => (location.href === ${JSON.stringify(reportAtParcelUrl)} && document.querySelector('main .object-head h2') ? r(true) : setTimeout(t, 20)); t(); })`);
    expect(await page.eval<string>(`document.querySelector('main .object-head h2').firstChild.textContent`)).toBe('Parcel');
  });

  it('two TWX exports: the changed script of an element inside a sub-process, line by line in its Details', async () => {
    await page.open(url, twxCheckStock);
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.djs-element.ls-diff-changed')].map((e) => e.getAttribute('data-element-id')).sort()`)).toEqual(['node_count', 'node_reserve']);
    await page.eval(`document.getElementById('tab-changes').click()`);
    await page.clickButton('Script task "Count Items" in Check Stock');
    const code = await page.eval<{ title: string; lines: Array<[string, string]> }>(`({
      title: document.querySelector('[aria-labelledby="tab-details"] .code-change-title').textContent,
      lines: [...document.querySelectorAll('[aria-labelledby="tab-details"] .diff-line')].map((l) => [l.className, l.textContent]),
    })`);
    expect(code).toEqual({
      title: 'Script changed (+1 −1 lines)',
      lines: [
        ['diff-line hunk', '@@ -1,1 +1,1 @@'],
        ['diff-line removed', '-tw.local.count = 1;'],
        ['diff-line added', '+tw.local.count = 2;'],
      ],
    });
  });

  it('shows our drill-down arrow only on the selected sub-process that opens; a click opens its level and the canvas stays', async () => {
    expect(drillRender.elements.prepare).toMatchObject({ openCallee: 'sub:prepare' });
    expect(drillRender.elements.empty).toMatchObject({ openUnavailable: 'Empty sub-process' });
    await page.open(url, drillRender);
    const state = `({
      arrows: [...document.querySelectorAll('.bjs-drilldown')]
        .filter((b) => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0)
        .map((b) => [b.closest('.djs-overlays').getAttribute('data-container-id'), b.classList.contains('ls-drilldown'), b.title]),
      breadcrumbs: document.querySelectorAll('.bjs-breadcrumbs').length,
      start: document.querySelector('[data-element-id="start"]').getBoundingClientRect().width > 0,
      details: document.querySelector('[aria-labelledby="tab-details"] h2').textContent,
    })`;
    type State = { arrows: unknown[]; breadcrumbs: number; start: boolean; details: string };
    const ARROW = ['prepare', true, 'Open Prepare'];

    // Nothing selected: no arrow; no breadcrumb of bpmn-js.
    expect(await page.eval<State>(state)).toMatchObject({ arrows: [], breadcrumbs: 0, start: true });
    // The sub-process selected: its arrow, and only that one.
    await page.clickSelector('[data-element-id="prepare"] .djs-hit');
    expect(await page.eval<State>(state)).toMatchObject({ arrows: [ARROW], details: 'Prepare' });
    // Another element: gone. The empty sub-process: none.
    await page.clickSelector('[data-element-id="start"] .djs-hit');
    expect((await page.eval<State>(state)).arrows).toEqual([]);
    await page.clickSelector('[data-element-id="empty"] .djs-hit');
    expect(await page.eval<State>(state)).toMatchObject({ arrows: [], details: 'Empty' });
    // The empty canvas: gone.
    await page.clickSelector('[data-element-id="prepare"] .djs-hit');
    const box = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.canvas').getBoundingClientRect(); return { x: r.x + 4, y: r.bottom - 4 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
    expect((await page.eval<State>(state)).arrows).toEqual([]);

    // A re-render that keeps the selection (a toggle) keeps the arrow on it.
    await page.clickSelector('[data-element-id="prepare"] .djs-hit');
    await page.post({ ...drillRender, preserveView: true });
    expect(await page.eval<State>(state)).toMatchObject({ arrows: [ARROW], details: 'Prepare' });

    // A click on the arrow opens the level, as a double-click does; the canvas stays on the process.
    await page.eval('window.__posted.length = 0');
    await page.clickSelector('.ls-drilldown');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'openCallee', calleeId: 'sub:prepare', path: ['order'] }]);
    expect(await page.eval<State>(state)).toMatchObject({ breadcrumbs: 0, start: true });
    expect(await page.eval<string[]>('window.__errors')).toEqual([]);
  });

  it('keeps the drill-down arrows out of an exported image', async () => {
    await page.open(url, drillRender);
    const xml = drillRender.xml;
    await page.eval(`window.postMessage(${JSON.stringify({ type: 'exportSource', requestId: 'export-1', format: 'svg', xml })}, '*')`);
    await page.eval(`new Promise((r) => { const t = () => (window.__posted.some((m) => m.type === 'exportData') ? r(true) : setTimeout(t, 20)); t(); })`);
    const svg = await page.eval<string>(`(() => { const m = window.__posted.find((m) => m.type === 'exportData'); return typeof m.data === 'string' ? m.data : JSON.stringify(m); })()`);
    expect(svg).toContain('<svg');
    expect(svg).not.toMatch(/drilldown|<button/);
    expect(await page.eval<number>(`document.querySelectorAll('.bjs-breadcrumbs').length`)).toBe(0);
  });

  it('opens the saved tab when the webview is rebuilt (its editor tab was shown again)', async () => {
    await page.open(url, renderAgain, `document.getElementById('tab-warnings').click()`);
    const saved = await page.eval<unknown>('window.__state');
    expect(saved).toEqual({ tab: 'warnings' });

    await page.open(`${url}?state=${encodeURIComponent(JSON.stringify(saved))}`, renderAgain);
    const shown = await page.eval<{ tab: string; state: unknown; errors: string[] }>(`({
      tab: document.querySelector('.tab.active').textContent,
      state: window.__state,
      errors: window.__errors,
    })`);
    expect(shown.tab).toMatch(/^Warnings/);
    expect(shown.state).toEqual({ tab: 'warnings' });
    expect(shown.errors).toEqual([]);
  });

  it('opens Details when the saved tab is not one it knows', async () => {
    await page.open(`${url}?state=${encodeURIComponent(JSON.stringify({ tab: 'settings' }))}`, renderAgain);
    expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Details');
  });

  it('hides the Trace tab while no description is attached', async () => {
    await page.open(url, renderAgain);
    expect(await page.eval<boolean>(`document.getElementById('tab-trace').hidden`)).toBe(true);
  });

  it('shows the Trace tab with a found description, without switching to it', async () => {
    await page.open(url, trace.found);
    const shown = await page.eval<{ hidden: boolean; active: string; summary: string; file: string; groups: string[]; errors: string[] }>(`({
      hidden: document.getElementById('tab-trace').hidden,
      active: document.querySelector('.tab.active').textContent,
      summary: document.querySelector('.trace-summary').textContent,
      file: document.querySelector('.trace-file').textContent,
      groups: [...document.querySelectorAll('.trace h3')].map((h) => h.textContent),
      errors: window.__errors,
    })`);
    expect(shown).toEqual({
      hidden: false,
      active: 'Details',
      summary: '24 of 24 checkable items found (19 exact, 5 near) · 0 missing · 17 unchecked · 1 extra',
      file: 'Checked against order-description.md',
      groups: [
        'Main process steps',
        'Gateway paths · after Determine Order Route',
        'Business object · OrderRequest',
        'Human tasks · Manager Approval',
        'Human tasks · Compliance Review',
        'Human tasks · Handle Exception',
        'Not in the description',
      ],
      errors: [],
    });
    // No marks on the canvas.
    expect(await page.eval<number>(`document.querySelectorAll('.ls-diff-added, .ls-diff-changed').length`)).toBe(0);
  });

  it('opens the Trace tab after a pick and shows icons and near matches', async () => {
    await page.open(url, trace.picked);
    const rows = await page.eval<string[][]>(
      `[...document.querySelectorAll('.trace-row')].slice(0, 3).map((r) => [r.querySelector('.trace-icon').textContent, r.querySelector('.trace-body > :first-child').textContent, r.querySelector('.trace-detail').textContent])`,
    );
    // Extra items are normal additions: the tab counts missing items only.
    expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Trace');
    expect(rows).toEqual([
      ['≈', 'Submit Order', "matched as 'Order Submitted'"],
      ['≈', 'Validate Order', "matched as 'Validate Order SF'"],
      ['≈', 'Lookup Country Info', "matched as 'Lookup Country Info SF'"],
    ]);
  });

  it('selects the node of a clicked row and shows its details', async () => {
    await page.open(url, trace.picked);
    await page.clickButton('Validate Order');
    const after = await page.eval<{ selected: string[]; details: string; tab: string }>(`({
      selected: [...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id')),
      details: document.querySelector('[aria-labelledby="tab-details"] h2').textContent,
      tab: document.querySelector('.tab.active').textContent,
    })`);
    const id = trace.picked.trace!.rows.find((r) => r.text === 'Validate Order')!.target as { id: string };
    expect(after).toEqual({ selected: [id.id], details: 'Validate Order SF', tab: 'Details' });
  });

  it('opens the sub-process level of a row inside a sub-process, then selects the node there', async () => {
    await page.open(url, subTrace.picked);
    await page.eval('window.__posted.length = 0');
    await page.clickButton('Pick Items');
    const posted = await page.eval<unknown[]>('window.__posted');
    // From wherever the view is (a service on its own too): the chosen process, then the sub-process.
    expect(posted).toEqual([{ type: 'showLevel', processId: 'order', below: ['sub:prepare'] }]);
    const level = await subTrace.open(posted[0]);
    expect(level.path.map((l) => l.id)).toEqual(['order', 'sub:prepare']);
    await page.post(level);
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id'))`)).toEqual(['pick']);
    expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-details"] h2').textContent`)).toBe('Pick Items');
  });

  it('shows one notice line for a description without a section of the format, and counts missing items on the tab', async () => {
    const empty = await traceRenders(v1Package, '# Orders\n\nThe customer orders and we deliver.\n');
    await page.open(url, empty.picked);
    expect(
      await page.eval<{ tab: string; lines: string[]; rows: number; error: boolean }>(`({
        tab: document.querySelector('.tab.active').textContent,
        lines: [...document.querySelectorAll('[aria-labelledby="tab-trace"] p')].map((p) => p.textContent),
        rows: document.querySelectorAll('.trace-row').length,
        error: document.querySelector('.trace-error') !== null,
      })`),
    ).toEqual({
      tab: 'Trace',
      lines: ['No checkable sections found in order-description.md. Lanescope reads the Lanescope description format, see the README.'],
      rows: 0,
      error: false,
    });
    const missing = await traceRenders(v1Package, '## Main process steps\n- Ship Order\n- Bill Order\n- Route Order\n');
    await page.open(url, missing.picked);
    expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Trace (2)');
  });

  it('Clear in the Trace tab asks the host to stop the check', async () => {
    await page.open(url, trace.picked);
    await page.eval('window.__posted.length = 0');
    await page.clickSelector('[aria-labelledby="tab-trace"] .compared-with .button');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'clearDescription' }]);
    // The next render has no trace: the tab goes, Details comes back.
    await page.post({ ...renderAgain, preserveView: true });
    expect(await page.eval<{ hidden: boolean; active: string }>(`({ hidden: document.getElementById('tab-trace').hidden, active: document.querySelector('.tab.active').textContent })`)).toEqual({
      hidden: true,
      active: 'Details',
    });
  });

  // ---- Trace button ------------------------------------------------------

  const traceUi = `({
    tooltip: document.querySelector('.split-main').title,
    badge: document.querySelector('.split-main .count-badge').hidden ? null : document.querySelector('.split-main .count-badge').textContent,
    menuOpen: !document.querySelector('.split .menu').hidden,
    items: [...document.querySelectorAll('.split .menu-item')].map((i) => [i.textContent, i.disabled]),
    focused: document.activeElement.textContent,
    tab: document.querySelector('.tab.active').textContent,
  })`;
  type TraceUi = { tooltip: string; badge: string | null; menuOpen: boolean; items: Array<[string, boolean]>; focused: string; tab: string };

  it('Trace button without a description: the main part asks for one, the menu offers the commands, Clear is disabled', async () => {
    await page.open(url, renderAgain);
    // After the render, the webview asks for the label of the description item.
    expect(await page.eval<unknown[]>('window.__posted')).toContainEqual({ type: 'descriptionStatus' });
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({ tooltip: 'Check this process against a description', badge: null, menuOpen: false });
    await page.eval('window.__posted.length = 0');
    await page.clickSelector('.split-main');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'checkDescription' }]);

    await page.clickSelector('.split-arrow');
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({
      menuOpen: true,
      items: [
        ['Check Against Description…', false],
        ['New Process Description', false],
        ['Clear Description Check', true],
      ],
      focused: 'Check Against Description…',
    });
    // Arrow keys skip the disabled item.
    await page.pressKey('ArrowDown', 'ArrowDown', 40);
    expect((await page.eval<TraceUi>(traceUi)).focused).toBe('New Process Description');
    await page.pressKey('ArrowDown', 'ArrowDown', 40);
    expect((await page.eval<TraceUi>(traceUi)).focused).toBe('Check Against Description…');
    // Escape closes it, back on the arrow.
    await page.pressKey('Escape', 'Escape', 27);
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({ menuOpen: false, focused: '▾' });
    // Enter on the arrow opens it again; an item posts its command.
    await page.pressEnter();
    expect((await page.eval<TraceUi>(traceUi)).menuOpen).toBe(true);
    await page.eval('window.__posted.length = 0');
    await page.clickButton('New Process Description');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'newDescription' }]);
    expect((await page.eval<TraceUi>(traceUi)).menuOpen).toBe(false);
    // A click outside closes it.
    await page.clickSelector('.split-arrow');
    await page.clickSelector('.title');
    expect((await page.eval<TraceUi>(traceUi)).menuOpen).toBe(false);

    // The label follows the host: a render and every opening ask whether the description is there.
    await page.eval('window.__posted.length = 0');
    await page.clickSelector('.split-arrow');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'descriptionStatus' }]);
    await page.post({ type: 'descriptionStatus', exists: true });
    expect((await page.eval<TraceUi>(traceUi)).items[1]).toEqual(['Open Process Description', false]);
    await page.post({ type: 'descriptionStatus', exists: false });
    expect((await page.eval<TraceUi>(traceUi)).items[1]).toEqual(['New Process Description', false]);
    await page.pressKey('Escape', 'Escape', 27);
    expect(await page.eval<string[]>('window.__errors')).toEqual([]);
  });

  it('Trace button with a description: badge of the missing items, file in the tooltip, the main part opens the tab', async () => {
    const missing = await traceRenders(v1Package, '## Main process steps\n- Ship Order\n- Bill Order\n- Route Order\n');
    await page.open(url, missing.found);
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({
      tooltip: 'Show the check against order-description.md (2 missing)',
      badge: '2',
      tab: 'Details',
    });
    await page.eval('window.__posted.length = 0');
    await page.clickSelector('.split-main');
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({ tab: 'Trace (2)' });
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([]);
    await page.clickSelector('.split-arrow');
    expect((await page.eval<TraceUi>(traceUi)).items[2]).toEqual(['Clear Description Check', false]);
    await page.eval('window.__posted.length = 0');
    await page.clickButton('Clear Description Check');
    expect(await page.eval<unknown[]>('window.__posted')).toEqual([{ type: 'clearDescription' }]);
    // Nothing missing: no badge.
    await page.open(url, trace.found);
    expect(await page.eval<TraceUi>(traceUi)).toMatchObject({ badge: null, tooltip: 'Show the check against order-description.md' });
  });

  // ---- Selection ---------------------------------------------------------

  const selection = `({
    marked: [...document.querySelectorAll('.ls-selected')].map((e) => e.getAttribute('data-element-id')),
    lane: [...document.querySelectorAll('.ls-selected-lane')].map((e) => e.getAttribute('data-element-id')),
    svgOutline: getComputedStyle(document.querySelector('.djs-container svg')).outlineStyle,
    canvasOutline: getComputedStyle(document.querySelector('.canvas')).outlineStyle,
    focusInCanvas: document.querySelector('.canvas').contains(document.activeElement),
  })`;
  type SelectionUi = { marked: string[]; lane: string[]; svgOutline: string; canvasOutline: string; focusInCanvas: boolean };
  const shapeStyle = (id: string) =>
    page.eval<{ stroke: string; width: string; filter: string; dash: string }>(
      `(() => { const v = document.querySelector('[data-element-id="${id}"] .djs-visual'); const s = getComputedStyle(v.firstElementChild); return { stroke: s.stroke, width: s.strokeWidth, filter: getComputedStyle(v).filter, dash: s.strokeDasharray }; })()`,
    );

  it('highlights a clicked task and frames nothing; the highlight moves with the next click and goes on empty canvas', async () => {
    await page.open(url, trace.found);
    await page.clickSelector(`[data-element-id="${MANAGER_TASK_ID}"] .djs-hit`);
    expect(await page.eval<SelectionUi>(selection)).toEqual({ marked: [MANAGER_TASK_ID], lane: [], svgOutline: 'none', canvasOutline: 'none', focusInCanvas: true });
    const style = await shapeStyle(MANAGER_TASK_ID);
    expect(style.stroke).toBe('rgb(0, 120, 212)');
    expect(style.width).toBe('3px');
    expect(style.filter).toMatch(/drop-shadow/);
    expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-details"] h2').textContent`)).toBe('Manager Approval');

    // A gateway: the highlight moves.
    await page.clickSelector(`[data-element-id="${ROUTE_GATEWAY_ID}"] .djs-hit`);
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([ROUTE_GATEWAY_ID]);
    expect((await shapeStyle(ROUTE_GATEWAY_ID)).stroke).toBe('rgb(0, 120, 212)');
    expect((await shapeStyle(MANAGER_TASK_ID)).width).not.toBe('3px');

    // A sequence flow.
    await page.eval(`window.__lanescopeFlow = document.querySelector('[data-element-id="${EXCEPTION_FLOW_ID}"] .djs-hit')`);
    await page.clickSelector(`[data-element-id="${EXCEPTION_FLOW_ID}"] .djs-hit`);
    const flow = await page.eval<{ marked: string[]; stroke: string; width: string }>(
      `(() => { const p = getComputedStyle(document.querySelector('[data-element-id="${EXCEPTION_FLOW_ID}"] .djs-visual > path')); return { marked: [...document.querySelectorAll('.ls-selected')].map((e) => e.getAttribute('data-element-id')), stroke: p.stroke, width: p.strokeWidth }; })()`,
    );
    expect(flow).toEqual({ marked: [EXCEPTION_FLOW_ID], stroke: 'rgb(0, 120, 212)', width: '3px' });

    // A lane: plainer (dashed, no glow).
    const lane = await page.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelector('[data-element-id="${SYSTEM_LANE_ID}"]').getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 }; })()`,
    );
    await page.clickAt(lane.x, lane.y);
    expect(await page.eval<SelectionUi>(selection)).toMatchObject({ marked: [SYSTEM_LANE_ID], lane: [SYSTEM_LANE_ID] });
    const laneStyle = await shapeStyle(SYSTEM_LANE_ID);
    expect(laneStyle.dash).not.toBe('none');
    expect(laneStyle.filter).toBe('none');

    // Empty canvas: nothing.
    const corner = await page.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.canvas').getBoundingClientRect(); return { x: r.x + 4, y: r.bottom - 4 }; })()`);
    await page.clickAt(corner.x, corner.y);
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([]);
    expect(await page.eval<string[]>('window.__errors')).toEqual([]);
  });

  it('frames the diagram thinly for a keyboard user only', async () => {
    await page.open(url, trace.found);
    await page.eval(`document.querySelector('.canvas').focus()`);
    await page.pressKey('Shift', 'ShiftLeft', 16);
    await page.pressKey('Shift', 'ShiftLeft', 16);
    // Browsers write the outline shorthand in either order ("1px solid X" or "X solid 1px").
    expect(await page.eval<string>(`getComputedStyle(document.querySelector('.canvas')).outline`)).toMatch(/^(?:1px solid rgb\(0, 120, 212\)|rgb\(0, 120, 212\) solid 1px)$/);
    await page.clickSelector(`[data-element-id="${MANAGER_TASK_ID}"] .djs-hit`);
    expect(await page.eval<string>(`getComputedStyle(document.querySelector('.canvas')).outlineStyle`)).toBe('none');
  });

  it('a Trace row and a Changes row highlight the same way, and a re-render keeps it', async () => {
    await page.open(url, trace.picked);
    await page.clickButton('Validate Order');
    const validateId = (trace.picked.trace!.rows.find((r) => r.text === 'Validate Order')!.target as { id: string }).id;
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([validateId]);
    await page.post({ ...trace.found, preserveView: true });
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([validateId]);

    await page.open(url, render);
    await page.clickButton('User task "Manager Review"');
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([MANAGER_TASK_ID]);
    // The diff mark keeps its colour under the selection; the selection adds the glow.
    const style = await shapeStyle(MANAGER_TASK_ID);
    expect(style.stroke).toBe('rgb(226, 192, 141)');
    expect(style.width).toBe('3px');
    expect(style.filter).toMatch(/drop-shadow/);
  });

  it('follows the theme: the focus colour of light, dark and high contrast themes', async () => {
    for (const [theme, color, rgb] of [
      ['vscode-light', '#005fb8', 'rgb(0, 95, 184)'],
      ['vscode-high-contrast', '#f38518', 'rgb(243, 133, 24)'],
      ['vscode-dark', '#0078d4', 'rgb(0, 120, 212)'],
    ]) {
      await page.open(url, trace.found, `document.body.style.setProperty('--vscode-focusBorder', '${color}'); document.body.className = '${theme}'`);
      await page.clickSelector(`[data-element-id="${MANAGER_TASK_ID}"] .djs-hit`);
      expect((await shapeStyle(MANAGER_TASK_ID)).stroke).toBe(rgb);
    }
  });

  it('keeps the selection highlight out of an exported image', async () => {
    await page.open(url, trace.found);
    await page.clickSelector(`[data-element-id="${MANAGER_TASK_ID}"] .djs-hit`);
    expect((await page.eval<SelectionUi>(selection)).marked).toEqual([MANAGER_TASK_ID]);
    await page.eval(`window.postMessage(${JSON.stringify({ type: 'exportSource', requestId: 'export-9', format: 'svg', xml: trace.found.xml })}, '*')`);
    await page.eval(`new Promise((r) => { const t = () => (window.__posted.some((m) => m.type === 'exportData' && m.requestId === 'export-9') ? r(true) : setTimeout(t, 20)); t(); })`);
    const svg = await page.eval<string>(`window.__posted.find((m) => m.type === 'exportData' && m.requestId === 'export-9').data`);
    expect(svg).toContain('<svg');
    expect(svg).not.toMatch(/ls-selected|selected|split-main|count-badge/);
  });

  it('keeps the chosen tab on a render without the Compare… flag', async () => {
    expect(renderAgain.showChanges).toBeUndefined();
    await page.open(url, renderAgain, `document.getElementById('tab-data').click()`);
    expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Data');
  });

  // The webview sends its searches and the levels a result opens to the host: these tests run a
  // real ViewerSession in Node and carry the messages both ways (pump).
  let host: { s: ViewerSession; out: HostMessage[]; liveRefresh: () => Promise<void> } | undefined;

  /** Opens the page on the first render of a session on `load`, which then answers the page. */
  async function openHosted(load: () => Promise<ProcessPackage>, options: { fileName?: string; query?: string; raw?: RawHost } = {}): Promise<RenderMessage> {
    const out: HostMessage[] = [];
    // The session's timers (the live refresh debounce) run when a test says so, not after a real wait.
    const due = new Map<number, () => void>();
    let lastTimer = 0;
    const timers: Timers = { setTimeout: (callback) => (due.set(++lastTimer, callback), lastTimer), clearTimeout: (id) => void due.delete(id as number) };
    const s = new ViewerSession({ fileName: options.fileName ?? 'order.zip', load, post: (m) => void out.push(m), timers, ...(options.raw ? { raw: options.raw } : {}) });
    await s.handleMessage({ type: 'ready' });
    const first = out.find((m): m is RenderMessage => m.type === 'render')!;
    out.length = 0;
    /** The file changed: the debounced reload runs now and is waited for. */
    const liveRefresh = async () => {
      s.fileChanged();
      const callbacks = [...due.values()];
      due.clear();
      for (const callback of callbacks) callback();
      await s.idle;
    };
    host = { s, out, liveRefresh };
    await page.open(`${url}${options.query ?? ''}`, first);
    await pump();
    return first;
  }

  /** Hands what the page posted to the host and the host's answers back to the page, until both are quiet. */
  async function pump(): Promise<void> {
    for (let round = 0; round < 8; round++) {
      const posted = await page.eval<unknown[]>(`(() => { const p = window.__posted.slice(); window.__posted.length = 0; return p; })()`);
      for (const m of posted) await host!.s.handleMessage(m);
      const answers = host!.out.splice(0);
      if (posted.length === 0 && answers.length === 0) return;
      if (answers.length > 0) {
        await page.eval(`(() => { for (const m of ${JSON.stringify(answers)}) window.postMessage(m, '*'); })()`);
        await page.settle();
      }
    }
  }

  /** What the page posted and the host has not seen yet, of one type. */
  const postedOf = (type: string) => page.eval<Array<Record<string, unknown>>>(`window.__posted.filter((m) => m.type === ${JSON.stringify(type)})`);

  /** Types into the search box (real key input), waits out the debounce and lets the host answer. */
  async function typeSearch(text: string): Promise<void> {
    await page.eval(`(() => { const i = document.querySelector('.search-input'); i.focus(); i.select(); })()`);
    await page.send('Input.insertText', { text });
    await page.settle();
    await pump();
  }

  /** Clicks a button by the start of its text in the Search tab (rows, group heads), then lets the host answer. */
  async function clickResult(selector: string, text: string): Promise<void> {
    await page.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.startsWith(${JSON.stringify(text)})); if (!b) throw new Error('no result ' + ${JSON.stringify(text)}); b.click(); })()`);
  }

  const selected = `[...document.querySelectorAll('.djs-element.selected')].map((e) => e.getAttribute('data-element-id'))`;
  const details = `document.querySelector('[aria-labelledby="tab-details"] h2').textContent`;
  const crumbsText = `document.querySelector('.crumbs').hidden ? [] : [...document.querySelectorAll('.crumbs li')].map((e) => e.textContent)`;

  /** The synthetic export with a second process: Approved? is "Approved twice?" there. */
  async function twoProcesses(): Promise<{ pkg: ProcessPackage; otherId: string }> {
    const pkg = await syntheticTwxPackage();
    const other = await syntheticTwxPackage({ otherIds: true });
    other.processes[0].name = 'Second Order';
    other.processes[0].nodes.find((n) => n.name === 'Approved?')!.name = 'Approved twice?';
    pkg.processes.push(other.processes[0]);
    return { pkg, otherId: other.processes[0].id };
  }

  describe('two TWX exports: Other objects lead to their diagrams and to the report', () => {
    /** The links the report panel was opened with, then sent to. */
    let reports: Array<{ opened: boolean; link: unknown }>;
    let head: ProcessPackage;

    /** Head compared with base (twx-diff's synthetic pair), Synthetic Order shown, Other objects open; a live session answers the page. */
    async function openCompared(): Promise<void> {
      const pair = await syntheticPair();
      head = await packageOf(pair.head, '/work/Synthetic App - 1.1.twx');
      const base = await packageOf(pair.base, '/work/Synthetic App - 1.0.twx');
      const out: HostMessage[] = [];
      reports = [];
      const s = new ViewerSession({
        fileName: 'Synthetic App - 1.1.twx',
        load: async () => head,
        post: (m) => void out.push(m),
        comparer: { chooseBase: async () => '/work/Synthetic App - 1.0.twx', loadBase: async () => base, failed: () => undefined },
        reports: {
          show: (_data, _title, link) => {
            reports.push({ opened: true, link });
            return { open: true, show: (next) => void reports.push({ opened: false, link: next }) };
          },
          failed: () => undefined,
        },
      });
      await s.handleMessage({ type: 'ready' });
      await s.handleMessage({ type: 'selectProcess', processId: head.processes.find((p) => p.name === 'Synthetic Order')!.id });
      await s.requestCompare();
      const first = out.filter((m): m is RenderMessage => m.type === 'render').at(-1)!;
      out.length = 0;
      host = { s, out, liveRefresh: async () => undefined };
      await page.open(url, first);
      await pump();
      await page.clickSelector('.other-objects > summary');
    }

    /** Clicks a button of Other objects by its text, then lets the host answer. */
    async function clickOther(text: string, within = '.other-objects'): Promise<void> {
      await page.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${within} button.link`)})].find((x) => x.textContent === ${JSON.stringify(text)}); if (!b) throw new Error('no link ' + ${JSON.stringify(text)}); b.click(); })()`);
      await page.settle();
      await pump();
    }

    const marked = `[...document.querySelectorAll('.djs-element.ls-diff-added, .djs-element.ls-diff-changed')].map((e) => e.getAttribute('data-element-id')).sort()`;
    const diagramId = async (serviceId: string, exported: string) => (await head.calleeDiagrams!.read(serviceId))!.process.nodes.find((n) => n.originalId === exported)!.id;

    it('a service: its diagram below the shown process, its change marked and selected; the breadcrumb leads back', async () => {
      await openCompared();
      const rootMarks = await page.eval<string[]>(marked);
      expect(rootMarks).toHaveLength(6);
      await clickOther('Price Order');
      const script = await diagramId(PRICE_SERVICE_ID, 'svc:script');
      expect(await page.eval<string[]>(crumbsText)).toEqual(['Synthetic Order', 'Price Order']);
      expect(await page.eval<string[]>(marked)).toEqual([script]);
      expect(await page.eval<string[]>(selected)).toEqual([script]);
      expect(await page.eval<string>(details)).toBe('Compute Total');
      // The Changes tab is the service's now, with the chosen process among the other objects; the base is kept.
      expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-changes"] .compared-with span').textContent`)).toBe('Changes from Synthetic App - 1.0.twx to the shown file');
      expect(await page.eval<string[]>(`[...document.querySelectorAll('.other-objects .change-line button.link')].map((b) => b.textContent)`)).toContain('Synthetic Order');
      // Back by the breadcrumb: the chosen process with its marks.
      await page.eval(`[...document.querySelectorAll('.crumbs button.link')].find((b) => b.textContent === 'Synthetic Order').click()`);
      await page.settle();
      await pump();
      expect(await page.eval<string[]>(crumbsText)).toEqual([]);
      expect(await page.eval<string[]>(marked)).toEqual(rootMarks);
      expect(await page.eval<string[]>(`window.__errors`)).toEqual([]);
    });

    it('"Called by": each caller its own link, to the calling element in its diagram', async () => {
      await openCompared();
      // A caller in the shown process (Route Shipment's): selected there.
      await clickOther('Synthetic Order › Review Order');
      expect(await page.eval<string[]>(crumbsText)).toEqual([]);
      expect(await page.eval<string[]>(selected)).toEqual(['node_review']);
      expect(await page.eval<string>(details)).toBe('Review Order');
      // A caller in a service (Price Order's): that service below the shown process, the calling step selected.
      await page.eval(`document.getElementById('tab-changes').click()`);
      await clickOther('Route Shipment › Call Price');
      const call = await diagramId(ROUTE_SERVICE_ID, 'route:call');
      expect(await page.eval<string[]>(crumbsText)).toEqual(['Synthetic Order', 'Route Shipment']);
      expect(await page.eval<string[]>(selected)).toEqual([call]);
      expect(await page.eval<string[]>(`window.__errors`)).toEqual([]);
    });

    it('a removed object, or one without a diagram: the report at it, in the panel already open; a business object in the Data tab too', async () => {
      await openCompared();
      await clickOther('Notify Customer');
      expect(reports).toEqual([{ opened: true, link: { object: NOTIFY_SERVICE_ID } }]);
      await clickOther('Parcel');
      expect(reports.at(-1)).toEqual({ opened: false, link: { object: PARCEL_BO_ID } });
      expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Data');
      await page.eval(`document.getElementById('tab-changes').click()`);
      await clickOther('Synthetic Kit (SYNKIT): 1.0 → 1.1');
      expect(reports.at(-1)).toEqual({ opened: false, link: {} });
      // A line of a removed element: the report at that element.
      const other = await page.eval<string[]>(`[...document.querySelectorAll('.other-objects .change-details button.link')].map((b) => b.textContent)`);
      expect(other).not.toContain('Activities: 2 (Send, Lost)');
    });

    it('marks every link to the report with "↗ report" (text, a tooltip, and its button\'s label says so); links to a diagram have none', async () => {
      await openCompared();
      const links = await page.eval<Record<string, { mark: string | null; title: string; label: string | null }>>(`Object.fromEntries([...document.querySelectorAll('.other-objects button.link')].map((b) => {
        const next = b.nextElementSibling;
        return [b.textContent, { mark: next && next.classList.contains('report-mark') ? next.textContent : null, title: b.title, label: b.getAttribute('aria-label') }];
      }))`);
      const report = (text: string) => ({ mark: '↗ report', title: 'Opens in the diff report', label: `${text}, opens in the diff report` });
      const diagram = { mark: null, title: 'Open its diagram and select it', label: null };
      // Removed object, objects without a diagram, a toolkit, a caller without a diagram (a UCA).
      for (const text of ['Notify Customer', 'Parcel', 'Shipping Settings', 'Environment Variables', 'Synthetic Kit (SYNKIT): 1.0 → 1.1', 'Nightly Check']) expect(links[text], text).toEqual(report(text));
      // Diagrams: a changed and an added service, an element line, a caller in a process and in a service.
      for (const text of ['Price Order', 'Score Order', 'Script task "Compute Total": Script: changed (+2 −1 lines)', 'Synthetic Order › Review Order', 'Route Shipment › Call Price']) expect(links[text], text).toEqual(diagram);
      expect(await page.eval<string>(`document.querySelector('.report-mark').getAttribute('aria-hidden')`)).toBe('true');
    });

    it('works from the keyboard: Enter on a focused title', async () => {
      await openCompared();
      await page.eval(`[...document.querySelectorAll('.other-objects button.link')].find((b) => b.textContent === 'Price Order').focus()`);
      await page.pressEnter();
      await page.settle();
      await pump();
      expect(await page.eval<string[]>(crumbsText)).toEqual(['Synthetic Order', 'Price Order']);
      expect(await page.eval<string>(details)).toBe('Compute Total');
    });
  });

  describe('reveal if needed', () => {
    const zoomIn = (times: number) =>
      page.eval(`(() => { const plus = [...document.querySelectorAll('button')].find((b) => b.textContent === '+'); for (let i = 0; i < ${times}; i++) plus.click(); })()`);
    /** An element brought into view moved as little as it could: one edge is the margin away, it is not in the middle. */
    const expectMinimal = (p: Placement) => {
      for (const edge of [p.left, p.top, p.right, p.bottom]) expect(edge).toBeGreaterThanOrEqual(30);
      expect(Math.min(p.left, p.top, p.right, p.bottom)).toBeLessThan(50);
      expect(p.fromMiddle).toBeGreaterThan(100);
    };

    it('does not move the view for an element in view: Search, Changes and Trace rows, and a click', async () => {
      await page.open(url, render);
      const before = await page.eval<string>(viewport);
      await page.clickButton('User task "Manager Review"');
      expect(await page.eval<string[]>(selected)).toEqual([MANAGER_TASK_ID]);
      expect(await page.eval<string>(viewport)).toBe(before);
      await page.clickSelector(`[data-element-id="${ROUTE_GATEWAY_ID}"] .djs-hit`);
      expect(await page.eval<string>(viewport)).toBe(before);

      await openHosted(async () => v1Package);
      const searchBefore = await page.eval<string>(viewport);
      await typeSearch('Handle Exception');
      await page.eval(`document.querySelector('.search-row').click()`);
      expect((await page.eval<string[]>(selected)).length).toBe(1);
      expect(await page.eval<string>(viewport)).toBe(searchBefore);

      await page.open(url, trace.picked);
      const traceBefore = await page.eval<string>(viewport);
      await page.clickButton('Validate Order');
      expect(await page.eval<number>(`document.querySelectorAll('.djs-element.selected').length`)).toBe(1);
      expect(await page.eval<string>(viewport)).toBe(traceBefore);
    });

    it('moves an element out of view in by as little as needed, at the same zoom: Search, Changes and Trace rows', async () => {
      // Search.
      const first = await openHosted(async () => v1Package);
      await zoomIn(8);
      const zoomed = await page.eval<string>(viewport);
      const target = Object.values(first.elements).find((e) => e.name === 'Exception Handled')!.id;
      const out = await page.eval<Placement>(placement(target));
      expect(Math.min(out.left, out.top, out.right, out.bottom)).toBeLessThan(0);
      await typeSearch('Exception Handled');
      await clickResult('.search-head', 'Exception Handled');
      expect(scaleOf(await page.eval<string>(viewport))).toBeCloseTo(scaleOf(zoomed), 2);
      expectMinimal(await page.eval<Placement>(placement(target)));
      // Revealed again: in view now, nothing moves.
      const once = await page.eval<string>(viewport);
      await clickResult('.search-head', 'Exception Handled');
      expect(await page.eval<string>(viewport)).toBe(once);

      // Changes.
      await page.open(url, render);
      await zoomIn(8);
      const changesZoom = scaleOf(await page.eval<string>(viewport));
      await page.clickButton('Task "Notify Customer SF"');
      expect(scaleOf(await page.eval<string>(viewport))).toBeCloseTo(changesZoom, 2);
      expectMinimal(await page.eval<Placement>(placement(NOTIFY_TASK_ID)));

      // Trace.
      await page.open(url, trace.picked);
      await zoomIn(8);
      const traceZoom = scaleOf(await page.eval<string>(viewport));
      const handle = (trace.picked.trace!.rows.find((r) => r.text === 'Handle Exception')!.target as { id: string }).id;
      await page.clickButton('Handle Exception');
      expect(scaleOf(await page.eval<string>(viewport))).toBeCloseTo(traceZoom, 2);
      expectMinimal(await page.eval<Placement>(placement(handle)));
    });
  });

  describe('keyword search', () => {
    type SearchUi = {
      tab: string | null;
      active: string;
      summary: string | null;
      objects: Array<[string, boolean]>;
      groups: string[];
      rows: string[];
      marks: string[];
      empty: string | null;
      notes: string[];
      state: Record<string, unknown>;
    };
    const searchUi = `({
      tab: (() => { const b = document.getElementById('tab-search'); return b.hidden ? null : b.textContent; })(),
      active: document.querySelector('.tab.active').textContent,
      summary: document.querySelector('.search-summary')?.textContent ?? null,
      objects: [...document.querySelectorAll('.search-object')].map((d) => [d.querySelector('.search-object-name').textContent, d.open]),
      groups: [...document.querySelectorAll('.search-head')].map((e) => e.textContent),
      rows: [...document.querySelectorAll('.search-row')].map((e) => e.textContent),
      marks: [...document.querySelectorAll('.search-row mark')].map((e) => e.textContent),
      empty: document.querySelector('.search-empty')?.textContent ?? null,
      notes: [...document.querySelectorAll('.search-note')].map((e) => e.textContent),
      state: window.__state,
    })`;
    const focused = `(() => { const a = document.activeElement; return a.classList.contains('search-input') ? 'input' : a.textContent; })()`;

    it('is always in the toolbar, next to Trace, with its placeholder and tooltip', async () => {
      await openHosted(async () => v1Package);
      const box = await page.eval<{ placeholder: string; title: string; after: string }>(`(() => { const i = document.querySelector('.search-input'); return { placeholder: i.placeholder, title: i.title, after: i.previousElementSibling.textContent }; })()`);
      expect(box).toEqual({ placeholder: 'Search…', title: 'Search names, documentation, scripts, conditions… (Cmd/Ctrl+F)', after: expect.stringContaining('Trace') });
      expect((await page.eval<SearchUi>(searchUi)).tab).toBeNull();
    });

    it('asks the host and opens the Search tab with the count, the objects and highlighted matches', async () => {
      await openHosted(async () => v1Package);
      await page.eval(`(() => { const i = document.querySelector('.search-input'); i.focus(); })()`);
      await page.send('Input.insertText', { text: 'Validate' });
      await page.settle();
      expect(await postedOf('search')).toEqual([{ type: 'search', requestId: expect.any(Number), query: 'Validate', scope: 'file' }]);
      await pump();
      const ui = await page.eval<SearchUi>(searchUi);
      expect(ui.tab).toBe(`Search (${ui.groups.length})`);
      expect(ui.active).toBe(ui.tab);
      expect(ui.summary).toBe(`${ui.rows.length} matches in 1 object`);
      expect(ui.objects).toEqual([['Process: Order Delivery Process', true]]);
      expect(ui.groups.slice(0, 2)).toEqual(['Validate Order SF', 'To Validate Order SF']);
      expect(ui.rows[0]).toBe('NameValidate Order SF');
      expect(ui.marks.every((m) => m.toLowerCase() === 'validate')).toBe(true);
      expect(ui.state).toMatchObject({ search: 'Validate', tab: 'search' });
      expect(await page.eval<number>(`document.querySelectorAll('.djs-element.ls-selected, .djs-element.selected').length`)).toBe(0);
    });

    it('drops an answer to an older request', async () => {
      await openHosted(async () => v1Package);
      await typeSearch('Validate');
      const before = (await page.eval<SearchUi>(searchUi)).rows;
      const stale = { type: 'searchResult', requestId: 0, result: { query: 'zz', scope: 'file', tooShort: false, objects: [], groupCount: 0, shown: 0, total: 0, truncated: false, scriptsOmitted: 0, toolkitsNotSearched: false } };
      await page.post(stale);
      expect((await page.eval<SearchUi>(searchUi)).rows).toEqual(before);
      expect((await page.eval<SearchUi>(searchUi)).empty).toBeNull();
    });

    it('selects the element of a clicked row in place, updates Details and stays on Search', async () => {
      const first = await openHosted(async () => v1Package);
      await typeSearch('EXCEPTION');
      const before = await page.eval<string>(viewport);
      await page.eval(`[...document.querySelectorAll('.search-row')].find((b) => b.textContent.includes('tw.local.order.route != "EXCEPTION"')).click()`);
      const validId = Object.values(first.elements).find((e) => e.kind === 'flow' && e.name === 'Valid')!.id;
      expect(await page.eval<string[]>(selected)).toEqual([validId]);
      expect(await page.eval<string>(details)).toBe('Valid');
      expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toMatch(/^Search \(/);
      expect(await page.eval<string>(viewport)).toBe(before);
      await clickResult('.search-head', 'Route Order');
      expect(await page.eval<string[]>(selected)).toEqual([ROUTE_GATEWAY_ID]);
      expect(await page.eval<string>(viewport)).toBe(before);
      // A field of the business object: the Data tab, on that field.
      await typeSearch('countryRegion');
      await clickResult('.search-row', 'Fieldcountry');
      expect(await page.eval<{ tab: string; flash: string | null }>(`({ tab: document.querySelector('.tab.active').textContent, flash: document.querySelector('.flash')?.getAttribute('data-field-name') ?? null })`)).toEqual({ tab: 'Data', flash: 'countryRegion' });
      expect(await page.eval<string[]>('window.__errors')).toEqual([]);
    });

    it('Cmd/Ctrl+F focuses the box, Escape clears it and closes the tab without leaving the level', async () => {
      await openHosted(async () => v1Package);
      for (const modifiers of [2, 4]) {
        await page.eval(`document.querySelector('.canvas').focus()`);
        for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers });
        expect(await page.eval<string>(focused)).toBe('input');
      }
      await typeSearch('order');
      expect((await page.eval<SearchUi>(searchUi)).tab).toMatch(/^Search \(\d+\)$/);
      await page.pressKey('Escape', 'Escape', 27);
      const ui = await page.eval<SearchUi & { value: string }>(`({ ...${searchUi}, value: document.querySelector('.search-input').value })`);
      expect(ui).toMatchObject({ value: '', tab: null, active: 'Details', state: { search: '' } });
      expect(await page.eval<string>(focused)).toBe('input');
    });

    it('works from the keyboard: arrow down into the results, up and down, Enter goes there', async () => {
      await openHosted(async () => v1Package);
      await typeSearch('Validate');
      await page.pressKey('ArrowDown', 'ArrowDown', 40);
      expect(await page.eval<string>(focused)).toBe('Validate Order SF');
      await page.pressKey('ArrowDown', 'ArrowDown', 40);
      expect(await page.eval<string>(focused)).toBe('NameValidate Order SF');
      await page.pressKey('ArrowDown', 'ArrowDown', 40);
      expect(await page.eval<string>(focused)).toMatch(/^DocumentationValidates the OrderRequest/);
      await page.pressKey('ArrowUp', 'ArrowUp', 38);
      expect(await page.eval<string>(focused)).toBe('NameValidate Order SF');
      await page.pressEnter();
      expect(await page.eval<string[]>(selected)).toEqual(['bpmnid-ca534cf5-ff40-5898-873c-68c5b8ff5674']);
      await page.pressKey('ArrowUp', 'ArrowUp', 38);
      await page.pressKey('ArrowUp', 'ArrowUp', 38);
      expect(await page.eval<string>(focused)).toBe('input');
    });

    it('says when nothing matches, and that one character is not searched', async () => {
      await openHosted(async () => v1Package);
      await typeSearch('zzqx');
      expect(await page.eval<SearchUi>(searchUi)).toMatchObject({ tab: 'Search (0)', empty: 'No matches for "zzqx"', rows: [] });
      await typeSearch('z');
      expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-search"]').textContent`)).toContain('Type at least 2 characters');
      await openHosted(async () => v1Package);
      await typeSearch('o');
      expect((await page.eval<SearchUi>(searchUi)).tab).toBeNull();
      expect(await postedOf('search')).toEqual([]);
    });

    it('prints a name holding HTML as text', async () => {
      const bpmn = SUB_BPMN.replace('name="Pick Items"', 'name="&lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;Pick &lt;b&gt;Items&lt;/b&gt;"');
      await openHosted(() => readProcessPackage({ path: '/work/order.bpmn', format: 'bpmn', bpmnFileName: 'order.bpmn', bpmnText: bpmn, xsdFiles: {} }));
      await typeSearch('Pick');
      const ui = await page.eval<{ rows: string[]; heads: string[]; imgs: number; bold: number; xss: unknown }>(`({
        rows: [...document.querySelectorAll('.search-row')].map((e) => e.textContent),
        heads: [...document.querySelectorAll('.search-head')].map((e) => e.textContent),
        imgs: document.querySelectorAll('.panel img').length,
        bold: document.querySelectorAll('.panel b').length,
        xss: window.__xss,
      })`);
      expect(ui.heads[0]).toBe('Prepare › <img src=x onerror="window.__xss=1">Pick <b>Items</b>');
      expect(ui.rows[0]).toBe('Name<img src=x onerror="window.__xss=1">Pick <b>Items</b>');
      expect(ui).toMatchObject({ imgs: 0, bold: 0 });
      expect(ui.xss).toBeUndefined();
    });

    it('opens the sub-process a result is in, then selects it there', async () => {
      await openHosted(() => readProcessPackage({ path: '/work/order.bpmn', format: 'bpmn', bpmnFileName: 'order.bpmn', bpmnText: SUB_BPMN, xsdFiles: {} }));
      await typeSearch('Pick Items');
      await page.eval(`document.querySelector('.search-row').click()`);
      expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', processId: 'order', below: ['sub:prepare'] }]);
      await pump();
      expect(await page.eval<{ selected: string[]; details: string; tab: string; rows: string[] }>(`({
        selected: ${selected}, details: ${details},
        tab: document.querySelector('.tab.active').textContent,
        rows: [...document.querySelectorAll('.search-row')].map((e) => e.textContent),
      })`)).toEqual({ selected: ['pick'], details: 'Pick Items', tab: 'Search (1)', rows: ['NamePick Items'] });
    });

    it('goes where the match is: a match in a service opens it below its caller on its element; "Show caller" goes back to the caller', async () => {
      const top = await openHosted(() => syntheticTwxPackage(), { fileName: 'synthetic.twx' });
      const reviewId = Object.values(top.elements).find((e) => e.name === 'Review Order')!.id;
      type Ui = { selected: string[]; details: string; crumbs: string[]; tab: string };
      const ui = `({ selected: ${selected}, details: ${details}, crumbs: ${crumbsText}, tab: document.querySelector('.tab.active').textContent })`;

      await typeSearch('Compute Total');
      expect((await page.eval<SearchUi>(searchUi)).objects).toEqual([['Service flow: Price Order', true]]);
      expect(await page.eval<string>(`document.querySelector('.search-called-by').textContent`)).toBe('called by Synthetic Order');
      await clickResult('.search-row', 'NameCompute Total');
      expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', processId: top.rootProcessId, below: [PRICE_SERVICE_ID] }]);
      await pump();
      const level = await page.eval<Ui>(ui);
      expect(level).toMatchObject({ details: 'Compute Total', crumbs: ['Synthetic Order', 'Price Order'], tab: expect.stringMatching(/^Search \(/) });
      expect(level.selected).toHaveLength(1);

      // The Callers list: back on the process, the calling activity selected.
      await page.clickButton('Callers (1)');
      await page.clickButton('Review Order in Process: Synthetic Order');
      await pump();
      expect(await page.eval<Ui>(ui)).toMatchObject({ selected: [reviewId], details: 'Review Order', crumbs: [] });

      // The service's own group: its diagram with nothing selected, its summary in Details.
      await typeSearch('Price Order');
      await clickResult('.search-head', 'Price Order');
      await pump();
      expect(await page.eval<Ui>(ui)).toMatchObject({ selected: [], details: 'Price Order', crumbs: ['Synthetic Order', 'Price Order'] });
      // The breadcrumb leads back.
      await page.clickButton('Synthetic Order');
      await pump();
      expect((await page.eval<Ui>(ui)).crumbs).toEqual([]);

      // A match in the activity's own fields stays on the level.
      await typeSearch('Review Order');
      await clickResult('.search-row', 'NameReview Order');
      expect(await postedOf('showLevel')).toEqual([]);
      expect(await page.eval<Ui>(ui)).toMatchObject({ selected: [reviewId], details: 'Review Order' });
      expect(await page.eval<string[]>('window.__errors')).toEqual([]);
    }, 30_000);

    it('switches to another process of the file for a match there, and selects it', async () => {
      const { pkg, otherId } = await twoProcesses();
      await openHosted(async () => pkg, { fileName: 'synthetic.twx' });
      await typeSearch('Approved');
      expect((await page.eval<SearchUi>(searchUi)).objects).toEqual([
        ['Process: Synthetic Order', true],
        ['Process: Second Order', true],
      ]);
      await clickResult('.search-row', 'NameApproved twice?');
      expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', processId: otherId, below: [] }]);
      await pump();
      const after = await page.eval<{ picker: string; details: string; selected: number; first: string }>(`({
        picker: document.querySelector('.process-select').selectedOptions[0].textContent,
        details: ${details},
        selected: document.querySelectorAll('.djs-element.selected').length,
        first: document.querySelector('.search-object-name').textContent,
      })`);
      // Navigation leaves the list as it is: the process shown when it was searched stays first.
      expect(after).toEqual({ picker: 'Second Order', details: 'Approved twice?', selected: 1, first: 'Process: Synthetic Order' });
    });

    it('drills down into a packed toolkit: its acronym in the breadcrumb, its toolkit in Details; Include toolkits searches it', async () => {
      await openHosted(() => syntheticTwxPackage({ toolkits: true }), { fileName: 'synthetic-toolkits.twx' });
      // The Send step of Notify Customer calls Send Notice of Synthetic Kit.
      await typeSearch('Send');
      expect(await page.eval<boolean>(`!!document.querySelector('.search-include-toolkits')`)).toBe(true);
      await clickResult('.search-head', 'Send');
      await pump();
      expect(await page.eval<string>(details)).toBe('Send');
      expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-details"]').textContent`)).toContain('Synthetic Kit (SYNKIT), snapshot 1.0');
      await page.eval(`document.getElementById('tab-details').click()`);
      await page.clickButton('Open diagram');
      expect(await postedOf('openCallee')).toEqual([{ type: 'openCallee', calleeId: `${KIT_ENTRY}#${SEND_NOTICE_ID}`, path: [NOTIFY_SERVICE_ID] }]);
      await pump();
      expect(await page.eval<{ crumbs: string[]; badge: string | null; details: string }>(`({ crumbs: ${crumbsText}, badge: document.querySelector('.crumbs li[aria-current] .toolkit-badge')?.textContent ?? null, details: ${details} })`)).toEqual({
        crumbs: ['synthetic.twx', 'Service: Notify Customer', 'SYNKITSend Notice'],
        badge: 'SYNKIT',
        details: 'Send Notice',
      });
      expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-details"]').textContent`)).toContain('Toolkit');

      // Include toolkits: off at first, then the toolkits' services are found too, with their acronym.
      await typeSearch('Write Log');
      expect(await page.eval<string>(`document.querySelector('[aria-labelledby="tab-search"]').textContent`)).toContain('Turn on Include toolkits');
      await page.eval(`document.querySelector('.search-include-toolkits').click()`);
      expect(await postedOf('search')).toEqual([expect.objectContaining({ query: 'Write Log', includeToolkits: true })]);
      await pump();
      expect(await page.eval<Array<[string, string | undefined]>>(`[...document.querySelectorAll('.search-object')].map((d) => [d.querySelector('.search-object-name').textContent, d.querySelector('.toolkit-badge')?.textContent])`)).toEqual([
        ['Service flow: Write Log', 'SYNBASE'],
      ]);
    }, 30_000);

    it('opens a service no process calls as a root level of its own, with the file in the breadcrumb', async () => {
      const top = await openHosted(() => syntheticTwxPackage(), { fileName: 'synthetic.twx' });
      await typeSearch('Apply Discount');
      // Called by a step of a service only.
      expect(await page.eval<string>(`[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Service flow: Apply Discount')).querySelector('.search-called-by').textContent`)).toBe('called by Service: Price Order');
      await clickResult('.search-head', 'Apply Discount');
      expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', serviceId: DISCOUNT_SERVICE_ID, below: [] }]);
      await pump();
      expect(await page.eval<{ crumbs: string[]; details: string; back: boolean }>(`({ crumbs: ${crumbsText}, details: ${details}, back: !document.querySelector('.crumbs button').hidden })`)).toEqual({
        crumbs: ['synthetic.twx', 'Service: Apply Discount'],
        details: 'Apply Discount',
        back: true,
      });
      // The file leads back to the chosen process.
      await page.clickButton('synthetic.twx');
      await pump();
      expect(await page.eval<string[]>(crumbsText)).toEqual([]);
      expect(await page.eval<string>(`document.querySelector('.toolbar .title').textContent`)).toBe('Synthetic Order');

      // Its caller: the calling service, where it is drawn (below Review Order), on the calling step.
      await page.eval(`(() => { const d = [...document.querySelectorAll('.search-object')].find((x) => x.textContent.includes('Service flow: Apply Discount')); d.querySelector('.search-callers-toggle').click(); d.querySelector('.search-caller-row').click(); })()`);
      expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', processId: top.rootProcessId, below: [PRICE_SERVICE_ID] }]);
      await pump();
      expect(await page.eval<{ crumbs: string[]; details: string; selected: number }>(`({ crumbs: ${crumbsText}, details: ${details}, selected: document.querySelectorAll('.djs-element.selected').length })`)).toEqual({
        crumbs: ['Synthetic Order', 'Price Order'],
        details: 'Call Discount',
        selected: 1,
      });
    }, 30_000);

    it('says "not called" for a service nothing calls', async () => {
      const pkg = await syntheticTwxPackage();
      delete pkg.processes[0].nodes.find((n) => n.name === 'Review Order')!.calledElement;
      await openHosted(async () => pkg, { fileName: 'synthetic.twx' });
      await typeSearch('Price Order');
      expect(await page.eval<string>(`[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Service flow: Price Order')).querySelector('.search-called-by').textContent`)).toBe('not called');
      expect(await page.eval<number>(`[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Service flow: Price Order')).querySelectorAll('.search-callers-box').length`)).toBe(0);
    });

    it('filters to the shown process, and remembers the choice', async () => {
      const { pkg } = await twoProcesses();
      await openHosted(async () => pkg, { fileName: 'synthetic.twx' });
      await typeSearch('Approved');
      expect((await page.eval<SearchUi>(searchUi)).objects).toHaveLength(2);
      await page.eval(`(() => { const s = document.querySelector('.search-scope'); s.value = 'shown'; s.dispatchEvent(new Event('change')); })()`);
      expect(await postedOf('search')).toMatchObject([{ scope: 'shown', query: 'Approved' }]);
      await pump();
      const ui = await page.eval<SearchUi>(searchUi);
      expect(ui.objects).toEqual([['Process: Synthetic Order', true]]);
      expect(ui.state).toMatchObject({ searchScope: 'shown' });
      // The services the shown process calls are part of it; Apply Discount, two levels down, is not.
      await typeSearch('Discount');
      expect((await page.eval<SearchUi>(searchUi)).objects).toEqual([['Service flow: Price Order', true]]);
      // A rebuilt webview starts with it.
      await openHosted(async () => pkg, { fileName: 'synthetic.twx', query: `?state=${encodeURIComponent(JSON.stringify({ search: 'Approved', searchScope: 'shown', tab: 'search' }))}` });
      expect(await page.eval<string>(`document.querySelector('.search-scope').value`)).toBe('shown');
      expect((await page.eval<SearchUi>(searchUi)).objects).toEqual([['Process: Synthetic Order', true]]);
    });

    it('folds objects: all open up to 10, the rest folded; a fold is kept on a re-render; folded rows are skipped by the keys', async () => {
      const pkg = await syntheticTwxPackage();
      for (let i = 1; i <= 11; i++) pkg.processes.push({ ...pkg.processes[0], id: `copy-${i}`, originalId: `25.copy-${i}`, name: `Copy ${String(i).padStart(2, '0')}` });
      await openHosted(async () => pkg, { fileName: 'synthetic.twx' });
      await typeSearch('Review Order');
      const objects = (await page.eval<SearchUi>(searchUi)).objects.filter(([name]) => name.startsWith('Process: '));
      expect(objects).toHaveLength(12);
      expect(objects[0]).toEqual(['Process: Synthetic Order', true]);
      expect(objects.slice(0, 10).every(([, open]) => open)).toBe(true);
      expect(objects.slice(10).every(([, open]) => !open)).toBe(true);
      // Fold the first one: the keys start on the second object now.
      await page.eval(`document.querySelector('.search-object > summary').click()`);
      expect((await page.eval<SearchUi>(searchUi)).objects[0]).toEqual(['Process: Synthetic Order', false]);
      await page.eval(`document.querySelector('.search-input').focus()`);
      await page.pressKey('ArrowDown', 'ArrowDown', 40);
      expect(await page.eval<string>(`document.activeElement.closest('.search-object').querySelector('.search-object-name').textContent`)).toBe('Process: Copy 01');
      // A live refresh runs the search again; the fold stays.
      await host!.liveRefresh();
      await pump();
      expect((await page.eval<SearchUi>(searchUi)).objects[0]).toEqual(['Process: Synthetic Order', false]);
    });

    it('keeps the query in the webview state and searches again after a rebuild and a re-render', async () => {
      const first = await openHosted(async () => v1Package, { query: `?state=${encodeURIComponent(JSON.stringify({ tab: 'search', search: 'EXCEPTION' }))}` });
      const ui = await page.eval<SearchUi & { value: string }>(`({ ...${searchUi}, value: document.querySelector('.search-input').value })`);
      expect(ui.value).toBe('EXCEPTION');
      expect(ui.active).toBe(ui.tab);
      expect(ui.rows.length).toBeGreaterThan(1);
      await page.post({ ...first, preserveView: true });
      await pump();
      expect((await page.eval<SearchUi>(searchUi)).rows).toEqual(ui.rows);
    });
  });
  describe('search list', () => {
    const scroller = `document.querySelector('.tab-bodies')`;
    const scrollTop = `${scroller}.scrollTop`;
    const activeText = `document.querySelector('.search-nav.active')?.textContent ?? null`;

    /** The synthetic export with `copies` more processes (each its own BPD) and `extraCallers` more activities calling Price Order. */
    async function bigPackage(copies: number, extraCallers = 0): Promise<ProcessPackage> {
      const pkg = await syntheticTwxPackage();
      const bpd = pkg.processes[0];
      const review = bpd.nodes.find((n) => n.name === 'Review Order')!;
      for (let i = 2; i < 2 + extraCallers; i++) bpd.nodes.push({ ...review, id: `node_review_${i}`, name: `Review Again ${i}` });
      // The copies call nothing: Price Order keeps its callers in the first process only.
      const plain = bpd.nodes.map((n) => {
        const copy = { ...n };
        delete copy.calledElement;
        return copy;
      });
      for (let i = 1; i <= copies; i++) pkg.processes.push({ ...bpd, nodes: plain, id: `copy-${i}`, originalId: `25.copy-${i}`, name: `Copy ${String(i).padStart(2, '0')}` });
      return pkg;
    }

    it('keeps the scroll position and marks the row gone to, also when the process changes or a service opens', async () => {
      await openHosted(async () => bigPackage(20), { fileName: 'synthetic.twx' });
      await typeSearch('Order');
      expect(await page.eval<number>(`${scroller}.scrollHeight - ${scroller}.clientHeight`)).toBeGreaterThan(1000);

      // A row in the middle of the list, of another process.
      await page.eval(`${scroller}.scrollTop = ${scroller}.scrollHeight / 2`);
      const before = await page.eval<number>(scrollTop);
      const row = await page.eval<string>(`(() => {
        const box = ${scroller}.getBoundingClientRect();
        const r = [...document.querySelectorAll('.search-object:not(.shown) .search-row')].find((b) => { const x = b.getBoundingClientRect(); return x.top > box.top + 60 && x.bottom < box.bottom - 20; });
        r.click();
        return r.closest('.search-object').querySelector('.search-object-name').textContent + ' | ' + r.textContent;
      })()`);
      expect(await postedOf('showLevel')).toHaveLength(1);
      await pump();
      expect(await page.eval<string>(`document.querySelector('.process-select').selectedOptions[0].textContent`)).toBe(row.split(' | ')[0].replace('Process: ', ''));
      expect(Math.abs((await page.eval<number>(scrollTop)) - before)).toBeLessThanOrEqual(2);
      expect(await page.eval<string | null>(activeText)).toBe(row.split(' | ')[1]);
      expect(await page.eval<string | null>(`document.querySelector('.search-nav.active').getAttribute('aria-current')`)).toBe('true');

      // The end of the list: a service opens.
      await page.eval(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
      const atEnd = await page.eval<number>(scrollTop);
      // Past the first 10 objects it starts folded: open it as the user does, then go.
      await page.eval(`(() => { const d = [...document.querySelectorAll('.search-object')].find((x) => x.textContent.includes('Service flow: Price Order')); d.open = true; ${scroller}.scrollTop = ${scroller}.scrollHeight; })()`);
      const opened = await page.eval<number>(scrollTop);
      await page.eval(`[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Service flow: Price Order')).querySelector('.search-head').click()`);
      await pump();
      expect(Math.abs((await page.eval<number>(scrollTop)) - opened)).toBeLessThanOrEqual(2);
      expect(await page.eval<string[]>(crumbsText)).toEqual([expect.any(String), 'Price Order']);
      expect(atEnd).toBeGreaterThan(0);
      expect(await page.eval<string | null>(activeText)).toBe('Price Order');
      // The breadcrumb back: the list stays.
      await page.eval(`document.querySelector('.crumbs li button').click()`);
      await pump();
      expect(Math.abs((await page.eval<number>(scrollTop)) - opened)).toBeLessThanOrEqual(2);
      // Arrow down from the box goes on from the row gone to.
      await page.eval(`document.querySelector('.search-input').focus()`);
      await page.pressKey('ArrowDown', 'ArrowDown', 40);
      expect(await page.eval<string>(`document.activeElement.textContent`)).toBe('Price Order');
    }, 60_000);

    it('Callers: the list stays open while going from caller to caller; folds and open lists survive navigation and a live refresh', async () => {
      await openHosted(async () => bigPackage(2, 4), { fileName: 'synthetic.twx' });
      await typeSearch('Order');
      const price = `[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Service flow: Price Order'))`;
      type State = { open: string | null; listHidden: boolean; active: string | null; copyFolded: boolean };
      const state = `({
        open: ${price}.querySelector('.search-callers-toggle').getAttribute('aria-expanded'),
        listHidden: ${price}.querySelector('.search-callers').hidden,
        active: ${activeText},
        copyFolded: ![...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Process: Copy 01')).open,
      })`;
      expect(await page.eval<string>(`${price}.querySelector('.search-callers-toggle').textContent`)).toBe('▸ Callers (5)');
      // Fold a process, open the callers.
      await page.eval(`[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Process: Copy 01')).querySelector('summary').click()`);
      await page.eval(`${price}.querySelector('.search-callers-toggle').click()`);
      const rows = await page.eval<string[]>(`[...${price}.querySelectorAll('.search-caller-row')].map((b) => b.textContent)`);
      expect(rows).toEqual([
        'Review Order in Process: Synthetic Order',
        'Review Again 2 in Process: Synthetic Order',
        'Review Again 3 in Process: Synthetic Order',
        'Review Again 4 in Process: Synthetic Order',
        'Review Again 5 in Process: Synthetic Order',
      ]);
      // From the service's diagram, so that each caller is a navigation.
      await page.eval(`${price}.querySelector('.search-head').click()`);
      await pump();
      for (const i of [1, 2]) {
        await page.eval(`${price}.querySelectorAll('.search-caller-row')[${i}].click()`);
        await pump();
        expect(await page.eval<State>(state)).toEqual({ open: 'true', listHidden: false, active: rows[i], copyFolded: true });
        expect(await page.eval<string>(details)).toBe(rows[i].split(' in ')[0]);
      }

      // A live refresh searches again: the row gone to, the fold and the open list stay, and so does the position.
      const before = await page.eval<number>(scrollTop);
      await host!.liveRefresh();
      await pump();
      expect(await page.eval<State>(state)).toEqual({ open: 'true', listHidden: false, active: rows[2], copyFolded: true });
      expect(Math.abs((await page.eval<number>(scrollTop)) - before)).toBeLessThanOrEqual(2);

      // Something else selected on the canvas: the mark goes, the list does not move.
      const at = await page.eval<number>(scrollTop);
      await page.clickSelector(`[data-element-id="node_gateway"] .djs-hit`);
      expect(await page.eval<string | null>(activeText)).toBeNull();
      expect(await page.eval<number>(scrollTop)).toBe(at);

      // A new query: a new list.
      await typeSearch('Approved');
      expect(await page.eval<string[]>(`[...document.querySelectorAll('.search-row')].map((r) => r.textContent)`)).toEqual(
        expect.arrayContaining(['NameApproved?']),
      );
      expect(await page.eval<number>(`document.querySelectorAll('.search-caller-row').length`)).toBe(0);
    }, 60_000);

    it('reads well in every theme: sticky object heads, kind borders from the theme, pills and the active row', async () => {
      type Look = { sticky: string; process: string; data: string; pill: string; pillText: string; mark: string; active: string };
      const look = `(() => {
        const css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
        return {
          sticky: css('.search-object > summary', 'position'),
          process: css('.search-object.search-process', 'borderLeftColor'),
          data: css('.search-object.search-dataType', 'borderLeftColor'),
          pill: css('.search-row:not(.active) .search-pill', 'backgroundColor'),
          pillText: css('.search-row:not(.active) .search-pill', 'color'),
          mark: css('.search-snippet mark', 'backgroundColor'),
          active: css('.search-nav.active', 'backgroundColor'),
        };
      })()`;
      const themes: Array<{ name: string; vars: Record<string, string>; expected: Partial<Look> }> = [
        {
          name: 'vscode-dark',
          vars: { '--vscode-charts-blue': '#3794ff', '--vscode-charts-green': '#89d185', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#ffffff', '--vscode-editor-findMatchHighlightBackground': '#623315', '--vscode-list-activeSelectionBackground': '#04395e' },
          expected: { process: 'rgb(55, 148, 255)', data: 'rgb(137, 209, 133)', pill: 'rgb(97, 97, 97)', pillText: 'rgb(255, 255, 255)', mark: 'rgb(98, 51, 21)', active: 'rgb(4, 57, 94)' },
        },
        {
          name: 'vscode-light',
          vars: { '--vscode-charts-blue': '#1a85ff', '--vscode-charts-green': '#388a34', '--vscode-badge-background': '#c4c4c4', '--vscode-badge-foreground': '#333333', '--vscode-editor-findMatchHighlightBackground': '#ea5c0055', '--vscode-list-activeSelectionBackground': '#0060c0' },
          expected: { process: 'rgb(26, 133, 255)', data: 'rgb(56, 138, 52)', pill: 'rgb(196, 196, 196)', pillText: 'rgb(51, 51, 51)', active: 'rgb(0, 96, 192)' },
        },
        {
          name: 'vscode-high-contrast',
          vars: { '--vscode-contrastBorder': '#6fc3df', '--vscode-badge-background': '#000000', '--vscode-badge-foreground': '#ffffff', '--vscode-editor-findMatchHighlightBackground': '#000000', '--vscode-list-activeSelectionBackground': '#000000' },
          expected: { process: 'rgb(111, 195, 223)', data: 'rgb(111, 195, 223)', pill: 'rgb(0, 0, 0)', pillText: 'rgb(255, 255, 255)' },
        },
      ];
      for (const theme of themes) {
        await openHosted(async () => v1Package);
        await page.eval(`(async () => { ${Object.entries(theme.vars).map(([k, v]) => `document.body.style.setProperty('${k}', '${v}');`).join(' ')} document.body.className = '${theme.name}'; })()`);
        await page.settle();
        await pump();
        await typeSearch('order');
        await page.eval(`document.querySelector('.search-row').click()`);
        const got = await page.eval<Look>(look);
        expect(got.sticky, theme.name).toBe('sticky');
        expect(got, theme.name).toMatchObject(theme.expected);
        const shots = process.env.LANESCOPE_SCREENSHOT_DIR;
        if (shots) {
          const shot = (await page.send('Page.captureScreenshot', { format: 'png' })) as { result?: { data?: string } };
          writeFileSync(path.join(shots, `search-${theme.name}.png`), Buffer.from(shot.result!.data!, 'base64'));
        }
      }
    }, 60_000);

    describe.skipIf(!hasLocalTwx('services'))('in the calling context (services.twx)', () => {
      let pkg: ProcessPackage;
      const idOf = (name: string) => pkg.processes.find((p) => p.name === name)!.id;
      /** Picks a process in the toolbar, as the user does. */
      const pick = async (name: string) => {
        await page.eval(`(() => { const s = document.querySelector('.process-select'); s.value = ${JSON.stringify(idOf(name))}; s.dispatchEvent(new Event('change')); })()`);
        await pump();
      };
      const picker = `document.querySelector('.process-select').selectedOptions[0].textContent`;

      beforeAll(async () => {
        pkg = await readTwxPackage(localTwx('services'));
      });

      it('opens a hit in a linked process the shown process calls from the shown process; else in its own BPD', async () => {
        await openHosted(async () => pkg, { fileName: 'services.twx' });
        await pick('Demo_MainProcess');
        await typeSearch('Decide');
        const child = `[...document.querySelectorAll('.search-object')].find((d) => d.textContent.includes('Process: DemoChildProcess'))`;
        expect(await page.eval<string>(`${child}.querySelector('.search-called-by').textContent`)).toBe('called by Demo_MainProcess');
        expect(await page.eval<string>(`${child}.querySelector('.search-callers-toggle').textContent`)).toBe('▸ Callers (2)');
        await clickResult('.search-row', 'NameDecide');
        expect(await postedOf('showLevel')).toEqual([{ type: 'showLevel', processId: idOf('Demo_MainProcess'), below: [pkg.processes.find((p) => p.name === 'DemoChildProcess')!.originalId] }]);
        await pump();
        expect(await page.eval<{ crumbs: string[]; picker: string; details: string; selected: number }>(`({ crumbs: ${crumbsText}, picker: ${picker}, details: ${details}, selected: document.querySelectorAll('.djs-element.selected').length })`)).toEqual({
          crumbs: ['Demo_MainProcess', 'DemoChildProcess'],
          picker: 'Demo_MainProcess',
          details: 'Decide',
          selected: 1,
        });

        // DemoChildProcess shown: the hit is on its own level.
        await pick('DemoChildProcess');
        await clickResult('.search-row', 'NameDecide');
        await pump();
        expect(await page.eval<{ crumbs: string[]; picker: string; details: string }>(`({ crumbs: ${crumbsText}, picker: ${picker}, details: ${details} })`)).toEqual({ crumbs: [], picker: 'DemoChildProcess', details: 'Decide' });
      }, 60_000);

      it('opens a service the shown process calls from the shown process, not from its first caller', async () => {
        await openHosted(async () => pkg, { fileName: 'services.twx' });
        await pick('MyFirstProcess');
        await typeSearch('Service flow1');
        // Its first caller is in JsSampleProcess.
        await page.eval(`[...document.querySelectorAll('.search-object')].find((d) => d.querySelector('.search-object-name').textContent === 'Service flow: Service flow1').querySelector('.search-head').click()`);
        const posted = await postedOf('showLevel');
        expect(posted).toHaveLength(1);
        expect(posted[0]).toMatchObject({ processId: idOf('MyFirstProcess') });
        await pump();
        expect(await page.eval<string[]>(crumbsText)).toEqual(['MyFirstProcess', 'Service flow1']);
        expect(await page.eval<string>(picker)).toBe('MyFirstProcess');
      }, 60_000);
    });
  });

  describe('Raw XML search', () => {
    /** The synthetic export with a script holding markup and a managed file: what the Raw XML search reads. */
    async function rawHost(opened: unknown[]): Promise<RawHost> {
      const zip = await JSZip.loadAsync(await syntheticTwxBytes());
      zip.file('files/61.00000000-0000-4000-8000-0000000000f1/orders-openapi.json', '{ "openapi": "3.0.1" }');
      zip.file('objects/1.00000000-0000-4000-8000-0000000000f9.xml', '<teamworks>\n  <script>tw.local.order = "&lt;img src=x onerror=window.__xss=1&gt;"; tw.local.orderId = 1; tw.local.order.items = [];</script>\n</teamworks>');
      const bytes = await zip.generateAsync({ type: 'uint8array' });
      return { read: () => readRawArchive(bytes), open: (t) => void opened.push(t) };
    }
    const rawUi = `({
      tab: document.getElementById('tab-search').textContent,
      scope: document.querySelector('.search-scope').value,
      toggles: [...document.querySelectorAll('.raw-toggles label')].map((l) => l.textContent),
      summary: document.querySelector('.search-summary')?.textContent ?? null,
      files: [...document.querySelectorAll('.search-raw-file')].map((d) => [d.querySelector('.search-object-name').textContent, d.querySelector('.count-badge').textContent]),
      names: [...document.querySelectorAll('.search-raw-names .search-row')].map((e) => e.textContent),
      rows: [...document.querySelectorAll('.search-raw-file .raw-row')].map((e) => e.textContent),
      marks: [...document.querySelectorAll('.search-raw-file .raw-row mark')].map((e) => e.textContent),
      imgs: document.querySelectorAll('.panel img').length,
      xss: window.__xss ?? null,
    })`;
    type RawUi = { tab: string; scope: string; toggles: string[]; summary: string | null; files: string[][]; names: string[]; rows: string[]; marks: string[]; imgs: number; xss: unknown };

    it('lists lines by file, marks the matches, prints file text as text and opens the line clicked', async () => {
      const opened: unknown[] = [];
      await openHosted(() => syntheticTwxPackage(), { fileName: 'synthetic.twx', raw: await rawHost(opened) });
      await typeSearch('tw.local.order');
      await page.eval(`(() => { const s = document.querySelector('.search-scope'); s.value = 'raw'; s.dispatchEvent(new Event('change')); })()`);
      await page.settle();
      await pump();
      expect(await postedOf('search')).toEqual([]);
      let ui = await page.eval<RawUi>(rawUi);
      expect(ui).toMatchObject({ scope: 'raw', toggles: ['Match case', 'Whole word'], tab: 'Search (3)', imgs: 0, xss: null });
      expect(ui.files).toEqual([['objects/1.00000000-0000-4000-8000-0000000000f9.xml', '3']]);
      expect(ui.rows).toEqual(['2<script>tw.local.order = "<img src=x onerror=window.__xss=1>"; tw.local.orderId = 1; tw.local.order.items = [];</script>×3']);
      expect(ui.marks).toEqual(['tw.local.order', 'tw.local.order', 'tw.local.order']);

      // Whole word leaves out tw.local.orderId.
      await page.eval(`document.querySelector('.raw-whole-word').click()`);
      await page.settle();
      await pump();
      ui = await page.eval<RawUi>(rawUi);
      expect(ui).toMatchObject({ tab: 'Search (2)', marks: ['tw.local.order', 'tw.local.order'] });
      expect(await page.eval<unknown>(`window.__state`)).toMatchObject({ searchScope: 'raw', rawWholeWord: true, rawMatchCase: false });

      await page.eval(`document.querySelector('.search-raw-file .raw-row').click()`);
      await pump();
      expect(opened).toEqual([{ path: 'objects/1.00000000-0000-4000-8000-0000000000f9.xml', line: 2, column: 10, length: 14 }]);
    });

    it('lists file names apart, with the object name and kind in the file heads', async () => {
      const opened: unknown[] = [];
      await openHosted(() => syntheticTwxPackage(), { fileName: 'synthetic.twx', raw: await rawHost(opened), query: `?state=${encodeURIComponent(JSON.stringify({ searchScope: 'raw' }))}` });
      await typeSearch('openapi');
      let ui = await page.eval<RawUi>(rawUi);
      expect(ui.names).toEqual(['Pathfiles/61.00000000-0000-4000-8000-0000000000f1/orders-openapi.json orders-openapi.json — Managed file']);
      expect(ui.files).toEqual([['orders-openapi.json — Managed file', '1']]);
      expect(ui.summary).toBe('1 match in 1 file · 1 file name');
      await page.eval(`document.querySelector('.search-raw-names .search-row').click()`);
      await pump();
      expect(opened).toEqual([{ path: 'files/61.00000000-0000-4000-8000-0000000000f1/orders-openapi.json', line: 1, column: 0, length: 0 }]);

      await typeSearch('Price Order');
      ui = await page.eval<RawUi>(rawUi);
      expect(ui.files.map((f) => f[0])).toContain('Price Order — Service');
    });
  });

  describe('Explorer tree', () => {
    /** Posts a host message to the page as the host does, then lets the page and the host answer each other. */
    async function fromHost(message: unknown): Promise<void> {
      await page.eval(`window.postMessage(${JSON.stringify(message)}, '*')`);
      await pump();
    }

    /** Waits out the selection debounce and takes what the page told the host about its selection. */
    async function selectionPosted(): Promise<Array<Record<string, unknown>>> {
      await page.settle();
      return page.eval<Array<Record<string, unknown>>>(`(() => { const s = window.__posted.filter((m) => m.type === 'selectionChanged'); window.__posted = window.__posted.filter((m) => m.type !== 'selectionChanged'); return s; })()`);
    }

    it('a clicked item inside a sub-process opens its level, selects the node, shows its details and tells the host', async () => {
      const pkg = await syntheticTwxPackage({ subProcess: true });
      const first = await openHosted(async () => pkg, { fileName: 'order.twx' });
      await selectionPosted();
      const order = pkg.processes[0];
      const check = order.nodes.find((n) => n.name === 'Check Stock')!;
      const count = order.nodes.find((n) => n.name === 'Count Items')!;
      const sub = `sub:${check.originalId ?? check.id}`;
      await fromHost({ type: 'reveal', target: { kind: 'level', processId: first.rootProcessId, levelId: BPD_ID, below: [sub], nodeId: count.id } });
      expect(await page.eval<{ crumbs: string[]; details: string; selected: string[]; tab: string }>(`({ crumbs: ${crumbsText}, details: ${details}, selected: ${selected}, tab: document.querySelector('.tab.active').textContent })`)).toEqual({
        crumbs: ['Synthetic Order', 'Check Stock'],
        details: 'Count Items',
        selected: [count.id],
        tab: 'Details',
      });
      // The page told the host where it is now (pump handed it over).
      await page.settle();
      await pump();
      expect(host!.s.currentSelection).toEqual({ path: [BPD_ID, sub], nodeId: count.id });
      expect(await page.eval<string[]>('window.__errors')).toEqual([]);
    });

    it('opens a service on its own, or below the process that shows it when it is open there', async () => {
      const pkg = await syntheticTwxPackage();
      const first = await openHosted(async () => pkg, { fileName: 'order.twx' });
      const step = { kind: 'level', serviceId: PRICE_SERVICE_ID, levelId: PRICE_SERVICE_ID, below: [], nodeId: 'svc_call' };
      await fromHost({ type: 'reveal', target: step });
      expect(await page.eval<{ crumb: string | undefined; details: string; selected: string[] }>(`({ crumb: (${crumbsText}).pop(), details: ${details}, selected: ${selected} })`)).toEqual({
        crumb: 'Service: Price Order',
        details: 'Call Discount',
        selected: ['svc_call'],
      });
      // Back to the process, open the service from its call: a step of it stays below the process.
      await fromHost({ type: 'reveal', target: { kind: 'level', processId: first.rootProcessId, levelId: BPD_ID, below: [] } });
      await page.eval(`window.__posted.push({ type: 'openCallee', calleeId: ${JSON.stringify(PRICE_SERVICE_ID)}, path: [${JSON.stringify(BPD_ID)}] })`);
      await pump();
      expect(await page.eval<string[]>(crumbsText)).toEqual(['Synthetic Order', 'Price Order']);
      await fromHost({ type: 'reveal', target: { ...step, nodeId: 'svc_gateway' } });
      expect(await page.eval<{ crumbs: string[]; selected: string[] }>(`({ crumbs: ${crumbsText}, selected: ${selected} })`)).toEqual({ crumbs: ['Synthetic Order', 'Price Order'], selected: ['svc_gateway'] });
    });

    it('a business object opens the Data tab; a click in the diagram tells the host the selection', async () => {
      const first = await openHosted(async () => v1Package);
      await selectionPosted();
      await fromHost({ type: 'reveal', target: { kind: 'dataType', name: 'OrderRequest' } });
      expect(await page.eval<string>(`document.querySelector('.tab.active').textContent`)).toBe('Data');
      await page.clickSelector(`[data-element-id="${MANAGER_TASK_ID}"]`);
      expect(await selectionPosted()).toEqual([{ type: 'selectionChanged', path: [first.path[0].id], nodeId: MANAGER_TASK_ID }]);
      // A message of another shape is dropped.
      await fromHost({ type: 'reveal', target: { kind: 'level', levelId: 'x', below: [] } });
      expect(await page.eval<string[]>(selected)).toEqual([MANAGER_TASK_ID]);
    });
  });
});
