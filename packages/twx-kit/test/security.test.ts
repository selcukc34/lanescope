// Hostile input for the pure helpers: HTML to plain text leaves no markup
// and runs in linear time, and the DOCTYPE guard is not fooled. The
// end-to-end checks of the readers (zip bombs, crafted archives, what
// reaches the viewer) stay with Lanescope's security tests.

import { describe, expect, it } from 'vitest';
import { htmlToPlainText } from '../src/plainText';
import { hasDoctype } from '../src/xmlGuard';

const MB = 1024 * 1024;

describe('htmlToPlainText leaves no markup', () => {
  /** A complete tag or comment: what a browser would parse as markup. */
  const MARKUP = /<[a-z!/?][^<>]*>/i;

  it.each([
    ['event handler', '<p>a<img src=x onerror=alert(1)>b</p>', 'ab'],
    ['quoted ">" in an attribute', '<p>a<img src=x onerror="alert(1)>x">b</p>', 'ab'],
    ['single-quoted attribute', "<p>a<a href='javascript:alert(1)' title='>'>b</a></p>", 'ab'],
    ['script and style bodies', '<p>a</p><script>alert(1)</script><style>p{}</style><p>b</p>', 'a\nb'],
    ['unclosed script', '<p>a</p><script>alert(1)', 'a'],
    ['upper-case tags', '<P>a<SCRIPT>alert(1)</SCRIPT>b</P>', 'ab'],
    ['comment holding a script', '<p>a<!-- <script>alert(1)</script> -->b</p>', 'ab'],
    ['nested tag names', '<p>a<scr<script>ipt>alert(1)</script>b</p>', 'a<scrb'],
    ['iframe with srcdoc', '<div>a<iframe srcdoc="<script>alert(1)</script>"></iframe>b</div>', 'ab'],
    ['svg', '<p>a<svg onload=alert(1)><circle/></svg>b</p>', 'ab'],
    ['processing instruction and doctype', '<!DOCTYPE html><?xml-stylesheet href="x"?><p>ab</p>', 'ab'],
  ])('%s', (_name, html, text) => {
    const out = htmlToPlainText(html);
    expect(out).toBe(text);
    expect(out).not.toMatch(MARKUP);
  });

  it('keeps text the author escaped as text: it is shown with textContent, never parsed', () => {
    // "&lt;b&gt;" is what an author typed to show "<b>": the result is a plain string.
    expect(htmlToPlainText('<p>use &lt;b&gt; for bold</p>')).toBe('use <b> for bold');
  });
});

describe('htmlToPlainText runs in linear time on hostile input', () => {
  const SIZE = 2 * MB;
  it.each([
    ['unclosed script tags', '<script>'],
    ['closed script blocks', '<script>a</script>b'],
    ['tags without ">"', '<a'],
    ['unclosed quotes', '<a "'],
    ['unclosed declarations', '<!x'],
    ['unclosed comments', '<!--'],
    ['entity-like runs', '&aaaaaaaaaaaaaaaaaaaa'],
    ['list items without ">"', '<li'],
  ])('%s', (_name, unit) => {
    const input = `<p>x</p>${unit.repeat(Math.ceil(SIZE / unit.length))}`;
    const start = performance.now();
    htmlToPlainText(input);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe('DOCTYPE detection', () => {
  it('finds a DOCTYPE in any case and after a declaration or comment', () => {
    expect(hasDoctype('<?xml version="1.0"?><!-- x --><!doctype r><r/>')).toBe(true);
    expect(hasDoctype('<r/><!DocType r>')).toBe(true);
  });

  it('does not stop at a CDATA section that hides the end of another', () => {
    expect(hasDoctype('<r><![CDATA[ x ]]></r><!DOCTYPE r [<!ENTITY a "b">]>')).toBe(true);
  });
});
