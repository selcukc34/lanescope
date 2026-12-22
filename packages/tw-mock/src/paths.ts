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

/** Letters that do not decompose into an ASCII letter and a mark (NFKD), with their ASCII spelling. */
const ASCII_LETTERS: Readonly<Record<string, string>> = {
  ı: 'i',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  þ: 'th',
  ħ: 'h',
};

/**
 * A name as a kebab-case file name (without extension): words of a camelCase
 * name apart ("TestServiceFlow" → "test-service-flow", "HTTPClient" →
 * "http-client"), letters folded to ASCII ("Günlük Özet" → "gunluk-ozet",
 * "İş" → "is"), lowercase, every run of other characters one "-", at most 60
 * characters; "" when nothing is left. `camelCase: false` keeps camelCase
 * words together, as scaffold named files before ("testserviceflow").
 */
export function kebabName(name: string, options: { camelCase?: boolean } = {}): string {
  const words = options.camelCase === false ? name : name.replace(/([\p{Ll}\p{Nd}])(\p{Lu})/gu, '$1-$2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1-$2');
  const folded = words
    .toLowerCase()
    .replace(/[ıßæœøđðłþħ]/g, (c) => ASCII_LETTERS[c] ?? c)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
  let s = folded.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > 60) s = s.slice(0, 60).replace(/-+$/, '');
  if (WINDOWS_RESERVED.test(s)) s = `${s}-object`;
  return s;
}

/** The last characters of an id that tell it apart ("1.00000000-0000-4000-8000-000000000060" → "000060"), for a file name another object already has. */
export function shortId(id: string, length = 6): string {
  const alnum = id.toLowerCase().replace(/[^a-z0-9]/g, '');
  return alnum.slice(-length) || 'x';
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
