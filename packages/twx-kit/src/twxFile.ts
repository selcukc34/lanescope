// The entry point of twx-kit: openTwx reads the archive index of a .twx at
// once (package.xml, the object list, the packed toolkits) and reads objects
// into the raw model on demand, each once (decision 3 of docs/design.md).
//
//   const twx = await openTwx('export.twx');
//   twx.archive.objects               every object: id, name, kind
//   await twx.readObject(id)           one object, read on first use and cached
//   await twx.readAll()                every object of the archive
//
// BPDs are read into TwxProcess, services into TwxService, business objects,
// EPVs, environment variable sets and UCAs into their own types. Every other
// kind (participants, coach views, managed assets, ...) is a TwxUnknownObject,
// with its whole element in `raw` only when asked for (keepRaw).
//
// Packed toolkits (toolkits/*.zip|twx) are read the same way, on demand:
//   twx.toolkits()                     every packed toolkit; nothing inflated
//   await twx.locate(ref)              where a reference points: the export or a toolkit
//   await toolkit.open()               the toolkit as a TwxFile of its own
//
// Node-free: openTwx here takes bytes only (twx-kit/core). The openTwx of the
// package root (./node) takes a file path as well.

import { readBpd } from './bpdReader';
import type {
  TwxArchive,
  TwxDependency,
  TwxIssue,
  TwxObjectEntry,
  TwxObjectKind,
  TwxObjectModel,
  TwxPackageInfo,
  TwxUnknownObject,
} from './model';
import { readBusinessObject, readEnvironmentVariables, readEpv, readUca } from './objectReaders';
import { objectKindOf, readPackageXml } from './packageXml';
import { parseRef, TwxResolver } from './resolver';
import { readService } from './serviceReader';
import { readTwxArchive, type TwxArchiveContent, type TwxLimits, type TwxToolkitContent } from './twxReader';
import { attr, parseXml, type XmlElement } from './xml';
import { DoctypeError } from './xmlGuard';

export interface OpenTwxOptions {
  /** Limits on the archive (file size, entry count, uncompressed sizes). */
  limits?: Partial<TwxLimits>;
  /** For bytes: the path or label kept in TwxArchive.path (default "memory.twx"). */
  path?: string;
  /** Keep the whole element of objects read as TwxUnknownObject in `raw` (off by default: coach views can be large; decision 11). */
  keepRaw?: boolean;
}

/** Opens the bytes of a .twx: the archive index at once, the objects on demand. Node-free (twx-kit/core); the package root's openTwx also takes a path. */
export async function openTwx(source: Uint8Array, options: OpenTwxOptions = {}): Promise<TwxFile> {
  return TwxFile.fromContent(await readTwxArchive(source, options.path ?? 'memory.twx', options.limits), options);
}

/** An opened export. Not plain data: TwxFile.archive and what readObject returns are. */
export class TwxFile {
  /** The archive index; its `issues` are the archive's own (unsafe entries, no package.xml). */
  readonly archive: TwxArchive;
  /** References, callee signatures, type and coach view names over this export. */
  readonly resolver: TwxResolver;
  private readonly readerIssues: TwxIssue[] = [];
  private readonly cache = new Map<string, Promise<TwxObjectModel | undefined>>();
  private readonly nowCache = new Map<string, TwxObjectModel | undefined>();
  private readonly entries: Map<string, TwxObjectEntry>;
  private packages: Promise<TwxPackageInfo[]> | undefined;
  private packed: TwxToolkit[] | undefined;
  /** The export whose toolkits this file sees: itself, or the export that packs this toolkit. */
  private readonly root: TwxFile;
  /** The packed toolkit this file is; undefined for an export. */
  readonly toolkit: TwxToolkit | undefined;

  private constructor(
    private readonly content: TwxArchiveContent,
    private readonly options: OpenTwxOptions,
    owner?: { root: TwxFile; toolkit: TwxToolkit },
  ) {
    this.root = owner?.root ?? this;
    this.toolkit = owner?.toolkit;
    this.archive = content.archive;
    this.entries = new Map(content.archive.objects.map((o) => [o.id, o]));
    this.resolver = new TwxResolver(
      {
        preloaded: content.preloaded,
        ...(content.archive.package ? { package: content.archive.package } : {}),
        readObjectXml: (id) => content.readObjectXml(id),
        readToolkitPackages: () => content.readToolkitPackages(),
      },
      this.readerIssues,
    );
  }

  /** Builds a TwxFile over an archive read with readTwxArchive or readTwxFile (twx-kit/archive). */
  static fromContent(content: TwxArchiveContent, options: OpenTwxOptions = {}): TwxFile {
    return new TwxFile(content, options);
  }

