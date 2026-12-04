// Resolves object references inside a TWX export: the services and BPDs a
// call activity calls (objects/1.*.xml, objects/25.*.xml) and their classic
// signature, business object type names (objects/12.*.xml) and coach view
// names (the app's objects/64.*.xml, then the package.xml of the packed
// toolkits). Names come from the object XML first and from package.xml
// otherwise. Object files are parsed on first use and cached. Problems are
// issues; reading goes on.
//
// Forms verified on BAW 8.6.6 exports:
//   service signature  process/processParameter (processParameterId 2055.…,
//                      parameterType 1 input / 2 output, classId, isArrayOf, seq)
//   BPD signature      bpd/bpdParameter (bpdParameterId 2007.…, same children)
//   type references    "<dependency>/12.…", "/12.…", "12.…" and "itm.12.…"

import type { TwxIssue, TwxPackageInfo, TwxParameter, TwxRef } from './model';
import { classicSignature } from './activities';
import { readPackageXml } from './packageXml';
import { attr, childText, children, parseXml, type XmlElement } from './xml';

/**
 * System Data types by id, for exports that depend on System Data without
 * packing it (verified on the System Data toolkit 8.6.0.0_TC).
 */
export const SYSTEM_DATA_TYPES: Readonly<Record<string, string>> = {
  '12.db884a3c-c533-44b7-bb2d-47bec8ad4022': 'String',
  '12.83ff975e-8dbc-42e5-b738-fa8bc08274a2': 'Boolean',
  '12.3fa0d7a0-828a-4d60-99cc-db5ed143fc2d': 'Integer',
  '12.536b2aa5-a30f-4eca-87fa-3a28066753ee': 'Decimal',
  '12.68474ab0-d56f-47ee-b7e9-510b45a2a8be': 'Date',
  '12.d2e5a15a-ea53-4793-9e93-29af5bd80b13': 'NameValuePair',
  '12.8a176cc2-eebb-4310-a9c7-9bc62b3a8002': 'XMLElement',
};

/**
 * True when a service's name is one BAW generated from its id instead of a
 * name a person gave: the id itself ("1.4a2b6c8d-…", the client-side human
 * service of an inline user task), the id without its "1." prefix, or a
 * shortened copy of the id that ends with its last group (the service of an
 * undercover agent, e.g. "2b6c8d-ab-4def-80-1a2b3c4d5e6f" for
 * "1.4a2b6c8d-12ab-4def-8012-1a2b3c4d5e6f"). These objects have no other
 * name in their XML or in package.xml.
 */
export function isGeneratedServiceName(id: string, name: string | undefined): boolean {
  if (name === undefined) return false;
  const trimmed = name.trim();
  const bare = id.replace(/^\d+\./, '');
  if (trimmed === id || trimmed === bare) return true;
  const tail = bare.slice(bare.lastIndexOf('-') + 1);
  return tail.length >= 8 && /^[0-9a-f-]+$/i.test(trimmed) && trimmed.includes('-') && trimmed.toLowerCase().endsWith(`-${tail.toLowerCase()}`);
}

/** "dep/12.x" → "12.x", "itm.12.x" → "12.x"; a plain id stays as it is. */
export function localRef(ref: string): string {
  const id = ref.slice(ref.lastIndexOf('/') + 1).trim();
  return id.startsWith('itm.') ? id.slice('itm.'.length) : id;
}

/** A reference as written, with the object id it names and its toolkit prefix. */
export function parseRef(raw: string): TwxRef {
  const ref: TwxRef = { raw, id: localRef(raw) };
  const slash = raw.lastIndexOf('/');
  const prefix = slash > 0 ? raw.slice(0, slash).trim() : '';
  if (prefix) ref.toolkitPrefix = prefix;
  return ref;
}

/** What a call needs to know about the service or BPD it calls. */
export interface TwxCallee {
  /** Object id, e.g. "1.…" or "25.…". */
  id: string;
  /** Name from the object XML, else from package.xml, else the id. */
  name: string;
  objectKind: 'bpd' | 'service';
  /** processType of a service as written; undefined for a BPD. */
  processType?: string;
  /**
   * True for services BAW generates and names after their own id (the UI of
   * an inline user task, the service of an undercover agent); see
   * isGeneratedServiceName. `name` is then that generated name.
   */
  generated: boolean;
  /** The classic signature (inputs and outputs) in seq order. */
  parameters: TwxParameter[];
}

/** What the resolver reads from: the archive's preloaded objects and on-demand reads. */
export interface TwxResolverSource {
  /** Object XML read up front, by id. */
  preloaded: ReadonlyMap<string, string>;
  package?: TwxPackageInfo;
  /** Any object file; undefined when the archive has none. */
  readObjectXml?(id: string): Promise<string | undefined>;
  /** package.xml of every packed toolkit. */
  readToolkitPackages?(): Promise<{ packages: Array<{ entry: string; xml: string }>; issues: TwxIssue[] }>;
}

