// Folders the tests read from and write to (as in Lanescope's test/paths.ts).
//
// The repository root is the first folder above this package that holds .git.
// Real BAW exports are in <repo root>/local/fixtures/ (see ./localFixtures);
// test output goes to <repo root>/local/output/lanescope-core/. Tests never
// write into test/ or a fixture folder.

import { existsSync } from 'node:fs';
import * as path from 'node:path';

/** This package's folder. */
export const PACKAGE_DIR = path.join(__dirname, '..');

function findRepoRoot(start: string): string {
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return start;
  }
}

/** The repository root (the package folder when there is no .git above it). */
export const REPO_ROOT = findRepoRoot(PACKAGE_DIR);

/** Private files of this repository; ignored by git. */
export const LOCAL_DIR = path.join(REPO_ROOT, 'local');

/** Where tests write files for opening by hand. */
export const LOCAL_OUTPUT_DIR = path.join(LOCAL_DIR, 'output', 'lanescope-core');
