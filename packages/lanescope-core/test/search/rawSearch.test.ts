// Raw XML search over hand-written texts: case, whole word, line numbers
// (CRLF and CR too), several matches in a line, cut lines, the match limit
// and Unicode.

import { describe, expect, it } from 'vitest';
import { decodeEntities, foldText, rawOffset, lineStartsOf, MAX_RAW_MATCHES, RAW_LINE_WIDTH, RawCorpus, rawMatchesSummary, rawTruncatedNote, searchRaw, type RawLineHit } from '../../src/search/rawSearch';
import { foldCase } from '../../src/search/search';

const ANY = { matchCase: false, wholeWord: false };
const corpus = (files: Record<string, string>) => new RawCorpus(Object.entries(files).map(([path, text]) => ({ path, text })));
/** A row as "line:column [match] text". */
const row = (h: RawLineHit) => `${h.line}:${h.column} ${h.parts.map((p, i) => (i % 2 === 1 ? `[${p}]` : p)).join('')}`;

describe('searchRaw', () => {
  it('finds a query case-insensitively, by file and line', () => {
    const c = corpus({
      'objects/a.xml': '<process name="Order">\n  <step name="ship order"/>\n</process>',
      'objects/b.xml': '<none/>',
      'objects/c.xml': 'ORDER',
    });
    const r = searchRaw(c, ' order ', ANY);
    expect(r.query).toBe('order');
    expect(r.files.map((f) => [f.path, f.hitCount])).toEqual([['objects/a.xml', 2], ['objects/c.xml', 1]]);
    expect(r.files[0].lines.map(row)).toEqual(['1:15 <process name="[Order]">', '2:19 <step name="ship [order]"/>']);
    expect(r.files[1].lines.map(row)).toEqual(['1:0 [ORDER]']);
    expect(r).toMatchObject({ shown: 3, truncated: false, searchedFiles: 3, tooShort: false });
    expect(rawMatchesSummary(r)).toBe('3 matches in 2 files');
    expect(rawTruncatedNote(r)).toBeUndefined();
  });

  it('matches case when asked', () => {
    const c = corpus({ 'a.xml': 'Order order ORDER' });
    expect(searchRaw(c, 'Order', { matchCase: true, wholeWord: false }).shown).toBe(1);
    expect(searchRaw(c, 'Order', ANY).shown).toBe(3);
  });

  it('matches whole words only when asked, without a regular expression', () => {
    const c = corpus({ 'a.xml': 'order orders reorder order_id order.id (order) sipariş_order' });
    const r = searchRaw(c, 'order', { matchCase: false, wholeWord: true });
    expect(r.shown).toBe(3);
    expect(r.files[0].lines[0].parts.filter((_, i) => i % 2 === 1)).toEqual(['order', 'order', 'order']);
    // Unicode letters count as word characters.
    expect(searchRaw(corpus({ 'a.xml': 'çorder orderş order' }), 'order', { matchCase: false, wholeWord: true }).shown).toBe(1);
  });

  it('counts lines over LF, CRLF and CR line breaks, as the editor does', () => {
    const c = corpus({ 'a.xml': 'one\r\ntwo hit\r\n\r\nthree hit\rfour hit\nfive' });
    expect(searchRaw(c, 'hit', ANY).files[0].lines.map((h) => [h.line, h.column])).toEqual([[2, 4], [4, 6], [5, 5]]);
    expect(lineStartsOf('a\r\nb\rc\nd')).toEqual([0, 3, 5, 7]);
    // A line break inside a match does not end the row's text early.
    expect(searchRaw(corpus({ 'a.xml': 'x hit\r\n' }), 'hit', ANY).files[0].lines[0].parts).toEqual(['x ', 'hit', '']);
  });

  it('puts several matches of a line in one row', () => {
    const r = searchRaw(corpus({ 'a.xml': 'ab ab ab\nab' }), 'ab', ANY);
    expect(r.files[0].hitCount).toBe(4);
    expect(r.files[0].lines.map(row)).toEqual(['1:0 [ab] [ab] [ab]', '2:0 [ab]']);
    expect(r.files[0].lines[0].matches).toBe(3);
  });

  it('does not show indentation, and cuts long lines around the first match', () => {
    const indented = searchRaw(corpus({ 'a.xml': '\t    <x>needle</x>' }), 'needle', ANY).files[0].lines[0];
    expect(indented.column).toBe(8);
    expect(indented.parts).toEqual(['<x>', 'needle', '</x>']);

    const long = `${'a'.repeat(500)}needle${'b'.repeat(500)}`;
    const hit = searchRaw(corpus({ 'a.xml': long }), 'needle', ANY).files[0].lines[0];
    expect(hit.column).toBe(500);
    expect(hit.parts[0]).toBe(`…${'a'.repeat(50)}`);
    expect(hit.parts[1]).toBe('needle');
    expect(hit.parts[2].endsWith('…')).toBe(true);
    expect(hit.parts.join('').length).toBeLessThanOrEqual(RAW_LINE_WIDTH + 2);

    // A match near the end of a long line shows the end of the line.
    const end = searchRaw(corpus({ 'a.xml': `${'a'.repeat(500)}needle` }), 'needle', ANY).files[0].lines[0];
    expect(end.parts[2]).toBe('');
    expect(end.parts[0].startsWith('…')).toBe(true);
    // A second match past the shown part is counted, not marked.
    const far = searchRaw(corpus({ 'a.xml': `needle${'x'.repeat(400)}needle` }), 'needle', ANY).files[0].lines[0];
    expect(far.matches).toBe(2);
    expect(far.parts.length).toBe(3);
  });

  it('stops at the match limit and says so', () => {
    const c = corpus({ 'a.xml': 'hit\n'.repeat(5), 'b.xml': 'hit hit', 'c.xml': 'hit' });
    const r = searchRaw(c, 'hit', ANY, 6);
    expect(r.shown).toBe(6);
    expect(r.truncated).toBe(true);
    expect(r.files.map((f) => [f.path, f.hitCount])).toEqual([['a.xml', 5], ['b.xml', 1]]);
    expect(r.searchedFiles).toBe(2);
    expect(rawTruncatedNote(r)).toBe(`Showing first ${MAX_RAW_MATCHES} matches (results truncated)`);
    expect(searchRaw(corpus({ 'a.xml': 'hit hit' }), 'hit', ANY, 2).truncated).toBe(false);
  });

  it('folds Turkish and other non-ASCII letters without moving offsets', () => {
    const c = corpus({ 'a.xml': 'İSTANBUL\nıspanak ŞEHİR\nstraße' });
    expect(searchRaw(c, 'istanbul', ANY).files[0].lines.map(row)).toEqual(['1:0 [İSTANBUL]']);
    expect(searchRaw(c, 'ISPANAK', ANY).files[0].lines.map(row)).toEqual(['2:0 [ıspanak] ŞEHİR']);
    expect(searchRaw(c, 'şehir', ANY).files[0].lines.map((h) => h.column)).toEqual([8]);
    expect(searchRaw(c, 'STRASSE', ANY).shown).toBe(0);
    // Surrogate pairs keep their place.
    expect(searchRaw(corpus({ 'a.xml': '😀 Ab' }), 'ab', ANY).files[0].lines[0].column).toBe(3);
  });

  it('folds text as foldCase does, also where lower case is longer', () => {
    for (const t of ['ASCII Only', 'İSTANBUL ıI', 'ŞEHİR straße ΣΑΣ', 'mixed İ and ǅ']) expect(foldText(t)).toBe(foldCase(t));
  });

  it('treats the query as plain text, never as a pattern', () => {
    const c = corpus({ 'a.xml': 'a.*b (x+)+$ a.*b' });
    expect(searchRaw(c, '.*', ANY).shown).toBe(2);
    expect(searchRaw(c, '(x+)+$', ANY).shown).toBe(1);
  });

  it('searches nothing for a query shorter than two characters', () => {
    const r = searchRaw(corpus({ 'a.xml': 'aaa' }), ' a ', ANY);
    expect(r).toMatchObject({ tooShort: true, files: [], names: [], shown: 0, searchedFiles: 0 });
  });

  it('finds entries by path', () => {
    const c = corpus({ 'x.zip!/a.xml': 'a' });
    expect(c.find('x.zip!/a.xml')?.text).toBe('a');
    expect(c.find('a.xml')).toBeUndefined();
  });
});

