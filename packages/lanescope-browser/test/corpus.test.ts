// The worker's state on twx-kit's synthetic export (with its two packed
// toolkits): what package.xml says (to check the branch), the Raw XML
// search over the app's and the toolkits' files, and a file's text.

import { describe, expect, it } from 'vitest';
import { DEFAULT_TWX_LIMITS } from 'twx-kit/core';
import { syntheticTwxBytes } from 'twx-kit/testing';
import { MAX_EXPORT_BYTES } from '../src/limits';
import { CorpusHolder } from '../src/worker/corpus';
import { SYN_APP_ID, SYN_BRANCH_ID } from './fakeBaw';

describe('CorpusHolder', () => {
  it('reads the export, packed toolkits included, and what its package.xml says', async () => {
    const holder = new CorpusHolder();
    const summary = await holder.load(await syntheticTwxBytes({ toolkits: true }));
    expect(summary.identity).toEqual({ projectId: SYN_APP_ID, projectName: 'Synthetic App', projectShortName: 'SYN', branchId: SYN_BRANCH_ID, branchName: 'Main', snapshotId: '2064.syn', snapshotName: '1.0', isToolkit: false });
    expect(summary.toolkits).toBe(2);
    expect(summary.files).toBeGreaterThan(10);
    expect(summary.chars).toBeGreaterThan(1000);
  });

  it('searches the app first, then the toolkits; names the objects; gives a file by path', async () => {
    const holder = new CorpusHolder();
    await holder.load(await syntheticTwxBytes({ toolkits: true }));
    const { result } = holder.search('process', { matchCase: false, wholeWord: false });
    expect(result.shown).toBeGreaterThan(0);
    const inToolkit = result.files.map((f) => f.toolkit !== undefined);
    expect(inToolkit.indexOf(true)).toBeGreaterThan(0);
    expect(inToolkit.slice(inToolkit.indexOf(true)).every(Boolean)).toBe(true);
    expect(result.files.some((f) => f.title !== undefined && f.kind !== undefined)).toBe(true);
    const first = result.files[0];
    expect(holder.file(first.path)).toContain('rocess');
    expect(holder.file('no/such/file.xml')).toBeUndefined();
    // Entities decoded, as in Lanescope: "<" finds "&lt;".
    expect(holder.search('Order', { matchCase: true, wholeWord: true }).result.shown).toBeGreaterThan(0);
  });

  it('holds nothing before a load, and nothing after a failed one', async () => {
    const holder = new CorpusHolder();
    expect(() => holder.search('x', { matchCase: false, wholeWord: false })).toThrow('No file is open.');
    await holder.load(await syntheticTwxBytes());
    await expect(holder.load(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(holder.file('META-INF/package.xml')).toBeUndefined();
  });

  it("reads no more than twx-kit's file limit", () => {
    expect(MAX_EXPORT_BYTES).toBe(DEFAULT_TWX_LIMITS.maxFileBytes);
  });
});
