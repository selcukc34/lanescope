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
// first use only, under the same limits. A packed toolkit is read only when
// asked for (toolkitContent): its bytes are not touched while the export is
// opened. Its index (package.xml) or its whole content then come from the
// same reader, under what the export left of its limits; toolkits packed
// inside a toolkit are not read (an issue).
// The input is untrusted, so the reader enforces limits on the entry count,
// the size of one entry and the total uncompressed size; entries with unsafe
// paths are skipped with an issue. Read-only.

import { readFile, stat } from 'node:fs/promises';
import JSZip from 'jszip';
import {
  decodeText,
  declaredEntryCount,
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
  /**
   * The packed toolkit with this entry name ("toolkits/….zip"), read on
   * demand; undefined for another name, and for in-memory content that
   * packs no toolkits. Optional so that hand-built content needs none.
   */
  toolkitContent?(entry: string): TwxToolkitContent | undefined;
}

/**
 * A packed toolkit, itself a TWX, read on demand under the export's limits:
 * every byte it inflates and every entry it holds counts against what the
 * export left (one budget for a zip bomb, the entry count and the total
 * size). Its bytes are inflated on the first call of either method, once.
 * Both reject with a TwxReadError when the toolkit cannot be read.
 */
export interface TwxToolkitContent {
  /** Entry name, e.g. "toolkits/2064.….zip". */
  entry: string;
  /** The toolkit's index: package.xml and its object list; no object file is inflated. Read once. */
  index(): Promise<TwxArchiveContent>;
  /** The toolkit read like the export: BPD, service and business object files up front. Read once. */
  read(): Promise<TwxArchiveContent>;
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
  const shared: SharedBudget = {
    bytes: { remaining: lim.maxTotalUncompressedBytes, limit: lim.maxTotalUncompressedBytes },
    entries: lim.maxEntries - Object.keys(zip.files).length,
  };
  return readZipArchive(zip, sourcePath, lim, shared, { preload: true, nested: false });
}

/**
 * What the export and its packed toolkits share: every byte inflated and
 * every zip entry opened, the toolkits' included, counts against the
 * export's limits.
 */
interface SharedBudget {
  bytes: Budget;
  /** Entries that may still be opened (the export's are already counted). */
  entries: number;
}

interface ReadMode {
  /** Inflate the object files of READ_OBJECT_PREFIXES up front (the export, an opened toolkit); else only package.xml. */
  preload: boolean;
  /** A packed toolkit: toolkits/ inside it are not read (an issue). */
  nested: boolean;
}

async function readZipArchive(zip: JSZip, sourcePath: string, lim: TwxLimits, shared: SharedBudget, mode: ReadMode): Promise<TwxArchiveContent> {
  const entries = Object.values(zip.files);
  if (entries.length === 0) throw new TwxReadError('The file is not a valid TWX/zip archive: it is empty.');
  const declaredTotal = entries.reduce((n, e) => n + declaredSize(e), 0);
  if (declaredTotal > shared.bytes.remaining) {
    throw new TwxReadError(
      mode.nested
        ? `The export and its toolkits are larger than ${lim.maxTotalUncompressedBytes} bytes when uncompressed.`
        : `The TWX archive is larger than ${lim.maxTotalUncompressedBytes} bytes when uncompressed.`,
    );
  }

  const issues: TwxIssue[] = [];
  const budget = shared.bytes;
  const read = async (entry: JSZip.JSZipObject): Promise<string> => decodeText(await inflateEntry(entry, budget, lim));

  let packageXml: string | undefined;
  const objects = new Map<string, string>();
  /** Every object file in the archive, in entry order. */
  const objectFiles: string[] = [];
  const lazyObjects = new Map<string, JSZip.JSZipObject>();
  const toolkitZips: Array<{ name: string; entry: JSZip.JSZipObject }> = [];
  let nestedToolkits = 0;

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
        if (mode.nested) nestedToolkits++;
        else toolkitZips.push({ name, entry });
      }
      continue;
    }
    const m = OBJECT_ENTRY.exec(name);
    if (m && !objects.has(m[1]) && !lazyObjects.has(m[1])) objectFiles.push(m[1]);
    if (m && mode.preload && READ_OBJECT_PREFIXES.some((p) => m[1].startsWith(p))) {
      objects.set(m[1], await read(entry));
    } else if (m) {
      lazyObjects.set(m[1], entry);
    }
    // Everything else (other objects, files/, metadata.xml) is not needed.
  }
  if (nestedToolkits > 0) {
    issues.push({
      code: 'toolkit-nested',
      message: `${nestedToolkits} toolkit archive(s) packed inside this toolkit are not read; the export packs every toolkit it needs at its top level.`,
    });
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
  const loaders = new Map(sortedToolkits.map((t) => [t.name, toolkitLoader(t.name, t.entry, lim, shared)] as const));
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
      toolkits ??= readToolkitPackages([...loaders.values()], budget, lim);
      return toolkits;
    },
    toolkitContent(entry) {
      return loaders.get(entry);
    },
  };
}

