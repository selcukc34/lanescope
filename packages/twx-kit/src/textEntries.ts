// Every text file inside an archive, as its path and text: the object XML,
// package.xml and META-INF of a TWX, the .bpmn, .xsd and .md of a Bob zip,
// and, recursively, the files inside zips packed in it (toolkits/*.zip). For
// a plain text search over the raw files; nothing is parsed as XML here, so
// no DOCTYPE check is needed. Read-only; nothing is written to disk.
//
// The archive is untrusted. The limits of ./zip apply to the whole tree: the
// entry count and the uncompressed bytes are counted over the outer archive
// and every nested one together, each entry (a nested zip too) must stay
// under the per-entry limit, and zips are opened at most `maxDepth` levels
// deep. Going over a limit throws a ZipLimitError; an entry with an unsafe
// name, a binary file, a nested zip that cannot be read and a zip too deep
// are skipped and reported to onSkip.
//
// Paths: the entry name inside the outer archive ("objects/25.x.xml"); for a
// file inside a nested zip, the zip's path, "!/" and the name inside it
// ("toolkits/a.zip!/objects/25.y.xml").

import type JSZip from 'jszip';
import { declaredEntryCount, decodeText, declaredSize, inflate, isMetadataEntry, isSafeEntryName, openZip, originalEntryName, ZipLimitError, type Budget } from './zip';

export interface TextEntryLimits {
  /** Entries (files and directories) over the outer archive and every nested one together. */
  maxEntries: number;
  /** Uncompressed size of one entry (a nested zip included). */
  maxEntryBytes: number;
  /** Uncompressed bytes inflated over the whole tree. */
  maxTotalUncompressedBytes: number;
  /** Levels of nested zips opened: 0 reads the outer archive only. */
  maxDepth: number;
}

/** The TWX reader's limits (twx-kit/archive), with nested zips three levels deep. */
export const DEFAULT_TEXT_ENTRY_LIMITS: TextEntryLimits = {
  maxEntries: 100_000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalUncompressedBytes: 2 * 1024 * 1024 * 1024,
  maxDepth: 3,
};

/** Separates the path of a nested zip from the name of an entry inside it. */
export const NESTED_PATH_SEPARATOR = '!/';

export interface TextEntry {
  /** See the head of this file: "objects/25.x.xml", "toolkits/a.zip!/objects/25.y.xml". */
  path: string;
  text: string;
  /** Size of the entry as inflated, in bytes. */
  bytes: number;
  /** 0 for an entry of the outer archive, 1 inside a zip packed in it, ... */
  depth: number;
}

export type TextEntrySkipReason = 'binary' | 'unsafe-name' | 'unreadable-zip' | 'too-deep';

export interface TextEntrySkip {
  /** The path the entry would have (for an unsafe name: the zip it is in, then the name as stored). */
  path: string;
  reason: TextEntrySkipReason;
}

export interface TextEntryOptions {
  limits?: Partial<TextEntryLimits>;
  /** Hears every entry that is left out, and why. */
  onSkip?: (skip: TextEntrySkip) => void;
  /** Hears every nested zip that is opened (its path). */
  onNestedZip?: (path: string) => void;
}

/** Extensions of formats that are never text (images, office files, archives, fonts, media, Java classes); skipped without being inflated. Anything else is inflated and skipped only when it holds a NUL byte. */
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'webp', 'tif', 'tiff', 'psd',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods',
  'jar', 'war', 'ear', 'class', 'so', 'dll', 'exe',
  'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'tar',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'mp4', 'wav', 'ogg', 'avi', 'mov', 'swf',
]);

/** Extensions of nested archives that are opened. */
const ZIP_EXTENSIONS = new Set(['zip', 'twx']);

/** Bytes looked at for a NUL byte, which marks a binary file. */
const BINARY_SNIFF_BYTES = 8000;

function extensionOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** True when the bytes look binary: a NUL byte near the start. */
export function looksBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
  return false;
}

