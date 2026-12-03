// The text of every file inside the opened file, for the Raw XML search
// (src/search/rawSearch): a .twx or a Bob .zip through twx-kit's
// listTextEntries (nested zips such as packed toolkits included, binary
// files left out, the zip limits over the whole tree), a single .bpmn as the
// file itself. Every file, binary ones too, is listed by name for the file
// name search. Files of a TWX are named after the object they hold, from
// the package.xml of their own level (the export's, or the toolkit's);
// the opened file's files come first, then those of each toolkit.
// Read-only; never writes anything.

import { readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { DEFAULT_TWX_LIMITS, type TwxObjectEntry, type TwxObjectKind } from 'twx-kit';
import { readPackageXml } from 'twx-kit/package-xml';
import { DEFAULT_TEXT_ENTRY_LIMITS, listTextEntries, NESTED_PATH_SEPARATOR, type TextEntryLimits } from 'twx-kit/text-entries';
import { decodeText, ZipLimitError } from 'twx-kit/zip';
import { RawCorpus, type RawEntry, type RawFileInfo, type RawName } from '../search/rawSearch';
import { DEFAULT_LIMITS as BOB_LIMITS } from './bpmnInput';

/** Limits of a .twx: those the viewer reads it with, nested zips three levels deep. */
export const TWX_RAW_LIMITS: TextEntryLimits = {
  ...DEFAULT_TEXT_ENTRY_LIMITS,
  maxEntries: DEFAULT_TWX_LIMITS.maxEntries,
  maxEntryBytes: DEFAULT_TWX_LIMITS.maxEntryBytes,
  maxTotalUncompressedBytes: DEFAULT_TWX_LIMITS.maxTotalUncompressedBytes,
};

/** Limits of a Bob .zip: those of the Bob reader (src/input/bpmnInput). */
export const BOB_RAW_LIMITS: TextEntryLimits = {
  ...DEFAULT_TEXT_ENTRY_LIMITS,
  maxEntries: BOB_LIMITS.maxEntries,
  maxEntryBytes: BOB_LIMITS.maxUncompressedBytes,
  maxTotalUncompressedBytes: BOB_LIMITS.maxUncompressedBytes,
};

export class RawTextError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RawTextError';
  }
}

/** What the viewer knows of the opened file that package.xml does not say. */
export interface RawTextHints {
  /** Readable kinds of the export's own services by object id ("Service flow", ...). */
  serviceKinds?: ReadonlyMap<string, string>;
}

/** Reads the text files of a .twx, .zip or .bpmn from disk. */
export async function readRawCorpus(filePath: string, hints: RawTextHints = {}): Promise<RawCorpus> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.bpmn') {
    if ((await stat(filePath)).size > BOB_LIMITS.maxUncompressedBytes) {
      throw new RawTextError(`The file is larger than ${BOB_LIMITS.maxUncompressedBytes} bytes.`);
    }
    const bytes = await readFile(filePath);
    const entry: RawEntry = { path: path.basename(filePath), kind: 'BPMN', text: decodeText(bytes) };
    return new RawCorpus([entry], undefined, { nestedZips: 0, skipped: 0, totalBytes: bytes.length });
  }
  const limits = ext === '.twx' ? TWX_RAW_LIMITS : BOB_RAW_LIMITS;
  const maxFile = ext === '.twx' ? DEFAULT_TWX_LIMITS.maxFileBytes : BOB_LIMITS.maxUncompressedBytes;
  if ((await stat(filePath)).size > maxFile) throw new RawTextError(`The file is larger than ${maxFile} bytes.`);
  return readRawArchive(await readFile(filePath), limits, hints);
}