  /** Every issue so far: the archive's, then those of the objects and toolkits read, in reading order. */
  get issues(): TwxIssue[] {
    return [...this.archive.issues, ...this.readerIssues];
  }

  /** Issues of the objects and toolkits read so far (not the archive's own). */
  get readIssues(): readonly TwxIssue[] {
    return this.readerIssues;
  }

  /** Ids of the objects read up front (BPDs, services, business objects), in archive order. */
  preloadedIds(): string[] {
    return [...this.content.preloaded.keys()];
  }

  /** The XML of an object read up front; undefined for any other. */
  preloadedXml(id: string): string | undefined {
    return this.content.preloaded.get(id);
  }

  /** The XML of any object file; undefined when the archive has none. */
  objectXml(id: string): Promise<string | undefined> {
    return this.content.readObjectXml(id);
  }

  /**
   * An object read up front, read into the model now (synchronously) and
   * cached; undefined when it is not one, or cannot be parsed (an issue).
   */
  readObjectNow(id: string): TwxObjectModel | undefined {
    if (!this.nowCache.has(id)) {
      const xml = this.content.preloaded.get(id);
      this.nowCache.set(id, xml === undefined ? undefined : this.toModel(id, xml));
    }
    return this.nowCache.get(id);
  }

  /** An object read into the model on first use and cached; undefined when the archive has none or it cannot be parsed (an issue). */
  readObject(id: string): Promise<TwxObjectModel | undefined> {
    let pending = this.cache.get(id);
    if (!pending) {
      pending = this.content.preloaded.has(id)
        ? Promise.resolve(this.readObjectNow(id))
        : this.content.readObjectXml(id).then((xml) => (xml === undefined ? undefined : this.toModel(id, xml)));
      this.cache.set(id, pending);
    }
    return pending;
  }

  /** Every object file of the archive read into the model, in TwxArchive.objects order (those that cannot be parsed left out). */
  async readAll(): Promise<TwxObjectModel[]> {
    const out: TwxObjectModel[] = [];
    for (const entry of this.archive.objects) {
      if (!entry.inArchive) continue;
      const model = await this.readObject(entry.id);
      if (model) out.push(model);
    }
    return out;
  }

  /** package.xml of each packed toolkit, read once; fills TwxArchive.packedToolkits[].package. */
  toolkitPackages(): Promise<TwxPackageInfo[]> {
    this.packages ??= this.content.readToolkitPackages().then(({ packages, issues }) => {
      this.readerIssues.push(...issues);
      const out: TwxPackageInfo[] = [];
      for (const { entry, xml } of packages) {
        try {
          const info = readPackageXml(xml);
          out.push(info);
          const toolkit = this.archive.packedToolkits.find((t) => t.entry === entry);
          if (toolkit) toolkit.package = info;
        } catch {
          this.readerIssues.push({ code: 'toolkit-package-invalid', message: 'The package.xml of a packed toolkit could not be parsed.' });
        }
      }
      return out;
    });
    return this.packages;
  }

  /**
   * The toolkits packed in this export (toolkits/*.zip|twx), in entry name
   * order, each read only when asked for: listing them inflates nothing.
   * Empty for an export that packs none, and for a toolkit (toolkits packed
   * inside a toolkit are not read: an issue of that toolkit).
   */
  toolkits(): readonly TwxToolkit[] {
    if (this.toolkit) return [];
    this.packed ??= this.archive.packedToolkits.map((t) => {
      const loader = this.content.toolkitContent?.(t.entry);
      const snapshotId = snapshotIdOf(t.entry);
      const dependency = snapshotId !== undefined ? this.archive.package?.dependencies.find((d) => d.snapshot.id === snapshotId) : undefined;
      const host: TwxToolkitHost = {
        packed: t,
        open: (content, toolkit) => new TwxFile(content, this.options, { root: this, toolkit }),
        report: (issue) => this.readerIssues.push(issue),
      };
      return new TwxToolkit(t.entry, snapshotId, dependency, loader, host);
    });
    return this.packed;
  }

