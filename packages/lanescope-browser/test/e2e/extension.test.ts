// The extension end to end in headless Chrome, against a fake BAW over
// HTTPS (./fakeBawServer: Process Designer page, assets, processApps, export
// of twx-kit's synthetic export, the session cookie HttpOnly, Secure,
// SameSite=Strict as BAW sets it): the download, Raw XML and keyword search,
// Details with Callers and Show XML, the Explorer trees, Include toolkits,
// the quick list from assets and the processApps fallback.
//
// Headless Chrome has no side panel to open, so panel.html is opened in a
// tab of the extension: first as the active tab (it then follows the web tab
// used last, see src/platform/chrome.ts), later with the Designer tab active
// (as next to a side panel). A permission prompt cannot be answered in
// headless Chrome either, so the flow runs on a copy of the build whose
// manifest grants https://127.0.0.1/* up front; the build as shipped is
// loaded too, to check that it sends nothing, cannot see the Designer tab's
// URL (no "tabs" permission), and shows "Allow Lanescope on <origin>" once
// the toolbar button is clicked there. Headless Chrome has no toolbar to
// click either: the service worker's message for the click (what
// src/platform/actionClick.ts sends with the tab Chrome gives it) is sent
// from the service worker itself.
//
// Skipped where Chrome or openssl is not found. LANESCOPE_CHROME names the
// Chrome (or Edge) binary.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { TOOLKITS_NOT_SEARCHED } from 'lanescope-core/search';
import { SIGN_IN_MESSAGE } from '../../src/baw/messages';
import { HIDDEN_TAB_MESSAGE } from '../../src/designer/designerUrl';
import { NOT_FOUND_MESSAGE } from '../../src/panel/connection';
import { ACTION_CLICKED } from '../../src/platform/actionClick';
// @ts-expect-error: a JavaScript build script without type declarations.
import { buildExtension } from '../../esbuild.mjs';
import { designerUrl, SYN_BRANCH_ID, UNKNOWN_BRANCH_ID } from '../fakeBaw';
import { Browser, type Page } from './cdp';
import { makeCertificate, SESSION_COOKIE, startFakeBaw, type FakeBaw } from './fakeBawServer';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROME = '/usr/bin/google-chrome';
const CHROME = process.env.LANESCOPE_CHROME ?? [MAC_CHROME, LINUX_CHROME].find((p) => existsSync(p));
const HAS_OPENSSL = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/** A REST call (not the pages the tabs load, or their favicon). */
const isRest = (r: { path: string }) => r.path.startsWith('/rest/') || r.path.startsWith('/bpm/');
const ASSETS = `/rest/bpm/wle/pd/v1/assets?containerRef=${encodeURIComponent(SYN_BRANCH_ID)}`;
const EXPORT = `/bpm/repo/projects/2066.syn/export?branch=${SYN_BRANCH_ID}`;

