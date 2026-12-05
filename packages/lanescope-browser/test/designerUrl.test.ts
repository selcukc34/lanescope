// parseDesignerUrl: Process Designer with a branch, a context root before
// /WebPD, and every page that is not.

import { describe, expect, it } from 'vitest';
import { HIDDEN_TAB_MESSAGE, otherTabMessage, parseDesignerUrl, sameTarget } from '../src/designer/designerUrl';
import { designerUrl, SYN_BRANCH_ID, UNKNOWN_BRANCH_ID } from './fakeBaw';

describe('parseDesignerUrl', () => {
  it('reads the branch and the BAW origin of a Process Designer URL', () => {
    expect(parseDesignerUrl(designerUrl('https://baw.example.test:9443', UNKNOWN_BRANCH_ID))).toEqual({
      kind: 'designer',
      target: { origin: 'https://baw.example.test:9443', base: 'https://baw.example.test:9443', containerRef: UNKNOWN_BRANCH_ID },
    });
  });

  it('keeps a context root before /WebPD as the base of the REST calls', () => {
    const r = parseDesignerUrl(designerUrl('https://cp.example.test/bas', SYN_BRANCH_ID));
    expect(r).toEqual({ kind: 'designer', target: { origin: 'https://cp.example.test', base: 'https://cp.example.test/bas', containerRef: SYN_BRANCH_ID } });
    const deep = parseDesignerUrl(designerUrl('https://cp.example.test/a/b-c', SYN_BRANCH_ID));
    expect(deep.kind === 'designer' && deep.target.base).toBe('https://cp.example.test/a/b-c');
  });

  it('ignores the other parameters and a hash', () => {
    const r = parseDesignerUrl(`https://baw.example.test/WebPD/jsp/bootstrap.jsp?locale=de&containerRef=${SYN_BRANCH_ID}#x`);
    expect(r.kind === 'designer' && r.target.containerRef).toBe(SYN_BRANCH_ID);
  });

  it('takes http too (the panel then says that only https is supported)', () => {
    const r = parseDesignerUrl(designerUrl('http://baw.example.test:9080', SYN_BRANCH_ID));
    expect(r.kind === 'designer' && r.target.origin).toBe('http://baw.example.test:9080');
  });

  it.each([
    [undefined, 'no-tab'],
    ['', 'no-tab'],
    ['chrome://extensions/', 'not-web'],
    ['file:///tmp/WebPD/jsp/bootstrap.jsp?containerRef=2063.syn', 'not-web'],
    ['not a url', 'not-web'],
    ['https://baw.example.test/WorkflowCenter/#/', 'not-designer'],
    ['https://baw.example.test/WebPD/jsp/other.jsp?containerRef=2063.syn', 'not-designer'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp.bak?containerRef=2063.syn', 'not-designer'],
    ['https://baw.example.test/a%20b/WebPD/jsp/bootstrap.jsp?containerRef=2063.syn', 'not-designer'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp', 'no-branch'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=', 'no-branch'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=2064.syn', 'no-branch'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=2063.a/../b', 'no-branch'],
    ['https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=2063.a%26b%3Dc', 'no-branch'],
  ])('%s is not a branch in Process Designer (%s)', (url, reason) => {
    expect(parseDesignerUrl(url)).toEqual({ kind: 'other', reason });
  });

  it('says what to do on another page', () => {
    expect(otherTabMessage('not-designer')).toBe('Open a process app in Process Designer to use Lanescope.');
    expect(otherTabMessage('no-branch')).toMatch(/names no branch/);
  });
});

describe('sameTarget', () => {
  it('is the same BAW and branch, whatever else the URL holds', () => {
    const a = parseDesignerUrl(designerUrl('https://baw.example.test', SYN_BRANCH_ID));
    const b = parseDesignerUrl(`https://baw.example.test/WebPD/jsp/bootstrap.jsp?containerRef=${SYN_BRANCH_ID}&locale=fr`);
    const c = parseDesignerUrl(designerUrl('https://baw.example.test', UNKNOWN_BRANCH_ID));
    const d = parseDesignerUrl(designerUrl('https://other.example.test', SYN_BRANCH_ID));
    const t = (r: ReturnType<typeof parseDesignerUrl>) => (r.kind === 'designer' ? r.target : undefined);
    expect(sameTarget(t(a), t(b))).toBe(true);
    expect(sameTarget(t(a), t(c))).toBe(false);
    expect(sameTarget(t(a), t(d))).toBe(false);
    expect(sameTarget(t(a), undefined)).toBe(false);
  });
});

describe('parseDesignerUrl: a URL the browser hides', () => {
  it('is "hidden" (no "tabs" permission), and the panel asks for a click on the toolbar button', () => {
    expect(parseDesignerUrl({ hidden: true })).toEqual({ kind: 'other', reason: 'hidden' });
    expect(otherTabMessage('hidden')).toBe(HIDDEN_TAB_MESSAGE);
    expect(parseDesignerUrl(undefined)).toEqual({ kind: 'other', reason: 'no-tab' });
  });
});
