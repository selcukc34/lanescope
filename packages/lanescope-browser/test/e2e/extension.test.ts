// The extension end to end in headless Chrome, against a fake BAW over
// HTTPS (./fakeBawServer: Process Designer page, processApps, export of
// twx-kit's synthetic export, the session cookie HttpOnly, Secure,
// SameSite=Strict as BAW sets it).
//
// Headless Chrome has no side panel to open, so panel.html is opened in a
// tab of the extension: first as the active tab (it then follows the web tab
// used last, see src/platform/chrome.ts), later with the Designer tab active
// (as next to a side panel). A permission prompt cannot be answered in
// headless Chrome either, so the flow runs on a copy of the build whose
// manifest grants https://127.0.0.1/* up front; the build as shipped is
// loaded too, to check that it sends nothing and shows "Allow Lanescope on
// <origin>" instead.
//
// Skipped where Chrome or openssl is not found. LANESCOPE_CHROME names the
// Chrome (or Edge) binary.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { SIGN_IN_MESSAGE } from '../../src/baw/messages';
import { NOT_FOUND_MESSAGE } from '../../src/panel/connection';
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
    await browser?.close();
    await baw?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('downloads the branch open in Process Designer with the session cookie only', async () => {
    await panel.waitFor("document.querySelector('.source .meta')?.textContent.startsWith('Downloaded')", 'the download');
    expect(await panel.eval<string>("document.querySelector('.source h1').textContent")).toBe('Synthetic AppSYN');
    expect(await panel.eval<string>("document.querySelector('.source .branch').textContent")).toBe('Branch: Main');
    const calls = baw.requests.filter(isRest);
    expect(calls.map((r) => r.path)).toEqual(['/rest/bpm/wle/v1/processApps', `/bpm/repo/projects/2066.syn/export?branch=${SYN_BRANCH_ID}`]);
    // The SameSite=Strict, HttpOnly session cookie went along; no credentials of the extension's own.
    expect(calls.every((r) => r.cookie && !r.authorization)).toBe(true);
    expect(calls[1].accept).toContain('application/zip');
  });

  it('searches the raw XML, app first and then the toolkits', async () => {
    await panel.click('input.query');
    await panel.type('process');
    await panel.press('Enter');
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
    await panel.click('.xml-bar button', 'Back to results');
    await panel.waitFor("document.querySelector('.xml-view').hidden", 'the results again');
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
    // The last query runs again on the new data.
    await panel.waitFor("document.querySelectorAll('.results .group').length > 0", 'results on the file');
  });

  it('as shipped: asks for the origin and sends nothing before', async () => {
    await designer.activate();
    await designer.navigate(designerUrl(baw.origin, SYN_BRANCH_ID));
    const count = baw.requests.length;
    const shippedPanel = await browser.open(`chrome-extension://${shipped}/panel.html`);
    await shippedPanel.waitFor(`[...document.querySelectorAll('.status button')].some((b) => b.textContent === ${JSON.stringify(`Allow Lanescope on ${baw.origin}`)})`, 'the permission button');
    expect(baw.requests.slice(count).filter(isRest)).toEqual([]);
  });
});