export class TwxResolver {
  private readonly parsed = new Map<string, XmlElement | null>();
  private readonly callees = new Map<string, TwxCallee | undefined>();
  private readonly viewNames = new Map<string, string | undefined>();
  private readonly declared = new Map<string, string | undefined>();
  private toolkitViews: Promise<Map<string, string>> | undefined;

  /**
   * @param issues where problems are reported (shared with the reader that owns the resolver)
   */
  constructor(
    private readonly source: TwxResolverSource,
    readonly issues: TwxIssue[] = [],
  ) {
    for (const o of source.package?.objects ?? []) this.declared.set(o.id, o.name);
  }

  /** The root element of a preloaded object file, or undefined when it is missing or unreadable. */
  element(id: string): XmlElement | undefined {
    if (!this.parsed.has(id)) {
      const xml = this.source.preloaded.get(id);
      let root: XmlElement | null = null;
      if (xml !== undefined) {
        try {
          root = parseXml(xml);
        } catch {
          root = null;
        }
      }
      this.parsed.set(id, root);
    }
    return this.parsed.get(id) ?? undefined;
  }

  /** The name package.xml declares for an object. */
  declaredName(id: string): string | undefined {
    return this.declared.get(id);
  }

  /** Name of an object from its XML, else from package.xml. */
  objectName(id: string): string | undefined {
    const typed = this.element(id)?.children[0];
    return attr(typed, 'name') ?? this.declared.get(id);
  }

  /** Name of a type reference (classId, classRef or itemSubjectRef): a business object of the export or a System Data type. */
  typeName(ref: string | undefined): string | undefined {
    if (!ref) return undefined;
    const id = localRef(ref);
    if (!id.startsWith('12.')) return undefined;
    return this.objectName(id) ?? SYSTEM_DATA_TYPES[id];
  }

  /** Ids of every preloaded service object (1.…), in archive order. */
  serviceIds(): string[] {
    return [...this.source.preloaded.keys()].filter((id) => id.startsWith('1.'));
  }

  /** The service (1.…) or BPD (25.…) a call activity calls; undefined when the export does not hold it. */
  callee(ref: string): TwxCallee | undefined {
    const id = localRef(ref);
    if (!this.callees.has(id)) this.callees.set(id, this.readCallee(id));
    return this.callees.get(id);
  }

  private readCallee(id: string): TwxCallee | undefined {
    const typed = this.element(id)?.children[0];
    const name = attr(typed, 'name') ?? this.declared.get(id);
    if (!typed && name === undefined) return undefined;
    if (id.startsWith('25.')) {
      return { id, name: name ?? id, objectKind: 'bpd', generated: false, parameters: classicSignature(children(typed, 'bpdParameter'), 'bpdParameterId') };
    }
    const processType = childText(typed, 'processType');
    return {
      id,
      name: name ?? id,
      objectKind: 'service',
      ...(processType !== undefined ? { processType } : {}),
      generated: isGeneratedServiceName(id, name ?? id),
      parameters: classicSignature(children(typed, 'processParameter'), 'processParameterId'),
    };
  }

  /**
   * Name of the coach view a control uses (viewUUID): the app's own coach
   * views (objects/64.*.xml, coachView@name, else package.xml), then the
   * package.xml of the packed toolkits, read only when needed. Undefined when
   * it does not resolve.
   */
  async coachViewName(ref: string): Promise<string | undefined> {
    const id = localRef(ref);
    if (!this.viewNames.has(id)) {
      let name = await this.appCoachViewName(id);
      if (name === undefined && this.source.readToolkitPackages) {
        this.toolkitViews ??= this.readToolkitViews();
        name = (await this.toolkitViews).get(id);
      }
      this.viewNames.set(id, name);
    }
    return this.viewNames.get(id);
  }

  private async appCoachViewName(id: string): Promise<string | undefined> {
    let xml = this.source.preloaded.get(id);
    if (xml === undefined && this.source.readObjectXml) {
      try {
        xml = await this.source.readObjectXml(id);
      } catch {
        this.issues.push({ code: 'object-unreadable', message: `objects/${id}.xml could not be read.`, objectId: id });
      }
    }
    if (xml !== undefined) {
      try {
        const view = parseXml(xml).children[0];
        if (view?.name === 'coachView' && attr(view, 'name')) return attr(view, 'name');
      } catch {
        // Fall back to the name package.xml declares.
      }
    }
    return this.declared.get(id);
  }

  private async readToolkitViews(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    let result: { packages: Array<{ entry: string; xml: string }>; issues: TwxIssue[] };
    try {
      result = await this.source.readToolkitPackages!();
    } catch (err) {
      this.issues.push({ code: 'toolkits-unreadable', message: `The packed toolkits could not be read (${(err as Error).message}).` });
      return out;
    }
    this.issues.push(...result.issues);
    for (const { xml } of result.packages) {
      try {
        for (const o of readPackageXml(xml).objects) {
          if (o.declaredType === 'coachView' && o.name && !out.has(o.id)) out.set(o.id, o.name);
        }
      } catch {
        this.issues.push({ code: 'toolkit-package-invalid', message: 'The package.xml of a packed toolkit could not be parsed.' });
      }
    }
    return out;
  }
}