describe('searchRaw: XML entities', () => {
  it('finds a query written plainly in text written with entities; the selection is where it is in the file', () => {
    const text = '<c>tw.local.weight &lt;= 10 &amp;&amp; x</c>\n<d attr="say &quot;hi&quot;"/>';
    const r = searchRaw(corpus({ 'a.xml': text }), 'weight <= 10', ANY);
    const hit = r.files[0].lines[0];
    expect(hit.parts).toEqual(['<c>tw.local.', 'weight <= 10', ' && x</c>']);
    expect([hit.line, hit.column, hit.length]).toEqual([1, 12, 15]);
    expect(text.slice(hit.column, hit.column + hit.length)).toBe('weight &lt;= 10');
    const quote = searchRaw(corpus({ 'a.xml': text }), '"hi"', ANY).files[0].lines[0];
    expect([quote.line, quote.parts[1]]).toEqual([2, '"hi"']);
  });

  it('finds an entity as written too', () => {
    const r = searchRaw(corpus({ 'a.xml': 'a &lt; b\nc < d' }), '&lt;', ANY);
    expect(r.files[0].lines.map(row)).toEqual(['1:2 a [&lt;] b']);
    // Typed plainly, it is found decoded and as written alike.
    expect(searchRaw(corpus({ 'a.xml': 'a &lt; b\nc < b' }), '< b', ANY).files[0].lines.map(row)).toEqual(['1:2 a [< b]', '2:2 c [< b]']);
  });

  it('keeps line numbers: line breaks written as entities are not decoded', () => {
    const text = 'one&#10;two needle\nthree &#x41;needle';
    const r = searchRaw(corpus({ 'a.xml': text }), 'needle', ANY);
    expect(r.files[0].lines.map((h) => [h.line, h.column])).toEqual([[1, 12], [2, 12]]);
    expect(r.files[0].lines[1].parts).toEqual(['three A', 'needle', '']);
    expect(decodeEntities('a &#10; &#13; &#0; &bogus; &#xZZ; &lt')).toBeUndefined();
    expect(decodeEntities('&#x1F600;&#65;')?.text).toBe('😀A');
  });

  it('maps decoded offsets back to the file, after entities that decode to two units too', () => {
    const text = 'x&#x1F600;Ab &amp; cd';
    const decoded = decodeEntities(text)!;
    expect(decoded.text).toBe('x😀Ab & cd');
    expect([0, 1, 2, 3, 6, 7, 8, 10].map((o) => rawOffset(decoded, o))).toEqual([0, 1, 1, 10, 13, 18, 19, 21]);
    const hit = searchRaw(corpus({ 'a.xml': text }), 'Ab & c', ANY).files[0].lines[0];
    expect(text.slice(hit.column, hit.column + hit.length)).toBe('Ab &amp; c');
  });

  it('finds the same without keeping the decoded text (cacheDecodedText: false)', () => {
    const files = { 'a.xml': '<c>tw.local.weight &lt;= 10 &amp;&amp; Order</c>\n<d attr="say &quot;hi&quot;"/>', 'b.xml': 'plain order\nORDER' };
    const entries = Object.entries(files).map(([path, text]) => ({ path, text }));
    const kept = new RawCorpus(entries);
    const lean = new RawCorpus(entries, undefined, undefined, { cacheDecodedText: false });
    for (const [query, options] of [['weight <= 10', ANY], ['"hi"', ANY], ['Order', { matchCase: true, wholeWord: false }], ['order', { matchCase: false, wholeWord: true }], ['&amp;', ANY]] as const) {
      // Twice: the second search runs on what the first one kept.
      for (let i = 0; i < 2; i++) expect(searchRaw(lean, query, options)).toEqual(searchRaw(kept, query, options));
    }
  });
});