/** The text files of zip or TWX bytes. */
export async function readRawArchive(data: Uint8Array, limits: TextEntryLimits = TWX_RAW_LIMITS, hints: RawTextHints = {}): Promise<RawCorpus> {
  const texts: Array<{ path: string; text: string }> = [];
  const binaries: string[] = [];
  const nested: string[] = [];
  let skipped = 0;
  let bytes = 0;
  try {
    const entries = listTextEntries(data, {
      limits,
      onSkip: (s) => {
        skipped++;
        if (s.reason === 'binary') binaries.push(s.path);
      },
      onNestedZip: (p) => nested.push(p),
    });
    for await (const e of entries) {
      texts.push({ path: e.path, text: e.text });
      bytes += e.bytes;
    }
  } catch (err) {
    if (err instanceof ZipLimitError) throw new RawTextError(err.message, { cause: err });
    throw new RawTextError('The file is not a valid zip archive: it is truncated or corrupt.', { cause: err });
  }

  const levels = describeLevels(texts, nested, hints);
  const infoOf = (p: string): RawFileInfo => fileInfo(p, levels);
  // The opened file's own files first, then each toolkit's (stable: name order within).
  const order = (p: string) => (p.includes(NESTED_PATH_SEPARATOR) ? 1 : 0);
  const entries: RawEntry[] = texts.map((t) => ({ ...infoOf(t.path), text: t.text })).sort((a, b) => order(a.path) - order(b.path));
  const names: RawName[] = [
    ...texts.map((t) => ({ ...infoOf(t.path), text: true })),
    ...binaries.map((p) => ({ ...infoOf(p), text: false })),
  ].sort((a, b) => order(a.path) - order(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return new RawCorpus(entries, names, { nestedZips: nested.length, skipped, totalBytes: bytes });
}

/** The opened file or a nested zip: its objects by id (package.xml) and the toolkit name. */
interface Level {
  objects: Map<string, TwxObjectEntry>;
  /** undefined for the opened file itself. */
  toolkit?: string;
  serviceKinds?: ReadonlyMap<string, string>;
}

/** Each level by its path prefix ("" for the opened file, "toolkits/a.zip!/" for a toolkit). */
function describeLevels(texts: Array<{ path: string; text: string }>, nested: string[], hints: RawTextHints): Map<string, Level> {
  const levels = new Map<string, Level>();
  for (const prefix of ['', ...nested.map((n) => n + NESTED_PATH_SEPARATOR)]) {
    const pkgPath = `${prefix}META-INF/package.xml`;
    const xml = texts.find((t) => t.path === pkgPath || t.path.toLowerCase() === pkgPath.toLowerCase())?.text;
    let objects = new Map<string, TwxObjectEntry>();
    let project: string | undefined;
    if (xml !== undefined) {
      try {
        const info = readPackageXml(xml);
        objects = new Map(info.objects.map((o) => [o.id, o]));
        project = info.project.name;
      } catch {
        // An unreadable package.xml (or one with a DOCTYPE): its files are named by path only.
      }
    }
    const zipName = prefix.slice(0, -NESTED_PATH_SEPARATOR.length).split(NESTED_PATH_SEPARATOR).pop() ?? '';
    levels.set(prefix, {
      objects,
      ...(prefix !== '' ? { toolkit: project || path.posix.basename(zipName) } : {}),
      ...(prefix === '' && hints.serviceKinds ? { serviceKinds: hints.serviceKinds } : {}),
    });
  }
  return levels;
}

const OBJECT_FILE = /^objects\/([0-9]+\.[A-Za-z0-9-]+)\.xml$/;
const MANAGED_FILE = /^files\/([0-9]+\.[A-Za-z0-9-]+)\/(.+)$/;

/** Kinds as the result heads name them. */
export const OBJECT_KIND_LABELS: Readonly<Record<TwxObjectKind, string>> = {
  bpd: 'Process',
  service: 'Service',
  businessObject: 'Business object',
  epv: 'Exposed process value',
  environmentVariables: 'Environment variables',
  uca: 'Undercover agent',
  participant: 'Team',
  coachView: 'Coach view',
  managedAsset: 'Managed file',
  projectDefaults: 'Project defaults',
  trackingGroup: 'Tracking group',
  externalServiceFile: 'External service file',
  userAttributeDefinition: 'User attribute definition',
  resourceBundleGroup: 'Localization resource',
  uiTheme: 'Theme',
  restService: 'REST service',
  unknown: 'Object',
};

/** The name and kind of the object a file holds, and its toolkit; only the path when there is nothing to say. */
function fileInfo(entryPath: string, levels: Map<string, Level>): RawFileInfo {
  const cut = entryPath.lastIndexOf(NESTED_PATH_SEPARATOR);
  const prefix = cut < 0 ? '' : entryPath.slice(0, cut + NESTED_PATH_SEPARATOR.length);
  const inner = entryPath.slice(prefix.length);
  const level = levels.get(prefix);
  const info: RawFileInfo = { path: entryPath, ...(level?.toolkit !== undefined ? { toolkit: level.toolkit } : {}) };
  const object = OBJECT_FILE.exec(inner);
  if (object) {
    const o = level?.objects.get(object[1]);
    const kind = level?.serviceKinds?.get(object[1]) ?? (o ? OBJECT_KIND_LABELS[o.kind] : undefined);
    return { ...info, ...(o?.name ? { title: o.name } : {}), ...(o && kind ? { kind } : {}) };
  }
  const managed = MANAGED_FILE.exec(inner);
  if (managed) {
    const o = level?.objects.get(managed[1]);
    return { ...info, title: o?.name || path.posix.basename(managed[2]), kind: 'Managed file' };
  }
  return info;
}

/** The editor language a file inside the opened file is shown in, by its extension. */
export function rawEntryLanguage(entryPath: string): string {
  const name = entryPath.slice(entryPath.lastIndexOf('/') + 1).toLowerCase();
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'json') return 'json';
  if (ext === 'yaml' || ext === 'yml') return 'yaml';
  if (ext === 'js') return 'javascript';
  if (ext === 'css') return 'css';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'txt' || ext === 'properties' || ext === 'mf') return 'plaintext';
  if (ext === '' && !entryPath.includes('objects/')) return 'plaintext';
  // .xml, .bpmn, .xsd, .wsdl are XML.
  return 'xml';
}
