// Writing files inside a folder the user chose, and nowhere else: names from
// an export ("../", "/", ":" and the like) become safe path segments, every
// path is checked to stay inside the folder (after symbolic links are
// resolved), and a symbolic link is never written through.

import { lstatSync, mkdirSync, realpathSync, writeFileSync, type Stats } from 'node:fs';
import * as path from 'node:path';
import { TwMockError } from './errors';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A name made into one safe path segment (no separators, no leading dots, no control characters, at most 80 characters). */
export function safeSegment(name: string): string {
  let s = name
    .normalize('NFC')
    // Control characters, then the characters Windows and POSIX do not take in a name.
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, (dots) => '_'.repeat(dots.length))
    .replace(/[. ]+$/, '');
  if (s === '') s = '_';
  if (WINDOWS_RESERVED.test(s)) s = `_${s}`;
  return s.length > 80 ? s.slice(0, 80).replace(/[. ]+$/, '') : s;
}

/** True when `target` is `root` or inside it. */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** `relative` resolved inside `root`; an error when it would leave it. */
export function resolveInside(root: string, relative: string): string {
  const full = path.resolve(root, relative);
  if (!isInside(path.resolve(root), full)) throw new TwMockError(`Refusing to write outside ${path.basename(root) || root}: ${relative}`);
  return full;
}

/**
 * Writes `content` to `relative` inside `root` (folders made as needed).
 * Refuses a path that leaves `root` (also through a symbolic link) and an
 * existing symbolic link at the target.
 */
export function writeInside(root: string, relative: string, content: string): string {
  const full = resolveInside(root, relative);
  const base = path.resolve(root);
  mkdirSync(base, { recursive: true });
  // Each folder below root: refuse a symbolic link before making anything inside it.
  let at = base;
  for (const segment of path.relative(base, path.dirname(full)).split(path.sep).filter(Boolean)) {
    at = path.join(at, segment);
    const stat = lstatOrUndefined(at);
    if (stat?.isSymbolicLink()) throw new TwMockError(`Refusing to write outside ${path.basename(base)} (a symbolic link): ${relative}`);
    if (!stat) mkdirSync(at);
  }
  if (!isInside(realpathSync(base), realpathSync(path.dirname(full)))) throw new TwMockError(`Refusing to write outside ${path.basename(base)} (a symbolic link): ${relative}`);
  if (lstatOrUndefined(full)?.isSymbolicLink()) throw new TwMockError(`Refusing to write through a symbolic link: ${relative}`);
  writeFileSync(full, content);
  return full;
}

function lstatOrUndefined(file: string): Stats | undefined {
  try {
    return lstatSync(file);
  } catch {
    return undefined;
  }
}
