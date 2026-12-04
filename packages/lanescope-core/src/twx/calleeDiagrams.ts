// The diagrams of the services a TWX export calls, read when the viewer
// first opens them (not when the export is read; twx-kit reads each object
// into the raw model on first use) and cached for the life of the package:
// a reload of the file reads a new package with a new cache.
//
// Packed toolkits (toolkits/*.zip) are read the same way, on demand, through
// twx-kit: a toolkit's BPDs and services are levels keyed "<entry>#<id>"
// (toolkitKey), converted with the same readers as the export's, each
// toolkit opened once, with its own conversion context. Nothing of a toolkit
// is read before a call into it is located, a level of it is opened, or the
// Explorer tree or the search asks for its contents.

import {
  parseLevelKey,
  toolkitKey,
  type CalleeDiagram,
  type CalleeDiagramSource,
  type CalleeInternals,
  type CalleeOpenability,
  type CallTarget,
  type Process,
  type ServiceEntry,
  type ToolkitContents,
  type ToolkitRef,
  toolkitLabel,
} from '../model/model';
import { isGeneratedServiceName, localRef, type TwxFile, type TwxToolkit } from 'twx-kit/core';
import { readBpd } from './bpdReader';
import { toolkitWarning, TwxConversion } from './context';
import { generatedServiceName } from './generatedNames';
import { readServiceDiagram } from './serviceReader';

/** processType of the services that have a diagram. */
const DIAGRAM_TYPES = new Set(['10', '12']);
const EXTERNAL_SERVICE = '11';

export class TwxCalleeDiagrams implements CalleeDiagramSource {
  private readonly cache = new Map<string, Promise<CalleeDiagram | undefined>>();
  /** Each toolkit's conversion context, by entry: the toolkit opened once. */
  private readonly toolkitContexts = new Map<string, Promise<TwxConversion | undefined>>();
  /** The contexts of the toolkits opened so far (for synchronous answers). */
  private readonly opened = new Map<string, TwxConversion>();
  /** Names of the toolkit objects located or listed so far, by level key. */
  private readonly toolkitNames = new Map<string, string>();
  /** Toolkit warnings, each toolkit once. */
  private readonly warnings: string[] = [];
  private readonly warnedToolkits = new Set<string>();
  private seenRootIssues = 0;

  constructor(private readonly resolver: TwxConversion) {}

  private get file(): TwxFile {
    return this.resolver.file;
  }

