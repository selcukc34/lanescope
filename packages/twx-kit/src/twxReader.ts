// Reads an IBM BAW .twx export. A TWX is a zip archive:
//
//   META-INF/package.xml   snapshot identity, toolkit dependencies, object list
//   META-INF/metadata.xml  object tags (not read)
//   objects/<id>.xml       one file per artifact: BPDs (25.*), services (1.*),
//                          business objects (12.*), ...
//   toolkits/<id>.zip      each dependent toolkit snapshot, itself a TWX
//
// The reader builds the archive index (TwxArchive: package.xml and every
// object, declared or present). Only package.xml and the object files of
// READ_OBJECT_PREFIXES are inflated up front. Other object files (coach
// views, 64.*) and the package.xml of each packed toolkit are inflated on
// first use only, under the same limits; nothing else of a toolkit is read.
// The input is untrusted, so the reader enforces limits on the entry count,
// the size of one entry and the total uncompressed size; entries with unsafe
// paths are skipped with an issue. Read-only.

import { readFile, stat } from 'node:fs/promises';
import JSZip from 'jszip';
import {
  decodeText,
  declaredSize,
  inflate,
  isMetadataEntry,
  isSafeEntryName,
  openZip,
  originalEntryName,
  ZipLimitError,
  type Budget,
} from './zip';
import type { TwxArchive, TwxIssue, TwxObjectEntry, TwxPackageInfo } from './model';
import { objectKindOf, readPackageXml } from './packageXml';

export interface TwxLimits {
  /** Maximum size of the .twx file itself, in bytes (it is read into memory). */
  maxFileBytes: number;
  /** Maximum number of zip entries (files and directories). */
  maxEntries: number;
  /** Maximum uncompressed size of one entry that is read, in bytes. */
  maxEntryBytes: number;
  /** Maximum total uncompressed size, declared by all entries and inflated by the reader. */
  maxTotalUncompressedBytes: number;
}

/** Default limits; the file size cap exists because JSZip reads the file whole. */
export const DEFAULT_TWX_LIMITS: TwxLimits = {
  maxFileBytes: 512 * 1024 * 1024,
  maxEntries: 100_000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalUncompressedBytes: 2 * 1024 * 1024 * 1024,
};

/** Object id prefixes the viewer reads: BPDs, services, business objects. */
export const READ_OBJECT_PREFIXES = ['25.', '1.', '12.'] as const;

/** The package.xml text of one packed toolkit. */
export interface TwxToolkitPackageXml {
  /** Entry name of the toolkit, e.g. "toolkits/….zip". */
  entry: string;
  xml: string;
}

/**
 * An archive as read: its index, the object files inflated up front, and
 * on-demand reads of the rest. Readers into the raw model (openTwx) build on it.
 */
export interface TwxArchiveContent {
  /** The index: package.xml, every object, packed toolkits, archive issues. */
  archive: TwxArchive;
  /** Object XML by object id ("25.…"), for the prefixes in READ_OBJECT_PREFIXES, in archive order. */
  preloaded: Map<string, string>;
  /** XML of any object file (read up front or inflated now); undefined when the archive has none. */
  readObjectXml(id: string): Promise<string | undefined>;
  /**
   * META-INF/package.xml of every packed toolkit (toolkits/*.zip), in entry
   * name order, read once and cached. A toolkit that cannot be read is an
   * issue with code "toolkit-unreadable".
   */
  readToolkitPackages(): Promise<{ packages: TwxToolkitPackageXml[]; issues: TwxIssue[] }>;
}

export class TwxReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TwxReadError';
  }
}

/** Reads a .twx file from disk. */
export async function readTwxFile(filePath: string, limits: Partial<TwxLimits> = {}): Promise<TwxArchiveContent> {
  const lim = { ...DEFAULT_TWX_LIMITS, ...limits };
  const info = await stat(filePath);
  if (info.size > lim.maxFileBytes) {
    throw new TwxReadError(`The TWX file is larger than ${lim.maxFileBytes} bytes.`);
  }
  return readTwxArchive(await readFile(filePath), filePath, lim);
}

const OBJECT_ENTRY = /^objects\/([0-9]+\.[A-Za-z0-9-]+)\.xml$/;

