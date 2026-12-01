// The entry point of twx-kit: openTwx reads the archive index of a .twx at
// once (package.xml, the object list, the packed toolkits) and reads objects
// into the raw model on demand, each once (decision 3 of docs/design.md).
//
//   const twx = await openTwx('export.twx');
//   twx.archive.objects               every object: id, name, kind
//   await twx.readObject(id)           one object, read on first use and cached
//   await twx.readAll()                every object of the archive
//
// Services are read into TwxService. BPDs, business objects, EPVs,
// environment variables and UCAs are read as TwxUnknownObject for now (their
// readers follow); so is every kind the model does not read.

import type { TwxArchive, TwxIssue, TwxObjectEntry, TwxObjectModel, TwxPackageInfo, TwxUnknownObject } from './model';
import { readPackageXml } from './packageXml';
import { TwxResolver } from './resolver';
import { readService } from './serviceReader';
import { readTwxArchive, readTwxFile, type TwxArchiveContent, type TwxLimits } from './twxReader';
import { attr, parseXml, type XmlElement } from './xml';
import { DoctypeError } from './xmlGuard';

export interface OpenTwxOptions {
  /** Limits on the archive (file size, entry count, uncompressed sizes). */
  limits?: Partial<TwxLimits>;
  /** For bytes: the path or label kept in TwxArchive.path (default "memory.twx"). */
  path?: string;
  /** Keep the whole element of objects read as TwxUnknownObject in `raw` (off by default: coach views can be large). */
  keepRaw?: boolean;
}

/** Opens a .twx file (a path) or its bytes: the archive index at once, the objects on demand. */
export async function openTwx(source: string | Uint8Array, options: OpenTwxOptions = {}): Promise<TwxFile> {
  const content =
    typeof source === 'string'
      ? await readTwxFile(source, options.limits)
      : await readTwxArchive(source, options.path ?? 'memory.twx', options.limits);
  return TwxFile.fromContent(content, options);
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
  private toolkits: Promise<TwxPackageInfo[]> | undefined;

  private constructor(
    private readonly content: TwxArchiveContent,
    private readonly options: OpenTwxOptions,
  ) {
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
    this.toolkits ??= this.content.readToolkitPackages().then(({ packages, issues }) => {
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
    return this.toolkits;
  }

  private toModel(id: string, xml: string): TwxObjectModel | undefined {
    let root: XmlElement;
    try {
      root = parseXml(xml);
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
    if (entry?.kind === 'service' || id.startsWith('1.')) {
      const service = readService(root, id, this.readerIssues);
      if (service) return service;
    }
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
}
