// Character references: decoded once, in text and attribute values, as BAW
// writes them (a CR in script text is &#xD;); CDATA left alone. The
// synthetic export's `characterReferences` option carries the form.

import { describe, expect, it } from 'vitest';
import { docText } from '../src/core';
import { ADDRESS_CONDITION_TEXT, ADDRESS_SCRIPT_TEXT, ADDRESS_SERVICE_ID, syntheticTwx } from '../src/testing/syntheticTwx';
import { decodeReferences, parseXml } from '../src/xml';
import type { TwxService } from '../src/model';

describe('decodeReferences', () => {
  it('decodes decimal and hexadecimal character references', () => {
    expect(decodeReferences('a&#13;b&#xD;c&#xd;d&#10;e&#9;f')).toBe('a\rb\rc\rd\ne\tf');
    expect(decodeReferences('&#226;&#xE2;&#x1F600;')).toBe('ââ😀');
  });

  it('decodes the five XML entities', () => {
    expect(decodeReferences('&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos;')).toBe('<a> & "b" \'c\'');
  });

  it('decodes once: escaped references and entities stay text', () => {
    expect(decodeReferences('&amp;amp;')).toBe('&amp;');
    expect(decodeReferences('&amp;#13;')).toBe('&#13;');
    expect(decodeReferences('&#38;#13;')).toBe('&#13;');
    expect(decodeReferences('&#38;amp;')).toBe('&amp;');
    expect(decodeReferences('&amp;lt;')).toBe('&lt;');
  });

  it('leaves names XML does not define and code points it does not allow as written', () => {
    for (const text of ['&nbsp;', '&copy;', '&#0;', '&#xD800;', '&#x110000;', '&#;', '&#x;', '& b', 'a&b']) expect(decodeReferences(text)).toBe(text);
  });
});

describe('parseXml', () => {
  it('decodes references in text and attribute values, not in CDATA', () => {
    const root = parseXml('<a k="v&#xD;&amp;amp;">x&#xD;\ny&amp;#13;<![CDATA[c&#13;&amp;]]></a>');
    expect(root.attrs.k).toBe('v\r&amp;');
    expect(root.text).toBe('x\r\ny&#13;c&#13;&amp;');
  });

  it('still normalises a raw CR LF to LF (only a written CR survives)', () => {
    expect(parseXml('<a>x\r\ny&#xD;\nz</a>').text).toBe('x\ny\r\nz');
  });
});

describe('the synthetic export with characterReferences', () => {
  it('reads script text, conditions and documentation with CRs, and escaped text once decoded', async () => {
    const twx = await syntheticTwx({ characterReferences: true });
    const service = (await twx.readObject(ADDRESS_SERVICE_ID)) as TwxService;
    const join = service.nodes.find((n) => n.name === 'Join Lines') as TwxService['nodes'][number] & { script?: { text: string }; documentation?: string };
    expect(join.script?.text).toBe(ADDRESS_SCRIPT_TEXT);
    expect(join.script?.text).toContain('"&#13; and &amp; stay as text"');
    expect(service.flows.find((f) => f.condition)?.condition?.text).toBe(ADDRESS_CONDITION_TEXT);
    expect(join.documentation).toBe('Joins the parts.\r\nThen notes.');
    expect(service.description).toBe('Joins an address.\r\nSecond line.');
    expect(twx.issues).toEqual([]);
  });

  it('docText gives LF line ends', () => {
    expect(docText('Joins an address.\r\nSecond line.\rThird.')).toBe('Joins an address.\nSecond line.\nThird.');
  });
});