  list(): ServiceEntry[] {
    const out: ServiceEntry[] = [];
    for (const id of this.resolver.serviceIds()) {
      const callee = this.resolver.callee(id);
      if (callee) out.push({ id, name: callee.name, kind: entryKind(callee) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  key(ref: string): string {
    // A reference with a toolkit dependency's prefix is not an object of the export.
    return this.resolver.isToolkitRef(ref) ? ref : localRef(ref);
  }

  name(key: string): string | undefined {
    const { entry, id } = parseLevelKey(key);
    if (entry !== undefined) return this.toolkitNames.get(key) ?? this.opened.get(entry)?.callee(id)?.name;
    return this.resolver.callee(key)?.name;
  }

  openability(key: string): CalleeOpenability {
    const { entry, id } = parseLevelKey(key);
    if (entry === undefined) return this.resolver.isToolkitRef(key) ? { openable: false, reason: 'Not in this export' } : openabilityIn(this.resolver, localRef(key));
    const ctx = this.opened.get(entry);
    // Not opened yet: whether it has a diagram is known once it is read.
    if (!ctx) return { openable: true };
    return id.startsWith('25.') ? (ctx.hasObject(id) ? { openable: true } : { openable: false, reason: 'Not in this export' }) : openabilityIn(ctx, id);
  }

  read(key: string): Promise<CalleeDiagram | undefined> {
    const { entry, id } = parseLevelKey(key);
    const cacheKey = entry !== undefined ? key : localRef(key);
    let pending = this.cache.get(cacheKey);
    if (!pending) {
      pending =
        entry !== undefined
          ? this.loadToolkitObject(entry, id)
          : this.resolver.isToolkitRef(key)
            ? Promise.resolve(undefined)
            : this.load(this.resolver, localRef(key));
      this.cache.set(cacheKey, pending);
    }
    return pending;
  }

  async locate(ref: string, from?: string): Promise<CallTarget | undefined> {
    const entry = from !== undefined ? parseLevelKey(from).entry : undefined;
    const file = entry !== undefined ? (await this.toolkitContext(entry))?.file : this.file;
    if (!file) return undefined;
    const location = await file.locate(ref);
    this.takeToolkitIssues();
    if (!location) return undefined;
    if (location.scope === 'app') {
      // package.xml names a generated service after its id: the viewer's name wins.
      const callee = location.kind === 'service' ? this.resolver.callee(location.id) : undefined;
      const name = callee?.generated ? callee.name : (location.name ?? callee?.name);
      return { key: location.key, id: location.id, objectKind: location.kind, inArchive: location.inArchive, ...(name !== undefined ? { name } : {}) };
    }
    const toolkit = await this.toolkitInfo(location.toolkit.entry);
    let name = location.name;
    if (location.kind === 'service' && isGeneratedServiceName(location.id, name)) {
      // Named after its id: the toolkit's own name for it once the toolkit is open, else its kind.
      name = this.opened.get(location.toolkit.entry)?.callee(location.id)?.name ?? generatedServiceName('Service', []);
    } else if (name !== undefined) {
      this.toolkitNames.set(location.key, name);
    }
    return {
      key: location.key,
      id: location.id,
      objectKind: location.kind,
      inArchive: location.inArchive,
      ...(name !== undefined ? { name } : {}),
      ...(toolkit ? { toolkit } : {}),
    };
  }

  toolkits(): ToolkitRef[] {
    return this.file.toolkits().map((t) => toolkitRef(t, this.file));
  }

  async toolkitInfo(entry: string): Promise<ToolkitRef | undefined> {
    const toolkit = this.file.toolkits().find((t) => t.entry === entry);
    if (!toolkit) return undefined;
    // The toolkit's own package.xml names it even when the export depends on it only through another toolkit.
    await toolkit.readIndex();
    this.takeToolkitIssues();
    return toolkitRef(toolkit, this.file);
  }

  async toolkitContents(entry: string): Promise<ToolkitContents | undefined> {
    const ctx = await this.toolkitContext(entry);
    const toolkit = ctx ? await this.toolkitInfo(entry) : undefined;
    if (!ctx || !toolkit) return undefined;
    const processes: ServiceEntry[] = [];
    for (const id of ctx.file.preloadedIds()) {
      if (!id.startsWith('25.')) continue;
      const raw = ctx.file.readObjectNow(id);
      // Sub-process diagram objects are drawn inside their BPD.
      if (raw?.kind !== 'bpd' || raw.parentBpdId !== undefined || !raw.hasModel) continue;
      const key = toolkitKey(entry, id);
      const name = raw.name || id;
      this.toolkitNames.set(key, name);
      processes.push({ id: key, name, kind: 'Process' });
    }
    const services: ServiceEntry[] = [];
    for (const id of ctx.serviceIds()) {
      const callee = ctx.callee(id);
      if (!callee) continue;
      const key = toolkitKey(entry, id);
      this.toolkitNames.set(key, callee.name);
      services.push({ id: key, name: callee.name, kind: entryKind(callee) });
    }
    const byName = (a: ServiceEntry, b: ServiceEntry) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    return { toolkit, processes: processes.sort(byName), services: services.sort(byName) };
  }

  toolkitWarnings(): string[] {
    this.takeToolkitIssues();
    return [...this.warnings];
  }

  /** The conversion context of a toolkit: the toolkit opened once; undefined when it cannot be read. */
  private toolkitContext(entry: string): Promise<TwxConversion | undefined> {
    let pending = this.toolkitContexts.get(entry);
    if (!pending) {
      pending = (async () => {
        const toolkit = this.file.toolkits().find((t) => t.entry === entry);
        const file = toolkit ? await toolkit.open() : undefined;
        if (!file) {
          this.takeToolkitIssues();
          return undefined;
        }
        const ctx = new TwxConversion(file);
        await ctx.nameGeneratedServices();
        this.opened.set(entry, ctx);
        this.takeToolkitIssues();
        return ctx;
      })();
      this.toolkitContexts.set(entry, pending);
    }
    return pending;
  }

  private async loadToolkitObject(entry: string, id: string): Promise<CalleeDiagram | undefined> {
    const ctx = await this.toolkitContext(entry);
    if (!ctx) return undefined;
    const toolkit = (await this.toolkitInfo(entry))!;
    let diagram: CalleeDiagram | undefined;
    if (id.startsWith('25.')) {
      if (!ctx.hasObject(id)) return undefined;
      const result = readBpd(id, ctx);
      if (result.kind !== 'process') return undefined;
      await ctx.resolveControlTypes(ctx.readInternals());
      diagram = { process: result.process, warnings: [...result.warnings, ...ctx.warnings] };
    } else {
      diagram = await this.load(ctx, id);
    }
    if (!diagram) return undefined;
    this.toolkitNames.set(toolkitKey(entry, id), diagram.process.name || id);
    const process: Process = { ...diagram.process, toolkit };
    return { process, warnings: diagram.warnings };
  }

  private async load(ctx: TwxConversion, id: string): Promise<CalleeDiagram | undefined> {
    if (!openabilityIn(ctx, id).openable) return undefined;
    const warnings: string[] = [];
    const process = readServiceDiagram(id, ctx, warnings);
    if (!process) return undefined;
    // Name the control types of the coaches drawn here and of those inside the services it calls.
    const coaches = process.nodes.flatMap((n) => (n.coach ? [n.coach] : []));
    const insides: CalleeInternals[] = [
      { steps: [], flows: [], coaches },
      ...process.nodes.flatMap((n) => (n.calledElement?.internals ? [n.calledElement.internals] : [])),
    ];
    const before = ctx.warnings.length;
    await ctx.resolveControlTypes(insides);
    warnings.push(...ctx.warnings.slice(before));
    return { process, warnings };
  }

  /** New problems with the packed toolkits, as warnings: once per toolkit (also against the conversion's own). */
  private takeToolkitIssues(): void {
    const issues = this.file.readIssues;
    const label = (entry: string) => {
      const t = this.file.toolkits().find((x) => x.entry === entry);
      return t ? toolkitLabel(toolkitRef(t, this.file)) : entry;
    };
    for (; this.seenRootIssues < issues.length; this.seenRootIssues++) {
      const issue = issues[this.seenRootIssues];
      const found = toolkitWarning(issue);
      if (found) this.addWarning(found.entry, toolkitWarning(issue, undefined, label(found.entry))!.text);
    }
    for (const [entry, ctx] of this.opened) {
      for (const issue of ctx.file.archive.issues) {
        const found = toolkitWarning(issue, entry, label(entry));
        if (found) this.addWarning(`${entry}|nested`, found.text);
      }
    }
  }

  private addWarning(key: string, text: string): void {
    if (this.warnedToolkits.has(key) || this.resolver.hasToolkitWarning(key)) return;
    this.warnedToolkits.add(key);
    this.warnings.push(text);
  }
}

/** Whether a service of a conversion context opens as a diagram. */
function openabilityIn(ctx: TwxConversion, id: string): CalleeOpenability {
  const callee = id.startsWith('1.') && ctx.hasObject(id) ? ctx.callee(id) : undefined;
  if (!callee) return { openable: false, reason: 'Not in this export' };
  if (callee.processType === EXTERNAL_SERVICE) return { openable: false, reason: 'External service' };
  if (callee.processType !== undefined && DIAGRAM_TYPES.has(callee.processType)) return { openable: true };
  return { openable: false, reason: `${callee.kind}: no diagram` };
}

/** A packed toolkit as the viewer names it: from its own package.xml once read (its index), else from the export's dependency on it. */
function toolkitRef(t: TwxToolkit, file: TwxFile): ToolkitRef {
  const pkg = file.archive.packedToolkits.find((p) => p.entry === t.entry)?.package;
  const name = pkg?.project.name ?? t.dependency?.project.name ?? t.entry.slice(t.entry.lastIndexOf('/') + 1);
  const shortName = pkg?.project.shortName ?? t.dependency?.project.shortName;
  const snapshot = pkg?.snapshot?.name ?? t.dependency?.snapshot.name;
  return { entry: t.entry, name, ...(shortName ? { shortName } : {}), ...(snapshot ? { snapshot } : {}) };
}

/** A service's kind as lists show it: "…, generated" for a service BAW generated (named after its owner). */
function entryKind(callee: { kind: string; generated: boolean }): string {
  return callee.generated ? `${callee.kind}, generated` : callee.kind;
}