/** Inflates one entry; a limit or a corrupt entry is a TwxReadError. */
async function inflateEntry(entry: JSZip.JSZipObject, budget: Budget, lim: TwxLimits): Promise<Uint8Array> {
  try {
    return await inflate(entry, budget, lim.maxEntryBytes);
  } catch (err) {
    // A limit stops the whole read; so does a corrupt entry.
    if (err instanceof ZipLimitError) throw new TwxReadError(err.message);
    throw new TwxReadError('The file is not a valid TWX/zip archive: it is truncated or corrupt.', { cause: err });
  }
}

/**
 * One packed toolkit, read on demand. Its bytes are inflated once, on the
 * first read of any kind, and its inner zip is kept; its index and its full
 * read are each made once. Everything counts against the shared budget.
 */
function toolkitLoader(name: string, entry: JSZip.JSZipObject, lim: TwxLimits, shared: SharedBudget): TwxToolkitContent & { zip(): Promise<JSZip> } {
  let zip: Promise<JSZip> | undefined;
  let index: Promise<TwxArchiveContent> | undefined;
  let full: Promise<TwxArchiveContent> | undefined;
  const loadZip = async (): Promise<JSZip> => {
    let bytes: Uint8Array;
    try {
      bytes = await inflate(entry, shared.bytes, lim.maxEntryBytes);
    } catch (err) {
      throw new TwxReadError(err instanceof ZipLimitError ? err.message.replace(/\.$/, '') : 'not a valid zip archive');
    }
    // The toolkit's entries count against what the export left of the entry limit. They are
    // reserved before the archive is parsed, so toolkits read at the same time share the rest.
    const tooMany = () => new TwxReadError(`more than ${lim.maxEntries} entries together with the export`);
    const available = Math.max(0, shared.entries);
    const declared = declaredEntryCount(bytes) ?? 0;
    if (declared > available) throw tooMany();
    shared.entries -= declared;
    let inner: JSZip;
    try {
      inner = await openZip(bytes, available);
    } catch (err) {
      throw err instanceof ZipLimitError ? tooMany() : new TwxReadError('not a valid zip archive');
    }
    const count = Object.keys(inner.files).length;
    if (count > declared) {
      if (count - declared > shared.entries) throw tooMany();
      shared.entries -= count - declared;
    }
    return inner;
  };
  const unreadable = (err: unknown): never => {
    throw new TwxReadError(`The packed toolkit ${name} could not be read (${(err as Error).message.replace(/\.$/, '')}).`, { cause: err });
  };
  const getZip = () => {
    zip ??= loadZip();
    return zip;
  };
  return {
    entry: name,
    zip: getZip,
    index() {
      index ??= getZip()
        .then((z) => readZipArchive(z, name, lim, shared, { preload: false, nested: true }))
        .catch(unreadable);
      return index;
    },
    read() {
      full ??= getZip()
        .then((z) => readZipArchive(z, name, lim, shared, { preload: true, nested: true }))
        .catch(unreadable);
      return full;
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
  loaders: Array<TwxToolkitContent & { zip(): Promise<JSZip> }>,
  budget: Budget,
  lim: TwxLimits,
): Promise<{ packages: TwxToolkitPackageXml[]; issues: TwxIssue[] }> {
  const packages: TwxToolkitPackageXml[] = [];
  const issues: TwxIssue[] = [];
  for (const loader of loaders) {
    const name = loader.entry;
    const fail = (why: string) =>
      issues.push({ code: 'toolkit-unreadable', message: `The packed toolkit ${name} could not be read (${why}); names from it are not shown.` });
    try {
      // Only the inner package.xml is inflated, under the outer archive's budget.
      const inner = await loader.zip();
      const entries = Object.values(inner.files);
      const pkg = entries.find((e) => !e.dir && originalEntryName(e).replace(/\\/g, '/').toLowerCase() === 'meta-inf/package.xml');
      if (!pkg) {
        fail('no META-INF/package.xml');
        continue;
      }
      packages.push({ entry: name, xml: decodeText(await inflate(pkg, budget, lim.maxEntryBytes)) });
    } catch (err) {
      fail(err instanceof ZipLimitError ? err.message.replace(/\.$/, '') : err instanceof TwxReadError ? err.message : 'not a valid zip archive');
    }
  }
  return { packages, issues };
}