/** Reads a TWX from bytes. Exported for tests and in-memory sources. */
export async function readTwxArchive(
  data: Uint8Array,
  sourcePath: string,
  limits: Partial<TwxLimits> = {},
): Promise<TwxArchiveContent> {
  const lim = { ...DEFAULT_TWX_LIMITS, ...limits };

  // Nothing is inflated before the entry count and the declared sizes are checked.
  let zip: JSZip;
  try {
    zip = await openZip(data, lim.maxEntries);
  } catch (err) {
    if (err instanceof ZipLimitError) {
      throw new TwxReadError(err.message.replace(/^Zip has /, 'The TWX archive has '));
    }
    // The low-level message is not useful to users.
    throw new TwxReadError('The file is not a valid TWX/zip archive: it is truncated or corrupt.');
  }

  const entries = Object.values(zip.files);
  if (entries.length === 0) throw new TwxReadError('The file is not a valid TWX/zip archive: it is empty.');
  const declaredTotal = entries.reduce((n, e) => n + declaredSize(e), 0);
  if (declaredTotal > lim.maxTotalUncompressedBytes) {
    throw new TwxReadError(
      `The TWX archive is larger than ${lim.maxTotalUncompressedBytes} bytes when uncompressed.`,
    );
  }

  const issues: TwxIssue[] = [];
  const budget: Budget = { remaining: lim.maxTotalUncompressedBytes, limit: lim.maxTotalUncompressedBytes };
  const read = async (entry: JSZip.JSZipObject): Promise<string> => {
    try {
      return decodeText(await inflate(entry, budget, lim.maxEntryBytes));
    } catch (err) {
      // A limit stops the whole read; so does a corrupt entry.
      if (err instanceof ZipLimitError) throw new TwxReadError(err.message);
      throw new TwxReadError('The file is not a valid TWX/zip archive: it is truncated or corrupt.', { cause: err });
    }
  };

  let packageXml: string | undefined;
  const objects = new Map<string, string>();
  /** Every object file in the archive, in entry order. */
  const objectFiles: string[] = [];
  const lazyObjects = new Map<string, JSZip.JSZipObject>();
  const toolkitZips: Array<{ name: string; entry: JSZip.JSZipObject }> = [];

  for (const entry of entries) {
    if (entry.dir) continue;
    const original = originalEntryName(entry);
    const name = original.replace(/\\/g, '/');
    if (!isSafeEntryName(original) || name.includes('..')) {
      issues.push({ code: 'unsafe-entry', message: `Skipped an archive entry with an unsafe path: ${JSON.stringify(original)}.` });
      continue;
    }
    if (isMetadataEntry(name)) continue;

    if (name.toLowerCase() === 'meta-inf/package.xml') {
      packageXml = await read(entry);
      continue;
    }
    if (name.startsWith('toolkits/')) {
      if (/\.(zip|twx)$/i.test(name)) {
        toolkitZips.push({ name, entry });
      }
      continue;
    }
    const m = OBJECT_ENTRY.exec(name);
    if (m && !objects.has(m[1]) && !lazyObjects.has(m[1])) objectFiles.push(m[1]);
    if (m && READ_OBJECT_PREFIXES.some((p) => m[1].startsWith(p))) {
      objects.set(m[1], await read(entry));
    } else if (m) {
      lazyObjects.set(m[1], entry);
    }
    // Everything else (other objects, files/, metadata.xml) is not needed.
  }

  const hasObjects = entries.some((e) => !e.dir && originalEntryName(e).startsWith('objects/'));
  if (packageXml === undefined && !hasObjects) {
    throw new TwxReadError('No META-INF/package.xml and no objects found. Is this a TWX export?');
  }
  if (packageXml === undefined) {
    issues.push({ code: 'no-package-xml', message: 'META-INF/package.xml is missing; the app name and its toolkits are unknown.' });
  }
  let info: TwxPackageInfo | undefined;
  if (packageXml !== undefined) {
    try {
      info = readPackageXml(packageXml);
    } catch (err) {
      throw new TwxReadError(`META-INF/package.xml could not be parsed: ${(err as Error).message}`, { cause: err });
    }
  }

  const sortedToolkits = toolkitZips.sort((x, y) => x.name.localeCompare(y.name));
  let toolkits: Promise<{ packages: TwxToolkitPackageXml[]; issues: TwxIssue[] }> | undefined;
  const archive: TwxArchive = {
    path: sourcePath,
    objects: objectIndex(info, objectFiles),
    packedToolkits: sortedToolkits.map((t) => ({ entry: t.name })),
    issues,
  };
  if (info) archive.package = info;
  return {
    archive,
    preloaded: objects,
    async readObjectXml(id) {
      const preloaded = objects.get(id);
      if (preloaded !== undefined) return preloaded;
      const entry = lazyObjects.get(id);
      return entry ? read(entry) : undefined;
    },
    readToolkitPackages() {
      toolkits ??= readToolkitPackages(sortedToolkits, budget, lim);
      return toolkits;
    },
  };
}

/** package.xml objects in their order, then object files it does not declare, in archive order. */
function objectIndex(info: TwxPackageInfo | undefined, files: string[]): TwxObjectEntry[] {
  const present = new Set(files);
  const out: TwxObjectEntry[] = (info?.objects ?? []).map((o) => ({ ...o, inArchive: present.has(o.id) }));
  const declared = new Set(out.map((o) => o.id));
  for (const id of files) if (!declared.has(id)) out.push({ id, kind: objectKindOf(id), inArchive: true });
  return out;
}

/** package.xml of each packed toolkit, under the archive's limits. A toolkit that fails is skipped with a warning. */
async function readToolkitPackages(
  zips: Array<{ name: string; entry: JSZip.JSZipObject }>,
  budget: Budget,
  lim: TwxLimits,
): Promise<{ packages: TwxToolkitPackageXml[]; issues: TwxIssue[] }> {
  const packages: TwxToolkitPackageXml[] = [];
  const issues: TwxIssue[] = [];
  for (const { name, entry } of zips) {
    const fail = (why: string) =>
      issues.push({ code: 'toolkit-unreadable', message: `The packed toolkit ${name} could not be read (${why}); names from it are not shown.` });
    try {
      const bytes = await inflate(entry, budget, lim.maxEntryBytes);
      let inner: JSZip;
      try {
        // Only the inner package.xml is inflated, under the outer archive's budget.
        inner = await openZip(bytes, lim.maxEntries);
      } catch (err) {
        fail(err instanceof ZipLimitError ? `more than ${lim.maxEntries} entries` : 'not a valid zip archive');
        continue;
      }
      const entries = Object.values(inner.files);
      const pkg = entries.find((e) => !e.dir && originalEntryName(e).replace(/\\/g, '/').toLowerCase() === 'meta-inf/package.xml');
      if (!pkg) {
        fail('no META-INF/package.xml');
        continue;
      }
      packages.push({ entry: name, xml: decodeText(await inflate(pkg, budget, lim.maxEntryBytes)) });
    } catch (err) {
      fail(err instanceof ZipLimitError ? err.message.replace(/\.$/, '') : 'not a valid zip archive');
    }
  }
  return { packages, issues };
}
