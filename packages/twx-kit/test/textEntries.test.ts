// listTextEntries: every text file of an archive with its path, nested zips
// read in place up to a depth, binary files skipped, the zip limits over the
// whole tree. All archives are built here by hand.

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { syntheticTwxBytes } from '../src/testing/syntheticTwx';
import { listTextEntries, looksBinary, readTextEntries, type TextEntrySkip } from '../src/textEntries';
import { ZipLimitError } from '../src/zip';

async function zipOf(files: Record<string, string | Uint8Array>, compression: 'STORE' | 'DEFLATE' = 'DEFLATE'): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return zip.generateAsync({ type: 'uint8array', compression });
}

describe('listTextEntries', () => {
  it('lists the text files of an archive with their paths, in name order', async () => {
    const data = await zipOf({ 'objects/b.xml': '<b/>', 'META-INF/package.xml': '<p/>', 'objects/a.xml': '<a>é</a>' });
    const { entries, nestedZips, skipped, totalBytes } = await readTextEntries(data);
    expect(entries.map((e) => [e.path, e.text, e.depth])).toEqual([
      ['META-INF/package.xml', '<p/>', 0],
      ['objects/a.xml', '<a>é</a>', 0],
      ['objects/b.xml', '<b/>', 0],
    ]);
    expect(totalBytes).toBe(4 + 9 + 4);
    expect(nestedZips).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it('reads nested zips in place, with "!/" paths, recursively', async () => {
    const inner = await zipOf({ 'objects/1.x.xml': '<inner/>' });
    const middle = await zipOf({ 'META-INF/package.xml': '<tk/>', 'toolkits/inner.zip': inner });
    const data = await zipOf({ 'a.xml': '<a/>', 'toolkits/middle.zip': middle, 'z.md': '# z' });
    const { entries, nestedZips } = await readTextEntries(data);
    expect(entries.map((e) => [e.path, e.depth])).toEqual([
      ['a.xml', 0],
      ['toolkits/middle.zip!/META-INF/package.xml', 1],
      ['toolkits/middle.zip!/toolkits/inner.zip!/objects/1.x.xml', 2],
      ['z.md', 0],
    ]);
    expect(nestedZips).toEqual(['toolkits/middle.zip', 'toolkits/middle.zip!/toolkits/inner.zip']);
  });

  it('reads the packed toolkit of the synthetic export', async () => {
    const tk = await zipOf({ 'META-INF/package.xml': '<package><target><project name="Toolkit"/></target></package>' });
    const zip = await JSZip.loadAsync(await syntheticTwxBytes());
    zip.file('toolkits/tk.zip', tk);
    const { entries, nestedZips } = await readTextEntries(await zip.generateAsync({ type: 'uint8array' }));
    expect(nestedZips).toEqual(['toolkits/tk.zip']);
    expect(entries.some((e) => e.path === 'META-INF/package.xml')).toBe(true);
    expect(entries.some((e) => e.path.startsWith('objects/25.'))).toBe(true);
    expect(entries.find((e) => e.path === 'toolkits/tk.zip!/META-INF/package.xml')?.text).toContain('Toolkit');
  });

  it('skips zips deeper than maxDepth', async () => {
    const level3 = await zipOf({ 'deep.xml': '<deep/>' });
    const level2 = await zipOf({ 'l3.zip': level3, 'two.xml': '<two/>' });
    const level1 = await zipOf({ 'l2.zip': level2 });
    const data = await zipOf({ 'l1.zip': level1 });
    const skipped: TextEntrySkip[] = [];
    const entries = [];
    for await (const e of listTextEntries(data, { limits: { maxDepth: 2 }, onSkip: (s) => skipped.push(s) })) entries.push(e.path);
    expect(entries).toEqual(['l1.zip!/l2.zip!/two.xml']);
    expect(skipped).toEqual([{ path: 'l1.zip!/l2.zip!/l3.zip', reason: 'too-deep' }]);
    const none = await readTextEntries(data, { limits: { maxDepth: 0 } });
    expect(none.entries).toEqual([]);
    expect(none.skipped).toEqual([{ path: 'l1.zip', reason: 'too-deep' }]);
  });

  it('skips binary files by extension (not inflated) and by a NUL byte', async () => {
    const data = await zipOf({
      'image.png': 'not inflated',
      'lib/x.JAR': 'not inflated',
      'files/blob': new Uint8Array([0x3c, 0x00, 0x3e]),
      'ok.txt': 'plain',
    });
    const { entries, skipped } = await readTextEntries(data);
    expect(entries.map((e) => e.path)).toEqual(['ok.txt']);
    expect(skipped).toEqual([
      { path: 'files/blob', reason: 'binary' },
      { path: 'image.png', reason: 'binary' },
      { path: 'lib/x.JAR', reason: 'binary' },
    ]);
    expect(looksBinary(new Uint8Array([0x41, 0x42]))).toBe(false);
  });

  it('skips a nested zip that is not a zip, and unsafe names', async () => {
    const zip = new JSZip();
    zip.file('toolkits/broken.zip', 'this is not a zip');
    zip.file('../evil.xml', '<evil/>');
    zip.file('good.xml', '<good/>');
    const { entries, skipped } = await readTextEntries(await zip.generateAsync({ type: 'uint8array' }));
    expect(entries.map((e) => e.path)).toEqual(['good.xml']);
    expect(skipped).toContainEqual({ path: 'toolkits/broken.zip', reason: 'unreadable-zip' });
    expect(skipped.some((s) => s.reason === 'unsafe-name' && s.path.includes('evil.xml'))).toBe(true);
  });

  it('leaves out macOS metadata entries and directories', async () => {
    const zip = new JSZip();
    zip.folder('objects');
    zip.file('__MACOSX/objects/._a.xml', 'x');
    zip.file('objects/._b.xml', 'x');
    zip.file('objects/a.xml', '<a/>');
    const { entries, skipped } = await readTextEntries(await zip.generateAsync({ type: 'uint8array' }));
    expect(entries.map((e) => e.path)).toEqual(['objects/a.xml']);
    expect(skipped).toEqual([]);
  });

  it('is lazy: the first entry comes before later ones are inflated', async () => {
    const data = await zipOf({ 'a.xml': '<a/>', 'b.xml': 'x'.repeat(1000) });
    const it = listTextEntries(data, { limits: { maxEntryBytes: 100 } });
    const first = await it.next();
    expect(first.value?.path).toBe('a.xml');
    await expect(it.next()).rejects.toThrow(ZipLimitError);
  });

  describe('limits', () => {
    it('stops at an entry larger than maxEntryBytes, a nested zip included', async () => {
      await expect(readTextEntries(await zipOf({ 'big.xml': 'x'.repeat(2000) }), { limits: { maxEntryBytes: 1000 } })).rejects.toThrow(/larger than 1000 bytes/);
      const inner = await zipOf({ 'a.xml': 'x'.repeat(5000) }, 'STORE');
      await expect(readTextEntries(await zipOf({ 'tk.zip': inner }), { limits: { maxEntryBytes: 1000 } })).rejects.toThrow(ZipLimitError);
    });

    it('counts the uncompressed bytes over the whole tree', async () => {
      const inner = await zipOf({ 'a.xml': 'a'.repeat(600) });
      const data = await zipOf({ 'b.xml': 'b'.repeat(600), 'tk.zip': inner });
      await expect(readTextEntries(data, { limits: { maxTotalUncompressedBytes: 1000 } })).rejects.toThrow(/larger than 1000 bytes/);
      await expect(readTextEntries(data, { limits: { maxTotalUncompressedBytes: 5000 } })).resolves.toMatchObject({ totalBytes: 1200 });
    });

    it('counts the entries over the whole tree', async () => {
      const inner = await zipOf({ 'a.xml': '<a/>', 'b.xml': '<b/>', 'c.xml': '<c/>' });
      const data = await zipOf({ 'x.xml': '<x/>', 'tk.zip': inner });
      await expect(readTextEntries(data, { limits: { maxEntries: 4 } })).rejects.toThrow(/more than 4 entries/);
      await expect(readTextEntries(data, { limits: { maxEntries: 5 } })).resolves.toMatchObject({ nestedZips: ['tk.zip'] });
      await expect(readTextEntries(await zipOf({ 'a.xml': '1', 'b.xml': '2' }), { limits: { maxEntries: 1 } })).rejects.toThrow(ZipLimitError);
    });

    it('rejects a zip bomb before inflating it (declared sizes)', async () => {
      const data = await zipOf({ 'bomb.xml': '0'.repeat(200_000) });
      await expect(readTextEntries(data, { limits: { maxTotalUncompressedBytes: 100_000 } })).rejects.toThrow(/larger than 100000 bytes/);
    });

    it('rejects bytes that are not a zip', async () => {
      await expect(readTextEntries(new TextEncoder().encode('not a zip'))).rejects.toThrow();
    });
  });
});
