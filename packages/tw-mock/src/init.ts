// `tw-mock init`: prepares a project folder for tw-mock tests.
//
//   .gitignore             created, or the missing lines appended (lines it
//                          already has are not added again)
//   exports/, tests/       created with a .gitkeep when missing or empty
//   tw-mock.config.json    created when missing
//
// Nothing that exists is changed, except lines appended to .gitignore.
// Every step is reported as one line.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { TwMockError } from './errors';
import { writeInside } from './paths';

export const EXPORTS_COMMENT = '# Exports can contain business data. Remove this line only in a private repository if CI needs the exports.';
export const TRACK_EXPORTS_WARNING =
  'Warning: --track-exports: *.twx is not ignored. Exports can contain business data; commit them only to a private repository, and only if CI needs the exports.';

/** The .gitignore lines tw-mock needs (outputs; then the exports, unless tracked). */
export const IGNORED = ['local/', '.tw-mock/', 'reports/', 'tw-mock-results*.json'];

export interface InitOptions {
  /** Do not ignore *.twx (a private repository whose CI needs the exports). */
  trackExports?: boolean;
  /** How messages name the folder (default: dir as given). */
  label?: string;
}

/** Prepares `dir`; returns what it did, one line per step. */
export function initProject(dir: string, options: InitOptions = {}): string[] {
  const root = path.resolve(dir);
  const done: string[] = [];
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true });
    done.push(`created ${options.label ?? dir}/`);
  } else if (!statSync(root).isDirectory()) {
    throw new TwMockError(`${options.label ?? dir} is not a folder.`);
  }
  done.push(...gitignore(root, options));
  for (const folder of ['exports', 'tests']) {
    const full = path.join(root, folder);
    if (existsSync(full) && !statSync(full).isDirectory()) {
      done.push(`kept ${folder} (not a folder)`);
    } else if (existsSync(full) && readdirSync(full).length > 0) {
      done.push(`kept ${folder}/ (not empty)`);
    } else {
      writeInside(root, `${folder}/.gitkeep`, '');
      done.push(`created ${folder}/.gitkeep`);
    }
  }
  if (existsSync(path.join(root, 'tw-mock.config.json'))) {
    done.push('kept tw-mock.config.json (exists)');
  } else {
    writeInside(root, 'tw-mock.config.json', `${JSON.stringify({ exports: 'exports', tests: 'tests' }, null, 2)}\n`);
    done.push('created tw-mock.config.json');
  }
  return done;
}

function gitignore(root: string, options: InitOptions): string[] {
  const file = path.join(root, '.gitignore');
  const exists = existsSync(file);
  const text = exists ? readFileSync(file, 'utf8') : '';
  const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
  const added = IGNORED.filter((l) => !have.has(l));
  const block = [...added];
  const notes: string[] = [];
  if (options.trackExports) {
    notes.push(have.has('*.twx') ? `${TRACK_EXPORTS_WARNING} (.gitignore already has *.twx; left as it is.)` : TRACK_EXPORTS_WARNING);
  } else if (!have.has('*.twx')) {
    block.push(EXPORTS_COMMENT, '*.twx');
    added.push('*.twx');
  }
  if (added.length === 0) return ['.gitignore already has every tw-mock line', ...notes];
  if (!have.has('# tw-mock')) block.unshift('# tw-mock');
  // Appended after a blank line; the file's own lines are left as they are.
  const before = text === '' ? '' : text.endsWith('\n') ? `${text}\n` : `${text}\n\n`;
  writeInside(root, '.gitignore', `${before}${block.join('\n')}\n`);
  return [exists ? `added to .gitignore: ${added.join(', ')}` : `created .gitignore (${added.join(', ')})`, ...notes];
}