describe('searchRaw: finding where a variable is used', () => {
  const c = new RawCorpus([
    { path: 'objects/1.a.xml', title: 'Approve Order', kind: 'Service flow', text: '<script>tw.local.order.items = [];</script>\n<mapping>tw.local.orderId</mapping>' },
    { path: 'objects/25.b.xml', title: 'Order Process', kind: 'Process', text: '<condition>tw.local.order != null &amp;&amp; tw.local.order.total &gt; 0</condition>\n<binding>tw.local.order.customer</binding>\n<variable name="order"/>' },
  ]);

  it('Whole word: "order" finds tw.local.order.items ("." ends a word), not orderId', () => {
    const r = searchRaw(c, 'order', { matchCase: false, wholeWord: true });
    expect(r.files.map((f) => [f.path, f.hitCount])).toEqual([['objects/1.a.xml', 1], ['objects/25.b.xml', 4]]);
    expect(r.files[0].lines.map(row)).toEqual(['1:17 <script>tw.local.[order].items = [];</script>']);
    expect(r.files[1].lines.map((h) => h.line)).toEqual([1, 2, 3]);
    expect(r.files[1].lines[0].parts.join('')).toContain('!= null && tw.local.');
  });

  it('"tw.local.order" with Whole word leaves out tw.local.orderId', () => {
    expect(searchRaw(c, 'tw.local.order', { matchCase: false, wholeWord: true }).shown).toBe(4);
    expect(searchRaw(c, 'tw.local.order', ANY).shown).toBe(5);
  });

  it('carries the object name and kind of each file to its result', () => {
    const f = searchRaw(c, 'orderId', ANY).files[0];
    expect(f).toMatchObject({ path: 'objects/1.a.xml', title: 'Approve Order', kind: 'Service flow' });
  });
});