/** The text files of an archive (zip or TWX bytes), lazily, in entry name order, each nested zip's files in its place. */
export async function* listTextEntries(data: Uint8Array, options: TextEntryOptions = {}): AsyncGenerator<TextEntry> {
  const lim: TextEntryLimits = { ...DEFAULT_TEXT_ENTRY_LIMITS, ...options.limits };
  const budget: Budget = { remaining: lim.maxTotalUncompressedBytes, limit: lim.maxTotalUncompressedBytes };
  const state = { entries: 0 };
  const zip = await openCounted(data, lim, state);
  yield* walk(zip, '', 0, lim, budget, state, options);
}

/** Opens a zip, counting its entries against the limit shared by the whole tree. */
async function openCounted(data: Uint8Array, lim: TextEntryLimits, state: { entries: number }): Promise<JSZip> {
  const tooMany = () => new ZipLimitError(`The archive and the zips inside it have more than ${lim.maxEntries} entries.`);
  const declared = declaredEntryCount(data);
  if (declared !== undefined && state.entries + declared > lim.maxEntries) throw tooMany();
  let zip: JSZip;
  try {
    zip = await openZip(data, lim.maxEntries - state.entries);
  } catch (err) {
    throw err instanceof ZipLimitError ? tooMany() : err;
  }
  state.entries += Object.keys(zip.files).length;
  const declaredBytes = Object.values(zip.files).reduce((n, e) => n + declaredSize(e), 0);
  if (declaredBytes > lim.maxTotalUncompressedBytes) {
    throw new ZipLimitError(`Zip content is larger than ${lim.maxTotalUncompressedBytes} bytes when uncompressed.`);
  }
  return zip;
}

async function* walk(
  zip: JSZip,
  prefix: string,
  depth: number,
  lim: TextEntryLimits,
  budget: Budget,
  state: { entries: number },
  options: TextEntryOptions,
): AsyncGenerator<TextEntry> {
  const files = Object.values(zip.files)
    .filter((e) => !e.dir)
    .map((entry) => ({ entry, original: originalEntryName(entry) }))
    .sort((a, b) => (a.original < b.original ? -1 : a.original > b.original ? 1 : 0));
  for (const { entry, original } of files) {
    const name = original.replace(/\\/g, '/');
    if (!isSafeEntryName(original) || name.split('/').includes('..')) {
      options.onSkip?.({ path: prefix + JSON.stringify(original), reason: 'unsafe-name' });
      continue;
    }
    if (isMetadataEntry(name)) continue;
    const entryPath = prefix + name;
    const ext = extensionOf(name);
    if (BINARY_EXTENSIONS.has(ext)) {
      options.onSkip?.({ path: entryPath, reason: 'binary' });
      continue;
    }
    if (ZIP_EXTENSIONS.has(ext)) {
      if (depth >= lim.maxDepth) {
        options.onSkip?.({ path: entryPath, reason: 'too-deep' });
        continue;
      }
      const bytes = await inflate(entry, budget, lim.maxEntryBytes);
      let inner: JSZip;
      try {
        inner = await openCounted(bytes, lim, state);
      } catch (err) {
        if (err instanceof ZipLimitError) throw err;
        options.onSkip?.({ path: entryPath, reason: 'unreadable-zip' });
        continue;
      }
      options.onNestedZip?.(entryPath);
      yield* walk(inner, entryPath + NESTED_PATH_SEPARATOR, depth + 1, lim, budget, state, options);
      continue;
    }
    const bytes = await inflate(entry, budget, lim.maxEntryBytes);
    if (looksBinary(bytes)) {
      options.onSkip?.({ path: entryPath, reason: 'binary' });
      continue;
    }
    yield { path: entryPath, text: decodeText(bytes), bytes: bytes.length, depth };
  }
}

/** Every text file of an archive with counts, read at once (listTextEntries collected). */
export async function readTextEntries(
  data: Uint8Array,
  options: Omit<TextEntryOptions, 'onSkip' | 'onNestedZip'> = {},
): Promise<{ entries: TextEntry[]; skipped: TextEntrySkip[]; nestedZips: string[]; totalBytes: number }> {
  const entries: TextEntry[] = [];
  const skipped: TextEntrySkip[] = [];
  const nestedZips: string[] = [];
  let totalBytes = 0;
  for await (const e of listTextEntries(data, { ...options, onSkip: (s) => skipped.push(s), onNestedZip: (p) => nestedZips.push(p) })) {
    entries.push(e);
    totalBytes += e.bytes;
  }
  return { entries, skipped, nestedZips, totalBytes };
}
