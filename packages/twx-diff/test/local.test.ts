// The comparison on real BAW exports, skipped when they are not there (CI
// has none): the pair under <repo root>/local/fixtures/pairs/ (two snapshots
// of one app, diff-base.twx and diff-head.twx), copied under other names to
// check that folders pair by app, and the largest local export against
// itself. What the pair holds is the maintainer's; the test checks the
// result's shape and writes the reports to local/output/twx-diff/ (never
// committed). No name from a real export is written into this file.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderText } from '../src/index';
import { diffPaths } from '../src/node';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR, localTwxFiles } from './localFixtures';

const PAIR = LOCAL_FIXTURE_DIR ? { base: path.join(LOCAL_FIXTURE_DIR, 'pairs', 'diff-base.twx'), head: path.join(LOCAL_FIXTURE_DIR, 'pairs', 'diff-head.twx') } : undefined;
const HAS_PAIR = PAIR !== undefined && existsSync(PAIR.base) && existsSync(PAIR.head);
const LARGEST = localTwxFiles()
  .map((f) => ({ f, size: statSync(f).size }))
  .sort((a, b) => b.size - a.size)[0]?.f;

function write(name: string, text: string): void {
  if (!LOCAL_OUTPUT_DIR) return;
  mkdirSync(LOCAL_OUTPUT_DIR, { recursive: true });
  writeFileSync(path.join(LOCAL_OUTPUT_DIR, name), text);
}

describe.skipIf(!HAS_PAIR)('the local pair (local/fixtures/pairs)', () => {
  it('finds changes of every kind and holds no path', async () => {
    const start = performance.now();
    const result = await diffPaths(PAIR!.base, PAIR!.head);
    const ms = performance.now() - start;
    const app = result.apps[0];
    expect(result.apps).toHaveLength(1);
    expect(app.status).toBe('changed');
    expect(app.base?.fileName).toBe('diff-base.twx');
    expect(JSON.stringify(result)).not.toContain(LOCAL_FIXTURE_DIR!);
    const statuses = new Set(app.objects.map((o) => o.status));
    expect([...statuses].sort()).toEqual(expect.arrayContaining(['added', 'changed', 'removed']));
    expect(app.toolkits.some((t) => t.status === 'added')).toBe(true);
    expect(app.counts.scripts.added + app.counts.scripts.changed).toBeGreaterThan(0);
    expect(app.counts.objects.layoutOnlyElements).toBeGreaterThan(0);
    expect(ms).toBeLessThan(3000);
    write('local-pair.txt', renderText(result));
    write('local-pair.md', renderMarkdown(result));
    write('local-pair.code.md', renderMarkdown(result, { includeCode: true }));
    write('local-pair.json', `${JSON.stringify(result, null, 2)}\n`);
  }, 30_000);

  it('pairs copies under other names by app, not by file name', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'twx-diff-local-'));
    try {
      mkdirSync(path.join(dir, 'base'));
      mkdirSync(path.join(dir, 'head'));
      copyFileSync(PAIR!.base, path.join(dir, 'base', 'App - 1.twx'));
      copyFileSync(PAIR!.head, path.join(dir, 'head', 'App - 2.twx'));
      const byFolder = await diffPaths(path.join(dir, 'base'), path.join(dir, 'head'));
      const byFile = await diffPaths(PAIR!.base, PAIR!.head);
      expect(byFolder.apps.map((a) => [a.status, a.base?.fileName, a.head?.fileName])).toEqual([['changed', 'App - 1.twx', 'App - 2.twx']]);
      const strip = (r: typeof byFile) => JSON.stringify(r.apps[0].objects);
      expect(strip(byFolder)).toBe(strip(byFile));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe.skipIf(!LARGEST)('the largest local export against itself', () => {
  it('has no changes and is fast', async () => {
    const start = performance.now();
    const result = await diffPaths(LARGEST!, LARGEST!);
    expect(result.hasChanges).toBe(false);
    expect(performance.now() - start).toBeLessThan(3000);
  }, 30_000);
});