  /**
   * Where a reference ("1.…", "/1.…", "<prefix>/1.…", "itm.12.…") points,
   * seen from this file. A reference with the prefix of one of this file's
   * dependencies looks in the toolkit packed for that dependency's snapshot,
   * then in the other packed toolkits. Any other reference looks in this
   * file first, then in the toolkits of its dependencies (package.xml
   * order), then in the other packed toolkits (entry name order). Seen from
   * a toolkit, "this file" is that toolkit and the other toolkits are its
   * export's. Only the index (package.xml and the object list) of the
   * toolkits looked in is read; none is opened. Undefined when nothing
   * holds the object, e.g. in an export that packs no toolkits.
   */
  async locate(ref: string): Promise<TwxLocation | undefined> {
    const { id, toolkitPrefix } = parseRef(ref);
    if (!id) return undefined;
    const all = this.root.toolkits();
    const dependencyOf = (prefix: string) => this.archive.package?.dependencies.find((d) => d.prefix === prefix);
    const others = async (first: ReadonlyArray<TwxToolkit | undefined>): Promise<TwxLocation | undefined> => {
      const tried = new Set<TwxToolkit>(this.toolkit ? [this.toolkit] : []);
      for (const t of [...first, ...all]) {
        if (!t || tried.has(t)) continue;
        tried.add(t);
        const hit = await t.locateOwn(id);
        if (hit) return hit;
      }
      return undefined;
    };
    const named = toolkitPrefix !== undefined ? dependencyOf(toolkitPrefix) : undefined;
    if (named) return others([await this.root.toolkitOfSnapshot(named.snapshot.id)]);
    const own = this.entries.get(id);
    if (own) {
      if (this.toolkit) return this.toolkit.locationOf(own);
      return { scope: 'app', id, key: id, kind: own.kind, inArchive: own.inArchive, ...(own.name !== undefined ? { name: own.name } : {}) };
    }
    const dependencies: Array<TwxToolkit | undefined> = [];
    for (const d of this.archive.package?.dependencies ?? []) dependencies.push(await this.root.toolkitOfSnapshot(d.snapshot.id));
    return others(dependencies);
  }

  /** The packed toolkit of a snapshot ("2064.…"): by its entry name, else by the snapshot its package.xml names. */
  private async toolkitOfSnapshot(snapshotId: string | undefined): Promise<TwxToolkit | undefined> {
    if (snapshotId === undefined) return undefined;
    const all = this.toolkits();
    const byName = all.find((t) => t.snapshotId === snapshotId);
    if (byName) return byName;
    for (const t of all) {
      if (t.snapshotId !== undefined) continue;
      if ((await t.readIndex())?.package?.snapshot?.id === snapshotId) return t;
    }
    return undefined;
  }

  private toModel(id: string, xml: string): TwxObjectModel | undefined {
    let root: XmlElement;
    try {
      // An object read up front may already be parsed by the resolver (callees, type names): parse it once.
      root = (this.content.preloaded.has(id) ? this.resolver.element(id) : undefined) ?? parseXml(xml);
    } catch (err) {
      const doctype = err instanceof DoctypeError;
      this.readerIssues.push({
        code: doctype ? 'doctype' : 'unreadable-object',
        message: doctype ? `objects/${id}.xml has a DOCTYPE declaration and is not read.` : `objects/${id}.xml is not well-formed XML and is not read.`,
        objectId: id,
      });
      return undefined;
    }
    const entry = this.entries.get(id);
    const model = this.readTyped(entry?.kind ?? objectKindOf(id), root, id);
    if (model) return model;
    const typed = root.children[0] ?? root;
    const unknown: TwxUnknownObject = {
      kind: 'unknown',
      id,
      name: attr(typed, 'name') ?? entry?.name ?? '',
      objectKind: entry?.kind ?? 'unknown',
      element: typed.name,
    };
    if (this.options.keepRaw) unknown.raw = typed;
    return unknown;
  }

  /** An object of a kind the model reads; undefined for other kinds, or when the file holds no element of its kind. */
  private readTyped(kind: TwxObjectEntry['kind'], root: XmlElement, id: string): TwxObjectModel | undefined {
    switch (kind) {
      case 'service':
        return readService(root, id, this.readerIssues);
      case 'bpd':
        // Sub-process diagram objects are BPD objects read up front, like the BPDs.
        return readBpd(root, id, this.readerIssues, (other) => this.content.preloaded.get(other));
      case 'businessObject':
        return readBusinessObject(root, id);
      case 'epv':
        return readEpv(root, id);
      case 'environmentVariables':
        return readEnvironmentVariables(root, id);
      case 'uca':
        return readUca(root, id);
      default:
        return undefined;
    }
  }
}

/** What a packed toolkit needs from the export that packs it. */
interface TwxToolkitHost {
  /** The export's entry for it in TwxArchive.packedToolkits (its `package` is set once read). */
  packed: TwxArchive['packedToolkits'][number];
  open(content: TwxArchiveContent, toolkit: TwxToolkit): TwxFile;
  report(issue: TwxIssue): void;
}