describe.skipIf(!CHROME || !HAS_OPENSSL)('lanescope-browser in headless Chrome', { timeout: 30_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lanescope-browser-e2e-'));
  let baw: FakeBaw;
  let browser: Browser;
  let granted: string;
  let shipped: string;
  let designer: Page;
  let panel: Page;
  let twxFile: string;

  const statusText = () => panel.eval<string>("document.querySelector('.status').textContent");
  const text = (selector: string) => panel.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const visible = (selector: string) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.offsetParent !== null; })()`;
  /** Picks the search scope, as the select does. */
  const scope = (value: 'keyword' | 'raw') => panel.eval(`(() => { const s = document.querySelector('select.scope'); s.value = '${value}'; s.dispatchEvent(new Event('change')); return true; })()`);
  /** Types a new query and searches. */
  const search = async (query: string) => {
    await panel.eval("(() => { const i = document.querySelector('input.query'); i.value = ''; i.focus(); return true; })()");
    await panel.type(query);
    await panel.press('Enter');
  };
  const setCookie = () =>
    browser.send('Storage.setCookies', {
      cookies: [{ ...SESSION_COOKIE, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }],
    });

  beforeAll(async () => {
    const bytes = await syntheticTwxBytes({ toolkits: true });
    twxFile = path.join(dir, 'synthetic.twx');
    writeFileSync(twxFile, bytes);
    baw = await startFakeBaw(makeCertificate(dir), bytes);

    const shippedDir = await buildExtension({ outdir: path.join(dir, 'shipped'), production: true });
    const grantedDir = await buildExtension({ outdir: path.join(dir, 'granted'), production: true });
    const manifestPath = path.join(grantedDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, name: 'Lanescope (test, host granted)', host_permissions: ['https://127.0.0.1/*'] }));

    browser = Browser.launch(CHROME!, path.join(dir, 'profile'), ['--ignore-certificate-errors']);
    granted = await browser.loadExtension(grantedDir);
    shipped = await browser.loadExtension(shippedDir);
    await setCookie();
    designer = await browser.open(designerUrl(baw.origin, SYN_BRANCH_ID));
    panel = await browser.open(`chrome-extension://${granted}/panel.html`);
  }, 90_000);

  afterAll(async () => {
    // Chrome writes to its profile until its process has ended: wait for that, then remove the folder.
    const exited = (await browser?.close()) ?? true;
    await baw?.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (err) {
      // A temporary folder left behind does not fail the test.
      console.warn(`lanescope-browser e2e: could not remove ${dir}${exited ? '' : ' (Chrome had not exited)'}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  it('downloads the branch open in Process Designer with the session cookie only', async () => {
    await panel.waitFor("document.querySelector('.source .meta')?.textContent.startsWith('Downloaded')", 'the download');
    expect(await panel.eval<string>("document.querySelector('.source h1').textContent")).toBe('Synthetic AppSYN');
    expect(await panel.eval<string>("document.querySelector('.source .branch').textContent")).toBe('Branch: Main');
    const calls = baw.requests.filter(isRest);
    // assets names the branch's app (no processApps needed), then the export.
    expect(calls.map((r) => r.path)).toEqual([ASSETS, EXPORT]);
    // The SameSite=Strict, HttpOnly session cookie went along; no credentials of the extension's own.
    expect(calls.every((r) => r.cookie && !r.authorization)).toBe(true);
    expect(calls[1].accept).toContain('application/zip');
  });

  it('searches the raw XML, app first and then the toolkits', async () => {
    await scope('raw');
    await search('process');
    await panel.waitFor("document.querySelectorAll('.results .group').length > 0", 'results');
    const summary = await panel.eval<string>("document.querySelector('.search-status').textContent");
    expect(summary).toMatch(/^\d+ matches in \d+ files( · \d+ file names?)? · \d+ files in \d+ ms$/);
    const order = await panel.eval<string[]>("[...document.querySelectorAll('.results > .group, .results > .divider')].map((e) => e.classList.contains('divider') ? 'divider' : e.classList.contains('toolkit') ? 'toolkit' : e.classList.contains('names') ? 'names' : 'app')");
    expect(order).toContain('divider');
    expect(order.slice(order.indexOf('divider') + 1).every((k) => k === 'toolkit')).toBe(true);
    expect(order.slice(0, order.indexOf('divider')).every((k) => k !== 'toolkit')).toBe(true);
    // Every match is marked; nothing in the results is markup from the files.
    expect(await panel.eval<boolean>("[...document.querySelectorAll('.results mark')].every((m) => m.textContent.toLowerCase() === 'process')")).toBe(true);
  });

  it('opens a result in the XML view at its line, and goes back', async () => {
    const line = await panel.eval<string>("document.querySelector('.results .app button.row .ln').textContent");
    await panel.click('.results .app button.row');
    await panel.waitFor("!document.querySelector('.xml-view').hidden && document.querySelector('.xml-line.target')", 'the XML view');
    expect(await panel.eval<string>("document.querySelector('.xml-line.target .xml-ln').textContent")).toBe(line);
    expect((await panel.eval<string>("document.querySelector('.xml-line.target mark').textContent")).toLowerCase()).toBe('process');
    expect(await panel.eval<string>("document.querySelector('.xml-line-info').textContent")).toMatch(new RegExp(`^Line ${line} of \\d+$`));
    expect(await panel.eval<boolean>("document.querySelector('.search').hidden")).toBe(true);
    await panel.press('Escape');
    await panel.waitFor("document.querySelector('.xml-view').hidden && !document.querySelector('.search').hidden", 'the results again');
    expect(await panel.eval<number>("document.querySelectorAll('.results .group').length")).toBeGreaterThan(0);
    // Arrow keys move between results.
    const before = await panel.eval<string>('document.activeElement.className');
    await panel.press('ArrowDown');
    expect(await panel.eval<string>("document.activeElement.matches('button.row, button.group-head') ? 'ok' : document.activeElement.tagName")).toBe('ok');
    expect(before).toMatch(/row|group-head/);
    await panel.click('.results .app button.row');
    await panel.waitFor("!document.querySelector('.xml-view').hidden", 'the XML view');
    await panel.click('.xml-bar button', 'Back');
    await panel.waitFor("document.querySelector('.xml-view').hidden", 'the results again');
  });

  it('searches the model with Keyword; a result opens Details, Callers, Show XML, and Back returns', async () => {
    await scope('keyword');
    await search('price');
    await panel.waitFor("document.querySelectorAll('.results .group.object').length > 0", 'keyword results');
    expect(await text('.search-status')).toMatch(/^\d+ matches? in \d+ objects? · \d+ ms/);
    const groups = await panel.eval<string[]>("[...document.querySelectorAll('.results .group.object .group-title')].map((e) => e.textContent)");
    expect(groups).toEqual(expect.arrayContaining(['Process: Synthetic Order', 'Service flow: Price Order']));
    // The match of the service's own name: Details of the service.
    await panel.eval("(() => { const el = [...document.querySelectorAll('.results .element')].find((x) => x.querySelector('.element-name').textContent === 'Price Order' && x.querySelector('.element-kind').textContent === ' Service flow'); const row = el.querySelector('button.hit-row'); row.focus(); row.click(); return true; })()");
    await panel.waitFor(visible('.details-view'), 'Details');
    expect(await text('.details-name')).toBe('Price Order');
    expect(await text('.details-kind')).toContain('Service flow');
    expect(await text('.details-called-by')).toBe('called by Synthetic Order');
    expect((await text('.details-view .field mark')).toLowerCase()).toBe('price');
    expect(await panel.eval<boolean>(visible('.tabs'))).toBe(false);
    // Callers: the activity that calls it, in Details of its own.
    expect(await text('.details-view .callers-toggle')).toBe('▾ Callers (1)');
    await panel.click('.details-view .caller-row', 'Review Order');
    await panel.waitFor("document.querySelector('.details-name')?.textContent === 'Review Order'", 'Details of the caller');
    expect(await text('.details-where')).toBe('In Process: Synthetic Order');
    // Show XML: the process's file, at the line of the activity's id.
    await panel.click('.details-view button.show-xml');
    await panel.waitFor(visible('.xml-view') + " && document.querySelector('.xml-line.target')", 'the XML view');
    expect(await text('.xml-title')).toBe('Synthetic Order — Process');
    expect(await text('.xml-line.target mark')).toBe('node:review');
    // Back, Back, Back: the caller's Details, the service's, the results with the row focused.
    await panel.press('Escape');
    await panel.waitFor("document.querySelector('.details-name')?.textContent === 'Review Order' && " + visible('.details-view'), 'back to the caller');
    await panel.click('.details-view .back');
    await panel.waitFor("document.querySelector('.details-name')?.textContent === 'Price Order'", 'back to the service');
    await panel.click('.details-view .back');
    await panel.waitFor(visible('.results') + " && document.activeElement.matches('button.hit-row')", 'the results, focus on the row');
  });

  it('searches the toolkits with Include toolkits', async () => {
    await search('notice');
    await panel.waitFor("document.querySelector('.search-status')?.textContent.startsWith('No matches')", 'no matches in the app');
    expect(await text('.search-status .note')).toBe(TOOLKITS_NOT_SEARCHED);
    await panel.click('label', 'Include toolkits');
    await panel.waitFor("document.querySelectorAll('.results .group.toolkit').length === 3", 'toolkit results');
    expect(await text('.search-status')).toMatch(/toolkits indexed in \d+ ms/);
    expect(await panel.eval<string[]>("[...document.querySelectorAll('.results .group.toolkit .group-heading .toolkit-badge')].map((e) => e.textContent)")).toEqual(['SYNKIT', 'SYNKIT', 'SYNKIT']);
    await panel.click('.results .group.toolkit button.hit-row');
    await panel.waitFor(visible('.details-view'), 'Details of a toolkit object');
    expect(await text('.details-toolkit')).toBe('Toolkit: SYNKIT');
    await panel.click('.details-view button.show-xml');
    await panel.waitFor(visible('.xml-view'), 'the XML view');
    expect(await text('.xml-subtitle')).toMatch(/^Toolkit: Synthetic Kit · toolkits\/2064\.[^!]+\.zip!\/objects\//);
    await panel.press('Escape');
    await panel.press('Escape');
    await panel.waitFor(visible('.results'), 'the results again');
  });

  it('browses the Explorer: Contents, Calls and Called by, by mouse and keys, without a request', async () => {
    const before = baw.requests.length;
    // Every step waits for the state it needs (the tree loads its items in the worker, one level at a time).
    const labelsJs = "[...document.querySelectorAll('.tree [role=treeitem]')].filter((e) => e.offsetParent !== null).map((e) => e.querySelector(':scope > .tree-row .tree-label').textContent + (e.querySelector(':scope > .tree-row .tree-description')?.textContent ? ' ' + e.querySelector(':scope > .tree-row .tree-description').textContent : ''))";
    const labels = () => panel.eval<string[]>(labelsJs);
    /** The visible items, once they are `expected` (they arrive item by item). */
    const waitLabels = (expected: (labels: string[]) => boolean, what: string) =>
      panel.waitFor<string[]>(`(() => { const l = ${labelsJs}; return (${expected.toString()})(l) ? l : null; })()`, what);
    const item = (tree: string, label: string) => `[...document.querySelectorAll(${JSON.stringify(`.tree[aria-label="${tree}"] [role=treeitem]`)})].find((e) => e.querySelector(':scope > .tree-row .tree-label').textContent === ${JSON.stringify(label)})`;
    /** An item that is open, and whose children are in the tree. */
    const opened = (tree: string, label: string) => `(() => { const li = ${item(tree, label)}; return !!li && li.getAttribute('aria-expanded') === 'true' && !li.hasAttribute('aria-busy') && li.querySelectorAll(':scope > [role=group] > [role=treeitem]').length > 0; })()`;
    const focused = (tree: string, label: string) => `document.activeElement === ${item(tree, label)}`;

    await panel.click('.tabs button', 'Explorer');
    // Contents: the root and the Processes group open by themselves.
    await panel.waitFor(opened('Contents', 'Processes'), 'Contents with its processes');
    expect((await waitLabels((l) => l.length >= 5, 'the first items')).slice(0, 5)).toEqual(['Synthetic App', 'Processes 1', 'Synthetic Order', 'Services 3', 'Toolkits 2']);
    expect(await panel.eval<string>("document.querySelector('.tree').getAttribute('role')")).toBe('tree');
    // Keys: on "Synthetic Order", Right opens it; Down twice to "Review Order".
    await panel.eval(`(${item('Contents', 'Synthetic Order')}).focus(), true`);
    await panel.waitFor(focused('Contents', 'Synthetic Order'), 'the focus on Synthetic Order');
    await panel.press('ArrowRight');
    await panel.waitFor(opened('Contents', 'Synthetic Order'), 'its activities');
    await panel.press('ArrowDown');
    await panel.waitFor(focused('Contents', 'Start'), 'the focus on Start');
    await panel.press('ArrowDown');
    await panel.waitFor(focused('Contents', 'Review Order'), 'the focus on Review Order');
    await panel.press('Enter');
    await panel.waitFor("document.querySelector('.details-name')?.textContent === 'Review Order' && " + visible('.details-view'), 'Details from the tree');
    await panel.press('Escape');
    await panel.waitFor(visible('.tree') + ' && ' + focused('Contents', 'Review Order'), 'the tree, focus back on the item');
    // Calls: from the process down. The tree takes the focus once its roots are there.
    await panel.click('.segmented button', 'Calls');
    await panel.waitFor(focused('Calls', 'Synthetic Order'), 'Calls, focus on its first root');
    expect(await labels()).toEqual(['Synthetic Order', 'Not called 1']);
    await panel.press('ArrowRight');
    await panel.waitFor(opened('Calls', 'Synthetic Order'), 'what the process calls');
    expect(await labels()).toContain('Price Order via Review Order');
    // Called by: a toolkit object the app calls, and who calls it.
    await panel.click('.segmented button', 'Called by');
    await panel.waitFor(focused('Called by', 'Synthetic Order'), 'Called by, focus on its first root');
    expect(await labels()).toContain('Send Notice (toolkit SYNKIT)');
    await panel.eval(`(${item('Called by', 'Send Notice')}).querySelector('.twisty').click(), true`);
    await panel.waitFor(opened('Called by', 'Send Notice'), 'its callers');
    expect(await labels()).toContain('Notify Customer via Send');
    // Nothing of it went to BAW (or to Designer).
    expect(baw.requests.slice(before)).toEqual([]);
    await panel.click('.tabs button', 'Search');
  });

  it('finds the app with processApps when assets fails; lists the objects while the export downloads', async () => {
    baw.options.assetsFails = true;
    let count = baw.requests.length;
    await panel.click('.source button', 'Refresh');
    await panel.waitFor(`document.querySelector('.source .meta')?.title.includes('app found with processApps')`, 'the download through processApps');
    expect(baw.requests.slice(count).filter(isRest).map((r) => r.path)).toEqual([ASSETS, '/rest/bpm/wle/v1/processApps', EXPORT]);
    baw.options.assetsFails = false;
    baw.options.exportDelayMs = 400;
    count = baw.requests.length;
    await panel.click('.source button', 'Refresh');
    await panel.waitFor(visible('.quick-list'), 'the quick list');
    expect(await text('.quick-list')).toMatch(/^Synthetic App: 4 objects\..*Processes 1.*Service Flows 3/);
    await panel.waitFor(`!${visible('.quick-list')} && document.querySelector('.source .meta')?.title.includes('app found with assets')`, 'the export read');
    expect(baw.requests.slice(count).filter(isRest).map((r) => r.path)).toEqual([ASSETS, EXPORT]);
    baw.options.exportDelayMs = 20;
  });

  it('asks to sign in when the session is gone, keeping what was loaded', async () => {
    await browser.send('Storage.clearCookies');
    await panel.click('.source button', 'Refresh');
    await panel.waitFor("document.querySelector('.status [role=alert]')", 'the error');
    expect(await panel.eval<string>("document.querySelector('.status [role=alert]').textContent")).toBe(SIGN_IN_MESSAGE);
    expect(await panel.eval<string>("document.querySelector('.status details pre').textContent")).toContain('HTTP 401');
    expect(await panel.eval<string>("document.querySelector('.source h1').textContent")).toBe('Synthetic AppSYN');
    await setCookie();
  });

  it('downloads nothing for a branch no process app holds', async () => {
    const exports = baw.requests.filter((r) => r.path.includes('/export')).length;
    // From here on the Designer tab is the active one, as next to a side panel.
    await designer.activate();
    await designer.navigate(designerUrl(baw.origin, UNKNOWN_BRANCH_ID));
    await panel.waitFor(`document.querySelector('.status').textContent.includes(${JSON.stringify(NOT_FOUND_MESSAGE)})`, 'the not-found message');
    expect(baw.requests.filter((r) => r.path.includes('/export'))).toHaveLength(exports);
    expect(baw.requests.some((r) => r.path.includes(encodeURIComponent(UNKNOWN_BRANCH_ID)) && r.path.includes('/export'))).toBe(false);
  });

  it('says what to do on a page that is not Process Designer', async () => {
    await designer.navigate(`${baw.origin}/other.html`);
    await panel.waitFor("document.querySelector('.status').textContent.includes('Open a process app in Process Designer to use Lanescope.')", 'the message');
    expect(await statusText()).toBe('Open a process app in Process Designer to use Lanescope.');
  });

  it('opens a .twx file', async () => {
    await panel.setFiles('input[type=file]', [twxFile]);
    await panel.waitFor("document.querySelector('.source h1')?.textContent === 'synthetic.twx'", 'the file');
    expect(await panel.eval<string>("document.querySelector('.source .meta').textContent")).toMatch(/^Opened \d\d:\d\d · \d+ KB · \d+ ms$/);
    // The last query (keyword, with the toolkits) runs again on the new data.
    await panel.waitFor("document.querySelectorAll('.results .group.toolkit').length === 3", 'results on the file');
  });

  it('as shipped: cannot see the Designer tab until the toolbar button is clicked there, then asks for the origin; sends nothing before', async () => {
    await designer.activate();
    await designer.navigate(designerUrl(baw.origin, SYN_BRANCH_ID));
    const count = baw.requests.length;
    const shippedPanel = await browser.open(`chrome-extension://${shipped}/panel.html`);
    await designer.activate();
    // No "tabs" permission and no host yet: the Designer tab's URL is hidden from Lanescope.
    await shippedPanel.waitFor(`document.querySelector('.status').textContent === ${JSON.stringify(HIDDEN_TAB_MESSAGE)}`, 'the hint to click the toolbar button');
    // The click: the service worker gets the tab (activeTab) and tells the panel.
    // An idle MV3 service worker is stopped; a click would start it.
    await shippedPanel.send('ServiceWorker.enable');
    await shippedPanel.send('ServiceWorker.startWorker', { scopeURL: `chrome-extension://${shipped}/` });
    const sw = await browser.attach((t) => t.type === 'service_worker' && t.url === `chrome-extension://${shipped}/background.js`, 'the service worker');
    const tabId = await sw.eval<number>('chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)');
    expect(await sw.eval<string | null>('chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.url ?? null)')).toBeNull();
    await sw.eval(`chrome.runtime.sendMessage(${JSON.stringify({ type: ACTION_CLICKED, tabId, url: designerUrl(baw.origin, SYN_BRANCH_ID) })}).catch(() => 0)`);
    await shippedPanel.waitFor(`[...document.querySelectorAll('.status button')].some((b) => b.textContent === ${JSON.stringify(`Allow Lanescope on ${baw.origin}`)})`, 'the permission button');
    expect(baw.requests.slice(count).filter(isRest)).toEqual([]);
  });
});
