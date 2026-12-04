// twx-kit/core, the Node-free entry: openTwx over bytes, the same classes and
// helpers as the package root and its subpaths, and the root and
// twx-kit/archive unchanged (a path still opens; readTwxFile still exported).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as archive from '../src/archive';
import * as core from '../src/core';
import * as root from '../src';
import * as packageXml from '../src/packageXml';
import * as text from '../src/text';
import * as textEntries from '../src/textEntries';
import { BPD_ID, PRICE_SERVICE_ID, syntheticTwxBytes } from '../src/testing/syntheticTwx';
import * as xmlGuard from '../src/xmlGuard';
import * as zip from '../src/zip';

const tmp = mkdtempSync(path.join(tmpdir(), 'twx-kit-core-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('twx-kit/core', () => {
  it('opens the bytes of an export and reads its objects', async () => {
    const twx = await core.openTwx(await syntheticTwxBytes(), { path: 'synthetic.twx' });
    expect(twx).toBeInstanceOf(core.TwxFile);
    expect(twx.archive.path).toBe('synthetic.twx');
    const bpd = await twx.readObject(BPD_ID);
    expect(bpd?.kind).toBe('bpd');
    expect((await twx.readObject(PRICE_SERVICE_ID))?.kind).toBe('service');
  });

  it('exports the same classes and helpers as the package root and the subpaths', () => {
    expect(core.TwxFile).toBe(root.TwxFile);
    expect(core.TwxToolkit).toBe(root.TwxToolkit);
    expect(core.TwxReadError).toBe(root.TwxReadError);
    expect(core.TwxResolver).toBe(root.TwxResolver);
    expect(core.DEFAULT_TWX_LIMITS).toBe(root.DEFAULT_TWX_LIMITS);
    expect(core.parseRef).toBe(root.parseRef);
    expect(core.localRef).toBe(root.localRef);
    expect(core.withNotMapped).toBe(root.withNotMapped);
    expect(core.objectKindOf).toBe(root.objectKindOf);
    expect(core.readTwxArchive).toBe(archive.readTwxArchive);
    expect(core.readPackageXml).toBe(packageXml.readPackageXml);
    expect(core.docText).toBe(text.docText);
    expect(core.htmlToPlainText).toBe(text.htmlToPlainText);
    expect(core.hasDoctype).toBe(xmlGuard.hasDoctype);
    expect(core.decodeText).toBe(zip.decodeText);
    expect(core.ZipLimitError).toBe(zip.ZipLimitError);
    expect(core.listTextEntries).toBe(textEntries.listTextEntries);
    expect(core.NESTED_PATH_SEPARATOR).toBe(textEntries.NESTED_PATH_SEPARATOR);
  });

  it('has no way to read from disk', () => {
    expect('readTwxFile' in core).toBe(false);
  });
});

describe('package root and twx-kit/archive (unchanged)', () => {
  it('opens a .twx by path and by bytes', async () => {
    const bytes = await syntheticTwxBytes();
    const file = path.join(tmp, 'synthetic.twx');
    writeFileSync(file, bytes);
    const fromPath = await root.openTwx(file);
    expect(fromPath.archive.path).toBe(file);
    const fromBytes = await root.openTwx(bytes);
    expect(fromBytes.archive.path).toBe('memory.twx');
    expect(fromPath.archive.objects.map((o) => o.id)).toEqual(fromBytes.archive.objects.map((o) => o.id));
  });

  it('still exports readTwxFile and readTwxArchive from twx-kit/archive', async () => {
    const file = path.join(tmp, 'archive.twx');
    writeFileSync(file, await syntheticTwxBytes());
    const content = await archive.readTwxFile(file);
    expect(content.archive.path).toBe(file);
    await expect(archive.readTwxFile(file, { maxFileBytes: 10 })).rejects.toThrow(archive.TwxReadError);
  });
});

describe('baseName', () => {
  it('matches path.posix.basename', () => {
    for (const name of ['', '/', '//', 'a', 'a/', 'a//', '/a', 'a/b', 'a/b/', '__MACOSX/a/._b', 'x/._y.xml', '._z']) {
      expect(zip.baseName(name), name).toBe(path.posix.basename(name));
    }
  });
});