/** Where a reference points: an object of the export, or of one of its packed toolkits. */
export type TwxLocation =
  | {
      scope: 'app';
      /** Object id, e.g. "1.…". */
      id: string;
      /** Identity of the object among the export and its toolkits: the id itself. */
      key: string;
      kind: TwxObjectKind;
      /** False when package.xml declares the object but its file is not in the archive (it cannot be read). */
      inArchive: boolean;
      /** Name package.xml declares, when it does. */
      name?: string;
    }
  | {
      scope: 'toolkit';
      toolkit: TwxToolkit;
      id: string;
      /** Identity of the object among the export and its toolkits: "<toolkit entry>#<id>" (the same id may be in two toolkits). */
      key: string;
      kind: TwxObjectKind;
      inArchive: boolean;
      name?: string;
    };

/** "toolkits/2064.….zip" → "2064.…"; undefined for an entry not named after a snapshot. */
function snapshotIdOf(entry: string): string | undefined {
  const m = /^toolkits\/(2064\.[^/]+)\.(?:zip|twx)$/i.exec(entry);
  return m?.[1];
}

/**
 * A toolkit packed in an export, read on demand: listing it reads nothing,
 * its index (package.xml, the object list) is read when an object is looked
 * for in it, and open() reads it into a TwxFile of its own. Each is read
 * once, under what the export left of its limits. A toolkit that cannot be
 * read is an issue of the export ("toolkit-unreadable"); the export and the
 * other toolkits are read as before.
 */
export class TwxToolkit {
  private index: Promise<TwxArchive | undefined> | undefined;
  private file: Promise<TwxFile | undefined> | undefined;
  private current: 'closed' | 'indexed' | 'open' | 'failed' = 'closed';
  private failed = false;

  /** @internal Built by TwxFile.toolkits(). */
  constructor(
    /** Entry name, e.g. "toolkits/2064.….zip". */
    readonly entry: string,
    /** The snapshot the entry is named after ("2064.…"), when it is. */
    readonly snapshotId: string | undefined,
    /** The dependency of the export's package.xml on this snapshot: prefix, project (name, acronym, isToolkit), snapshot. Undefined for a toolkit the export depends on only through another toolkit. */
    readonly dependency: TwxDependency | undefined,
    private readonly loader: TwxToolkitContent | undefined,
    private readonly host: TwxToolkitHost,
  ) {}

  /** "closed" (nothing read), "indexed" (package.xml and the object list), "open" (read into a TwxFile) or "failed". */
  get state(): 'closed' | 'indexed' | 'open' | 'failed' {
    return this.current;
  }

  /** The toolkit's archive index (package.xml, the object list); no object file is inflated. Undefined when it cannot be read (an issue of the export). */
  readIndex(): Promise<TwxArchive | undefined> {
    this.index ??= (this.file ?? Promise.resolve(undefined)).then(async (opened) => {
      if (opened) return opened.archive;
      const content = await this.load((l) => l.index());
      if (!content) return undefined;
      if (this.current === 'closed') this.current = 'indexed';
      if (content.archive.package && !this.host.packed.package) this.host.packed.package = content.archive.package;
      return content.archive;
    });
    return this.index;
  }

  /** The toolkit's package.xml; undefined when it has none or cannot be read. */
  async package(): Promise<TwxPackageInfo | undefined> {
    return (await this.readIndex())?.package;
  }

  /** The toolkit read into a TwxFile of its own (same readers and resolver as the export's), once. Undefined when it cannot be read (an issue of the export). */
  open(): Promise<TwxFile | undefined> {
    this.file ??= this.load((l) => l.read()).then((content) => {
      if (!content) return undefined;
      this.current = 'open';
      return this.host.open(content, this);
    });
    return this.file;
  }

  /** The identity of one of this toolkit's objects among the export and its toolkits. */
  objectKey(id: string): string {
    return `${this.entry}#${id}`;
  }

  /** @internal Where an object of this toolkit is; undefined when the toolkit does not hold it. */
  async locateOwn(id: string): Promise<TwxLocation | undefined> {
    const entry = (await this.readIndex())?.objects.find((o) => o.id === id);
    return entry ? this.locationOf(entry) : undefined;
  }

  /** @internal */
  locationOf(entry: TwxObjectEntry): TwxLocation {
    return {
      scope: 'toolkit',
      toolkit: this,
      id: entry.id,
      key: this.objectKey(entry.id),
      kind: entry.kind,
      inArchive: entry.inArchive,
      ...(entry.name !== undefined ? { name: entry.name } : {}),
    };
  }

  private async load(read: (loader: TwxToolkitContent) => Promise<TwxArchiveContent>): Promise<TwxArchiveContent | undefined> {
    if (this.failed) return undefined;
    try {
      if (!this.loader) throw new Error(`The packed toolkit ${this.entry} could not be read (no reader for it).`);
      return await read(this.loader);
    } catch (err) {
      if (!this.failed) {
        this.failed = true;
        this.current = 'failed';
        this.host.report({ code: 'toolkit-unreadable', message: (err as Error).message });
      }
      return undefined;
    }
  }
}
