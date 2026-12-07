// The report in headless Chrome, opened from a file (file://) with its real
// Content Security Policy and bpmn-js: no console error, no CSP violation,
// no request but the file itself; the object list (click and keyboard), a
// diagram with its marks, a click on an element and the side panel, a code
// diff with a fold, opening a called object and a sub-process (breadcrumb),
// Side by side, deep links (opened fresh and by editing the hash), and a
// hostile object name shown as text.
//
// The reports are written to the OS temp folder. Skipped where Chrome is not
// found; LANESCOPE_CHROME names the Chrome (or Edge) binary.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRICE_SERVICE_ID, SCORE_SERVICE_ID, syntheticPair } from 'twx-diff/testing';
import { buildReportData, renderReportHtml, type ReportData } from '../../src/index';
import { loadReportAssets } from '../../src/node';
import { BPD_ID, CHECK_STOCK_ID, HOSTILE_NAME, subProcessPair } from '../pairs';
import { Browser, type Page } from './cdp';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROME = '/usr/bin/google-chrome';
const CHROME = process.env.LANESCOPE_CHROME ?? [MAC_CHROME, LINUX_CHROME].find((p) => existsSync(p));

/** Installed before the page's own script: CSP violations and alerts are counted. */
const WATCH = `window.__csp = []; window.__alerts = 0;
document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
window.alert = () => { window.__alerts++; };`;

