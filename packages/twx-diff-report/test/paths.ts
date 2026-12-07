// Folders of the tests: the repository root (the first folder above this
// package that holds .git), the real exports under local/fixtures (never
// committed; tests that need them are skipped without them) and where the
// tests write: <repo root>/local/output/twx-diff-report.

import { existsSync } from 'node:fs';
import * as path from 'node:path';

function findRepoRoot(start: string): string {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return path.join(start, '..', '..');
  }
}

export const REPO_ROOT = findRepoRoot(path.join(__dirname, '..'));
export const LOCAL_FIXTURE_DIR = path.join(REPO_ROOT, 'local', 'fixtures');
export const LOCAL_OUTPUT_DIR = path.join(REPO_ROOT, 'local', 'output', 'twx-diff-report');
