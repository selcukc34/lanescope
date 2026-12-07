// Changes end to end in headless Chrome, against the fake BAW over HTTPS
// (./fakeBawServer): the branch tip is the head of twx-diff's synthetic
// pair, snapshot 1.0 its base, and snapshot 0.9 an export BAW sends for the
// wrong id (another snapshot). The panel (panel.html in a tab, the Designer
// tab used last, as in ./extension.test.ts) downloads the branch; Changes
// lists the snapshots by track, compares with 1.0 (downloaded once, then from
// the cache), refuses 0.9, opens Details of a changed object and goes Back,
// and opens the full report (report.html in a new tab: the data from
// IndexedDB, a deep link to an object) with no console error, no CSP
// violation and no request but to the fake BAW. A build whose manifest
// grants https://127.0.0.1/* is loaded (a permission prompt cannot be
// answered headless).
//
// Skipped where Chrome or openssl is not found. LANESCOPE_CHROME names the
// Chrome (or Edge) binary.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRICE_SERVICE_ID, syntheticPair } from 'twx-diff/testing';
import { WRONG_BASELINE_MESSAGE } from '../../src/baw/snapshots';
// @ts-expect-error: a JavaScript build script without type declarations.
import { buildExtension } from '../../esbuild.mjs';
import { designerUrl, SYN_BRANCH_ID, SYN_SNAPSHOT_ID, SYN_WRONG_SNAPSHOT_ID } from '../fakeBaw';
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

const SNAPSHOT_EXPORT = `/bpm/repo/projects/2066.syn/export?snapshot=${SYN_SNAPSHOT_ID}`;

/** Installed before a page's own script: CSP violations are counted. */
const WATCH = `window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));`;

