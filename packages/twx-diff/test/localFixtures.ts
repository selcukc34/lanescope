// Real BAW exports for the tests that need them. They are never committed:
// each developer keeps them under local/fixtures/ at the repository root (the
// first folder above this package that holds .git). Tests that need them are
// skipped when there are none, so CI runs without them.

import { existsSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

function findRepoRoot(start: string): string | undefined {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** The repository root; undefined outside a git checkout. */
export const REPO_ROOT = findRepoRoot(path.join(__dirname, '..'));

/** <repository root>/local/fixtures. */
export const LOCAL_FIXTURE_DIR = REPO_ROOT ? path.join(REPO_ROOT, 'local', 'fixtures') : undefined;

/** Where this package's tests write files: <repository root>/local/output/twx-diff. */
export const LOCAL_OUTPUT_DIR = REPO_ROOT ? path.join(REPO_ROOT, 'local', 'output', 'twx-diff') : undefined;

/** Every .twx under local/fixtures (subfolders included), sorted; empty when there are none. */
export function localTwxFiles(dir = LOCAL_FIXTURE_DIR): string[] {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return localTwxFiles(full);
      return e.isFile() && e.name.toLowerCase().endsWith('.twx') ? [full] : [];
    })
    .sort();
}