describe('searchRaw: file names', () => {
  const c = new RawCorpus(
    [{ path: 'files/61.x/petstore-swagger.json', title: 'petstore-swagger.json', kind: 'Managed file', text: '{"openapi": "3.0.0"}' }],
    [
      { path: 'files/61.x/petstore-swagger.json', title: 'petstore-swagger.json', kind: 'Managed file', text: true },
      { path: 'files/61.y/logo.png', title: 'Company Logo', kind: 'Managed file', text: false },
      { path: 'objects/1.z.xml', title: 'Swagger Client', kind: 'Service', text: true },
    ],
  );

  it('lists files whose path or object name holds the query, binary ones too', () => {
    const r = searchRaw(c, 'swagger', ANY);
    expect(r.names.map((n) => [n.path, n.field, n.parts.join('|'), n.openable])).toEqual([
      ['files/61.x/petstore-swagger.json', 'path', 'files/61.x/petstore-|swagger|.json', true],
      ['objects/1.z.xml', 'title', '|Swagger| Client', true],
    ]);
    expect(searchRaw(c, 'logo', ANY).names.map((n) => [n.path, n.openable])).toEqual([['files/61.y/logo.png', false]]);
    expect(searchRaw(c, 'company', ANY).names[0]).toMatchObject({ field: 'title', kind: 'Managed file' });
    expect(rawMatchesSummary(searchRaw(c, 'openapi', ANY))).toBe('1 match in 1 file');
    expect(rawMatchesSummary(r)).toBe('2 file names');
  });

  it('applies Match case and Whole word to names', () => {
    expect(searchRaw(c, 'Swagger', { matchCase: true, wholeWord: false }).names.map((n) => n.path)).toEqual(['objects/1.z.xml']);
    expect(searchRaw(c, 'swag', { matchCase: false, wholeWord: true }).names).toEqual([]);
  });
});