describe.skipIf(!CHROME || !HAS_OPENSSL)('Changes in headless Chrome', { timeout: 60_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lanescope-browser-changes-'));
  let baw: FakeBaw;
  let browser: Browser;
  let id: string;
  let panel: Page;
  let designer: Page;
  const errors: string[] = [];
  const requests: string[] = [];

  const text = (selector: string) => panel.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const visible = (selector: string) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && e.offsetParent !== null; })()`;
  const exports = () => baw.requests.filter((r) => r.path.includes('/export?snapshot='));
  /** Opens the list of snapshots unless it is open (choosing keeps it open). */
  const openChooser = async () => {
    if ((await panel.eval<string>("document.querySelector('.baseline-button').getAttribute('aria-expanded')")) !== 'true') await panel.click('.baseline-button');
    await panel.waitFor(visible('.chooser'), 'the list of snapshots');
  };
  /** The summary shown, its download done. */
  const summaryShown = () => panel.waitFor("document.querySelector('.changes-app') && !document.querySelector('.changes-status progress')", 'the summary');
  /** Watches a page: console errors, exceptions, CSP reports and requests. */
  const watch = async (page: Page) => {
    await page.send('Log.enable');
    await page.send('Network.enable');
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  };
  /** The tab of report.html that the panel opened last (attached), reloaded with the watch installed. */
  const reportTab = async (known: Set<string>): Promise<Page> => {
    const until = Date.now() + 20_000;
    for (;;) {
      const { targetInfos } = await browser.send<{ targetInfos: Array<{ targetId: string; type: string; url: string }> }>('Target.getTargets');
      const t = targetInfos.find((x) => x.type === 'page' && x.url.startsWith(`chrome-extension://${id}/report.html`) && !known.has(x.targetId));
      if (t) {
        known.add(t.targetId);
        const { sessionId } = await browser.send<{ sessionId: string }>('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const page = browser.session(t.targetId, sessionId);
        await page.send('Runtime.enable');
        await watch(page);
        // Again, now watched from its start: the data comes from IndexedDB, not from the panel.
        await page.send('Page.reload');
        return page;
      }
      if (Date.now() > until) throw new Error('No report tab');
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  beforeAll(async () => {
    const pair = await syntheticPair();
    // 0.9: BAW answers a snapshot id of another app with another snapshot, without an error.
    baw = await startFakeBaw(makeCertificate(dir), pair.head, { [SYN_SNAPSHOT_ID]: pair.base, [SYN_WRONG_SNAPSHOT_ID]: pair.base });
    const out = await buildExtension({ outdir: path.join(dir, 'granted'), production: true });
    const manifestPath = path.join(out, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, name: 'Lanescope (test, host granted)', host_permissions: ['https://127.0.0.1/*'] }));

    browser = Browser.launch(CHROME!, path.join(dir, 'profile'), ['--ignore-certificate-errors']);
    browser.onEvent((e) => {
      const p = e.params as Record<string, unknown> | undefined;
      if (e.method === 'Runtime.exceptionThrown') errors.push(`exception: ${JSON.stringify(p?.exceptionDetails)}`);
      if (e.method === 'Runtime.consoleAPICalled' && (p?.type === 'error' || p?.type === 'assert')) errors.push(`console.${String(p.type)}: ${JSON.stringify(p.args)}`);
      if (e.method === 'Log.entryAdded') {
        const entry = p?.entry as { level: string; text: string; url?: string };
        if (entry.level === 'error' && !entry.url?.endsWith('/favicon.ico')) errors.push(`log: ${entry.text}`);
      }
      if (e.method === 'Network.requestWillBeSent') requests.push(String((p?.request as { url: string }).url));
    });
    id = await browser.loadExtension(out);
    await browser.send('Storage.setCookies', {
      cookies: [{ ...SESSION_COOKIE, domain: '127.0.0.1', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' }],
    });
    designer = await browser.open(designerUrl(baw.origin, SYN_BRANCH_ID));
    panel = await browser.open('about:blank');
    await watch(panel);
    await panel.navigate(`chrome-extension://${id}/panel.html`);
  }, 90_000);

  afterAll(async () => {
    const exited = (await browser?.close()) ?? true;
    await baw?.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (err) {
      console.warn(`lanescope-browser e2e: could not remove ${dir}${exited ? '' : ' (Chrome had not exited)'}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  it('lists the snapshots by track in the Changes tab, the open track first', async () => {
    await panel.waitFor("document.querySelector('.source .meta')?.textContent.startsWith('Downloaded')", 'the download');
    await panel.click('#tab-changes');
    await panel.waitFor("document.querySelectorAll('.chooser .track').length === 2", 'the tracks');
    const tracks = await panel.eval<Array<[string, boolean, string[]]>>(
      "[...document.querySelectorAll('.chooser .track')].map((t) => [t.querySelector('summary').firstChild.textContent, t.open, [...t.querySelectorAll('.choice')].map((c) => c.firstChild.textContent)])",
    );
    expect(tracks).toEqual([
      ['Main', true, ['Tip', '1.0', '0.9']],
      ['Feature', false, ['Tip', 'F1']],
    ]);
    expect(await text('.baseline-button')).toBe('Choose…');
    const rest = baw.requests.filter((r) => r.path.startsWith('/rest/') || r.path.startsWith('/bpm/')).map((r) => r.path);
    expect(rest).toEqual(expect.arrayContaining(['/rest/bpm/wle/v1/processApps', '/bpm/repo/projects/2066.syn/branches']));
    expect(baw.requests.every((r) => r.path.startsWith('/WebPD') || r.path === '/favicon.ico' || (r.cookie && !r.authorization))).toBe(true);
  });

  it('compares with a snapshot: downloaded once, the summary as the pull request comment has it', async () => {
    await panel.click('.chooser .choice', '1.0');
    await panel.waitFor("document.querySelector('.changes-app')", 'the summary');
    expect(await text('.baseline-button')).toBe('Main › 1.0');
    expect(exports().map((r) => r.path)).toEqual([SNAPSHOT_EXPORT]);
    expect(exports()[0].accept).toContain('application/zip');
    expect(await text('.changes-app')).toBe('Synthetic App (SYN)');
    expect(await text('.objects-line')).toMatch(/^Objects: 1 added, 1 removed, 7 changed, \d+ unchanged; layout only: 1 object\(s\), 2 element\(s\); regenerated by BAW, no visible change: 1 object\(s\)\.$/);
    expect(await panel.eval<string[]>("[...document.querySelectorAll('.change-group h3')].map((h) => h.firstChild.textContent)")).toEqual(['Processes', 'Services', 'Business objects', 'EPVs', 'Environment variables']);
    expect(await panel.eval<string[]>("[...document.querySelectorAll('.summary-table tbody th')].map((t) => t.textContent)")).toContain('Activities');
    const order = await panel.eval<string[]>("[...document.querySelector('.change-row[data-object=\"25.00000000-0000-4000-8000-000000000001\"]').closest('.change').querySelectorAll('.change-lines > li')].map((l) => l.textContent)");
    expect(order).toContain('Added Service task "Score" (input mappings: amount) → calls Score Order');
    // No code in the panel: scripts by their line counts.
    expect(await panel.eval<string>("document.querySelector('.changes-body').textContent")).toContain('Script: changed (+2 −1 lines)');
  });

  it('opens Details of a changed object from its row, and Back returns to Changes', async () => {
    await panel.click(`.change-row[data-object="${PRICE_SERVICE_ID}"]`);
    await panel.waitFor(visible('.details-view'), 'Details');
    expect(await text('.details-name')).toBe('Price Order');
    expect(await panel.eval<boolean>(visible('.changes'))).toBe(false);
    await panel.click('.details-view .back');
    await panel.waitFor(visible('.changes') + " && document.activeElement.matches('.change-row')", 'Changes again');
    // A linked line: the called object.
    await panel.click('.change-lines .link', 'calls Score Order');
    await panel.waitFor("document.querySelector('.details-name')?.textContent === 'Score Order'", 'Details of the called object');
    await panel.press('Escape');
    await panel.waitFor(visible('.changes'), 'Changes again');
  });

  it('refuses the export BAW sends for a wrong snapshot id, then takes 1.0 from the cache', async () => {
    await openChooser();
    await panel.click('.chooser .choice', '0.9');
    await panel.waitFor(`document.querySelector('.changes-status .error-text')?.textContent === ${JSON.stringify(WRONG_BASELINE_MESSAGE)}`, 'the refusal');
    expect(await panel.eval<boolean>("!!document.querySelector('.changes-app')")).toBe(false);
    const before = exports().length;
    await openChooser();
    await panel.click('.chooser .choice', '1.0');
    await panel.waitFor("document.querySelector('.changes-app')", 'the summary');
    expect(exports().length).toBe(before);
    expect(await text('.changes-info')).toContain('from the cache');
    expect(await text('.cache-info')).toMatch(/^Cache: 1 snapshot, /);
  });

  it('opens the full report in a tab of its own, from IndexedDB, and at an object by its deep link', async () => {
    const known = new Set<string>();
    await panel.click('.open-report');
    const report = await reportTab(known);
    await report.waitFor("document.querySelector('.object-item') && document.querySelector('main .object-head')", 'the report');
    expect(await report.eval<string>('location.hash')).toMatch(/^#report=[\w-]+/);
    expect(await report.eval<string>('document.title')).toBe('Changes: Synthetic App');
    await report.waitFor(`document.querySelectorAll('[data-side="head"] .ls-diff-added').length > 0`, 'the marks');
    // A row's "In report": the report at that object.
    await panel.eval(`document.querySelector('.change-row[data-object="${PRICE_SERVICE_ID}"]').closest('.change').querySelector('.in-report').click()`);
    const atObject = await reportTab(known);
    await atObject.waitFor(`document.querySelector('main .object-head h2')?.firstChild?.textContent === 'Price Order'`, 'Price Order in the report');
    expect(await atObject.eval<string>('location.hash')).toContain(`object=${encodeURIComponent(PRICE_SERVICE_ID)}`);
    await atObject.waitFor("document.querySelectorAll('.sections .code-block tr.added').length > 0", 'the code diff');
    // Editing the hash moves the selection, the report id kept.
    await atObject.eval("(() => { location.hash = location.hash.replace(/object=[^&]*/, 'object=25.00000000-0000-4000-8000-000000000001'); return true; })()");
    await atObject.waitFor(`document.querySelector('main .object-head h2')?.firstChild?.textContent === 'Synthetic Order'`, 'Synthetic Order in the report');
    for (const page of [report, atObject, panel]) expect(await page.eval<string[]>('window.__csp')).toEqual([]);
  });

  it('Clear cache lets go of the snapshot: shown as not loaded, chosen again it is downloaded again', async () => {
    // The report tabs came to the front: the panel's tab again, for real clicks.
    await panel.activate();
    await panel.click('.clear-cache');
    await panel.waitFor("document.querySelector('.cache-info')?.textContent === 'Cache: empty'", 'the cache emptied');
    await panel.waitFor("!document.querySelector('.changes-app')", 'the comparison gone');
    expect(await text('.baseline-button')).toBe('Main › 1.0 — not loaded');
    const before = exports().length;
    // The same snapshot again (the F5 finding: it was a no-op, the worker still held it).
    await openChooser();
    await panel.click('.chooser .choice', '1.0');
    await summaryShown();
    expect(exports().length).toBe(before + 1);
    expect(await text('.baseline-button')).toBe('Main › 1.0');
    // The list stays open, the group too.
    expect(await panel.eval<boolean>(visible('.chooser'))).toBe(true);
    expect(await panel.eval<boolean>("document.querySelector('.chooser .track').open")).toBe(true);
    // Chosen again with the keyboard: compared again, from the cache (no download).
    await panel.eval("document.querySelector('.chooser .choice[aria-pressed=\"true\"]').focus(), true");
    await panel.press('Enter');
    await panel.waitFor("document.querySelector('.changes-info')?.textContent.includes('from the cache')", 'compared from the cache');
    expect(exports().length).toBe(before + 1);
  });

  it('a track group head only opens and closes the group', async () => {
    const requests = baw.requests.length;
    const chosen = await text('.baseline-button');
    const feature = "[...document.querySelectorAll('.chooser .track')].find((t) => t.querySelector('summary').firstChild.textContent === 'Feature')";
    expect(await panel.eval<boolean>(`${feature}.open`)).toBe(false);
    await panel.click('.chooser .track summary', 'Feature');
    await panel.waitFor(`${feature}.open`, 'the group opened');
    await panel.click('.chooser .track summary', 'Feature');
    await panel.waitFor(`!${feature}.open`, 'the group closed');
    expect(baw.requests.length).toBe(requests);
    expect(await text('.baseline-button')).toBe(chosen);
  });

  it('Compare loads the chosen snapshot again after Clear cache, downloading it', async () => {
    await panel.click('.clear-cache');
    await panel.waitFor("document.querySelector('.baseline-button')?.textContent === 'Main › 1.0 — not loaded'", 'not loaded');
    const before = exports().length;
    await panel.click('.reload-baseline');
    await summaryShown();
    expect(exports().length).toBe(before + 1);
    // The panel opened again: the remembered choice runs from the cache. The Designer tab is the web tab used last.
    await designer.activate();
    await panel.activate();
    await panel.navigate(`chrome-extension://${id}/panel.html`);
    await panel.waitFor("document.querySelector('.source .meta')?.textContent.startsWith('Downloaded')", 'the download');
    await panel.click('#tab-changes');
    await summaryShown();
    expect(await text('.baseline-button')).toBe('Main › 1.0');
    expect(exports().length).toBe(before + 1);
  });


  it('sent no request but to the fake BAW and logged no error', () => {
    const outside = requests.filter((u) => !u.startsWith(baw.origin) && !u.startsWith(`chrome-extension://${id}/`) && u !== 'about:blank');
    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  });
});