describe.skipIf(!CHROME)('the report in headless Chrome', { timeout: 60_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'twx-diff-report-browser-'));
  let browser: Browser;
  let page: Page;
  let synthetic: ReportData;
  let sub: ReportData;
  const urls = { synthetic: '', sub: '' };
  const errors: string[] = [];
  const requests: string[] = [];

  /** The diagram id of an element of an object's level, by its id in the export. */
  const diagramId = (data: ReportData, key: string, twxId: string, side: 'head' | 'base' = 'head') => {
    for (const l of data.objects.find((o) => o.key === key)!.diagrams![side]!.levels) {
      const hit = Object.entries(l.elements).find(([, e]) => e.twxId === twxId);
      if (hit) return hit[0];
    }
    throw new Error(`no ${twxId}`);
  };
  const text = (selector: string) => page.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
  const count = (selector: string) => page.eval<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  const marked = (side: 'head' | 'base') => count(`[data-side="${side}"] .ls-diff-added, [data-side="${side}"] .ls-diff-changed, [data-side="${side}"] .ls-diff-removed, [data-side="${side}"] .ls-diff-inside`);
  const shown = async (name: string) => page.waitFor(`document.querySelector('main .object-head h2')?.firstChild?.textContent === ${JSON.stringify(name)}`, `object ${name}`);
  const open = async (url: string) => {
    await page.navigate('about:blank');
    await page.navigate(url);
    await page.waitFor("document.querySelector('.object-item') && document.querySelector('main .object-head')", 'the report');
  };

  beforeAll(async () => {
    const assets = await loadReportAssets();
    const now = new Date('2026-12-06T10:00:00Z');
    const pair = await syntheticPair();
    synthetic = await buildReportData(pair.base, pair.head, { now });
    const s = await subProcessPair();
    sub = await buildReportData(s.base, s.head, { now });
    writeFileSync(path.join(dir, 'synthetic.html'), renderReportHtml(synthetic, assets));
    writeFileSync(path.join(dir, 'sub.html'), renderReportHtml(sub, assets));
    urls.synthetic = pathToFileURL(path.join(dir, 'synthetic.html')).href;
    urls.sub = pathToFileURL(path.join(dir, 'sub.html')).href;

    browser = Browser.launch(CHROME!, path.join(dir, 'profile'));
    browser.onEvent((e) => {
      const p = e.params as Record<string, unknown> | undefined;
      if (e.method === 'Runtime.exceptionThrown') errors.push(`exception: ${JSON.stringify(p?.exceptionDetails)}`);
      if (e.method === 'Runtime.consoleAPICalled' && (p?.type === 'error' || p?.type === 'warning' || p?.type === 'assert')) errors.push(`console.${String(p.type)}: ${JSON.stringify(p.args)}`);
      if (e.method === 'Log.entryAdded') {
        const entry = p?.entry as { level: string; text: string; url?: string };
        // Chrome logs the favicon it looks for next to a file: not the page's request.
        if ((entry.level === 'error' || entry.level === 'warning') && !entry.url?.endsWith('/favicon.ico')) errors.push(`log: ${entry.text}`);
      }
      if (e.method === 'Network.requestWillBeSent') requests.push(String((p?.request as { url: string }).url));
    });
    page = await browser.open('about:blank');
    await page.send('Log.enable');
    await page.send('Network.enable');
    await page.send('Page.enable');
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  }, 90_000);

  afterAll(async () => {
    await browser?.close();
    // Chrome may still be writing its profile as it exits: retry, and a folder left behind in the OS temp folder does not fail the test.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      console.warn(`twx-diff-report browser test: could not remove ${dir}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Chrome's exit (up to 10 s) and the retries above.
  }, 30_000);

  it('opens on the first object with its diagram and marks', async () => {
    await open(urls.synthetic);
    await shown('Synthetic Order');
    await page.waitFor(`document.querySelectorAll('[data-side="head"] .ls-diff-added').length > 0`, 'marks');
    expect(await marked('head')).toBe(6);
    expect(await page.eval<string>("document.querySelector('.object-item[aria-current=\"true\"]').dataset.key")).toBe(BPD_ID);
    // Hidden by default: the layout-only and regenerated objects.
    expect(await count('.object-item')).toBe(10);
  });

  it('selects an object from the list and shows its code diff', async () => {
    await page.click(`.object-item[data-key="${PRICE_SERVICE_ID}"]`);
    await shown('Price Order');
    await page.waitFor(`document.querySelectorAll('.sections .code-block tr.added').length > 0`, 'the code diff');
    const added = await page.eval<string[]>(`[...document.querySelectorAll('.sections .code-block tr.added td:last-child')].map((t) => t.textContent)`);
    expect(added).toEqual(['var rate = 1.25;', 'tw.local.total = tw.local.amount * rate;']);
    expect(await count('.sections .code-block tr.removed')).toBe(1);
    // Side by side code.
    await page.click('.code-mode input[value="split"]');
    await page.waitFor(`document.querySelector('.sections table.code.split')`, 'the split code view');
    await page.click('.code-mode input[value="unified"]');
    await page.waitFor(`document.querySelector('.sections table.code.unified')`, 'the unified code view');
  });

  it('shows the changes of a clicked element in the side panel, and links to it', async () => {
    await page.click(`.object-item[data-key="${BPD_ID}"]`);
    await shown('Synthetic Order');
    await page.waitFor(`document.querySelectorAll('[data-side="head"] .ls-diff-added').length === 3`, 'marks');
    const score = diagramId(synthetic, BPD_ID, 'node:score');
    await page.click(`[data-side="head"] .djs-shape[data-element-id="${score}"]`);
    await page.waitFor(`document.querySelector('aside .panel-title')?.textContent === 'Score'`, 'the panel of Score');
    expect(await text('aside')).toContain('added');
    expect(await page.eval<string>('location.hash')).toBe(`#object=${encodeURIComponent(BPD_ID)}&node=${encodeURIComponent('node:score')}`);
    expect(await count(`[data-side="head"] .djs-shape.ls-selected[data-element-id="${score}"]`)).toBe(1);
  });

  it('opens a called object from the panel, with a breadcrumb back', async () => {
    await page.click('aside .panel-actions button', 'Open Score Order');
    await shown('Score Order');
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.crumbs > *')].map((c) => c.textContent).filter((t) => t !== '›')`)).toEqual(['Synthetic Order', 'Score Order']);
    // Added: only the head.
    expect(await page.eval<boolean>(`document.querySelector('.views button[data-view="base"]').disabled`)).toBe(true);
    expect(await page.eval<string>('location.hash')).toBe(`#object=${encodeURIComponent(SCORE_SERVICE_ID)}`);
    await page.click('.crumbs button', 'Synthetic Order');
    await shown('Synthetic Order');
  });

  it('shows both sides side by side, each with its marks', async () => {
    await page.click('.views button[data-view="side"]');
    await page.waitFor(`document.querySelectorAll('.canvas-box:not([hidden])').length === 2 && document.querySelectorAll('[data-side="base"] .ls-diff-removed').length > 0`, 'side by side');
    expect(await marked('head')).toBe(6);
    expect(await marked('base')).toBe(5);
    // The colours of lanescope-core/diff-marks.css: VS Code's git decoration colours of the system's light or dark theme.
    const stroke = (sel: string) => page.eval<{ stroke: string; width: string }>(
      `(() => { const s = getComputedStyle(document.querySelector('${sel} .djs-visual > :first-child')); return { stroke: s.stroke, width: s.strokeWidth }; })()`,
    );
    const dark = await page.eval<boolean>(`matchMedia('(prefers-color-scheme: dark)').matches`);
    const colours = dark ? ['rgb(129, 184, 139)', 'rgb(226, 192, 141)', 'rgb(199, 78, 57)'] : ['rgb(88, 124, 12)', 'rgb(137, 85, 3)', 'rgb(173, 7, 7)'];
    expect(await stroke('[data-side="head"] .djs-shape.ls-diff-added')).toEqual({ stroke: colours[0], width: '3px' });
    expect(await stroke('[data-side="head"] .djs-shape.ls-diff-changed')).toEqual({ stroke: colours[1], width: '3px' });
    expect(await stroke('[data-side="base"] .djs-shape.ls-diff-removed')).toEqual({ stroke: colours[2], width: '3px' });
    expect(await page.eval<string>('location.hash')).toContain('view=side');
    // The zoom is kept together.
    const boxes = await page.eval<string[]>(`[...document.querySelectorAll('.canvas-box:not([hidden]) .viewport')].map((v) => v.getAttribute('transform'))`);
    expect(boxes[0]).toBe(boxes[1]);
    await page.click('.views button[data-view="head"]');
    await page.waitFor(`document.querySelectorAll('.canvas-box:not([hidden])').length === 1`, 'the head only');
  });

  it('moves through the list with the keyboard', async () => {
    await page.eval(`document.querySelector('.object-item[aria-current="true"]').focus()`);
    await page.press('ArrowDown');
    expect(await page.eval<string>('document.activeElement.textContent')).toContain('client-side human service');
    await page.press('ArrowDown');
    await page.press('Enter');
    await shown('Notify Customer');
    // Removed: only the base.
    expect(await page.eval<boolean>(`document.querySelector('.views button[data-view="head"]').disabled`)).toBe(true);
    expect(await page.eval<boolean>(`!document.querySelector('[data-side="base"]').closest('.canvas-box').hidden`)).toBe(true);
  });

  it('follows an edited hash', async () => {
    await page.eval(`location.hash = '#object=${encodeURIComponent(PRICE_SERVICE_ID)}'`);
    await shown('Price Order');
  });

  it('opens a sub-process with a double click, its changes marked', async () => {
    await open(urls.sub);
    await page.waitFor(`document.querySelectorAll('[data-side="head"] .ls-diff-inside').length === 1`, 'the inside mark');
    expect(await page.eval<string>(`document.querySelector('.object-item .name').textContent`)).toBe(HOSTILE_NAME);
    const check = diagramId(sub, BPD_ID, CHECK_STOCK_ID);
    await page.click(`[data-side="head"] .djs-shape[data-element-id="${check}"]`, undefined, 2);
    await page.waitFor(`document.querySelector('main').dataset.level === ${JSON.stringify(`sub:${CHECK_STOCK_ID}`)}`, 'the sub-process level');
    await page.waitFor(`document.querySelectorAll('[data-side="head"] .ls-diff-changed').length === 2`, 'the marks inside');
    expect(await page.eval<string[]>(`[...document.querySelectorAll('.crumbs > *')].map((c) => c.textContent).filter((t) => t !== '›')`)).toEqual([HOSTILE_NAME, 'Check Stock']);
  });

  it('opens a deep link on an element inside a sub-process, with its code diff folded', async () => {
    await open(`${urls.sub}#object=${encodeURIComponent(BPD_ID)}&node=${encodeURIComponent('node:count')}`);
    await page.waitFor(`document.querySelector('aside .panel-title')?.textContent === 'Count Items'`, 'the panel of Count Items');
    expect(await page.eval<string>(`document.querySelector('main').dataset.level`)).toBe(`sub:${CHECK_STOCK_ID}`);
    expect(await count('aside .code-block')).toBe(1);
    const folds = await page.eval<string[]>(`[...document.querySelectorAll('.sections .code-block tr.fold')].map((r) => r.textContent)`);
    expect(folds).toEqual(['Show 6 unchanged lines', 'Show 7 unchanged lines']);
    await page.click('.sections .code-block tr.fold button', 'Show 6 unchanged lines');
    await page.waitFor(`document.querySelectorAll('.sections .code-block tr.fold').length === 1`, 'the fold opened');
    expect(await count('.sections .code-block tbody tr')).toBe(6 + 8 + 1);
    // The location of the script leads to the element in the diagram.
    await page.click('.sections .code-block .code-head .link');
    await page.waitFor(`document.querySelector('aside .panel-title')?.textContent === 'Count Items'`, 'the element of the script');
  });

  it('logged no error, violated no CSP, ran no injected script and loaded nothing but the files', async () => {
    expect(await page.eval<string[]>('window.__csp')).toEqual([]);
    expect(await page.eval<number>('window.__alerts')).toBe(0);
    expect(await count('img')).toBe(0);
    expect(errors).toEqual([]);
    const loaded = [...new Set(requests.map((u) => u.replace(/#.*$/, '')))].filter((u) => u !== 'about:blank');
    expect(loaded.filter((u) => !u.startsWith('data:')).sort()).toEqual([urls.sub, urls.synthetic].sort());
  });
});
