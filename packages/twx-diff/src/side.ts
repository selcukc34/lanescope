// One side of a comparison: an opened export (or a packed toolkit opened on
// its own), with what the comparison asks of it: its objects, their models,
// the identity and name of a reference, and who calls whom.
//
// Reference identity (refKey), comparable between the two sides:
//   sys:<id>                 a System Data type (SYSTEM_DATA_TYPES)
//   tk:<project>:<id>        an object of a toolkit, by the toolkit's project
//                            (from the dependency its prefix names)
//   app:<id>                 an object of this file
//   ref:<id>                 anything else (a toolkit object without a prefix)
// An app key is mapped through the object matching before it is compared
// (see PairContext in compare.ts).

import { htmlToPlainText, SYSTEM_DATA_TYPES, type TwxFile, type TwxNode, type TwxObjectEntry, type TwxObjectModel, type TwxRef } from 'twx-kit/core';
import type { CallerRef, DiffIssue } from './types';

export interface NamedTwx {
  /** File name of the export (a directory part is dropped). */
  fileName: string;
  file: TwxFile;
}

/** The project key of a toolkit: its project id, else its short name, else the snapshot id. */
export function projectKey(project: { id?: string; shortName?: string } | undefined, snapshotId?: string): string {
  return project?.id || project?.shortName || snapshotId || 'unknown';
}

export class Side {
  readonly entries: Map<string, TwxObjectEntry>;
  private readonly prefixes = new Map<string, { key: string; name: string }>();
  private readonly names = new Map<string, string>();
  private readonly scopes = new Map<string, string>();
  private callers: Promise<Map<string, CallerRef[]>> | undefined;

  constructor(
    readonly role: 'base' | 'head',
    readonly file: TwxFile,
  ) {
    this.entries = new Map(file.archive.objects.map((o) => [o.id, o]));
    for (const d of file.archive.package?.dependencies ?? []) {
      if (d.prefix) this.prefixes.set(d.prefix, { key: projectKey(d.project, d.snapshot.id), name: d.project.name ?? d.project.shortName ?? d.prefix });
    }
  }

  /** The object read into the model; undefined when it is not in the archive or cannot be parsed. */
  model(id: string): Promise<TwxObjectModel | undefined> {
    return this.file.readObject(id);
  }

  /** True for a sub-process diagram object (25.<sub-process id> with parentBpdId): part of its BPD, not listed on its own. */
  isSubProcessDiagram(id: string): boolean {
    if (!id.startsWith('25.')) return false;
    return /<parentBpdId>\s*[^<\s]/.test(this.file.preloadedXml(id) ?? '');
  }

  /** The objects compared: every object but sub-process diagram objects, in archive order. */
  listed(): TwxObjectEntry[] {
    return this.file.archive.objects.filter((o) => !this.isSubProcessDiagram(o.id));
  }

  /** Identity of a reference, comparable between sides (see the header). */
  refKey(ref: TwxRef): string {
    if (SYSTEM_DATA_TYPES[ref.id] !== undefined) return `sys:${ref.id}`;
    const tk = ref.toolkitPrefix !== undefined ? this.prefixes.get(ref.toolkitPrefix) : undefined;
    if (tk) return `tk:${tk.key}:${ref.id}`;
    if (this.entries.has(ref.id)) return `app:${ref.id}`;
    return `ref:${ref.id}`;
  }

  /** Reads what refName and refScope need for references outside this file (toolkit objects); app objects need nothing. */
  async prefetch(refs: Iterable<TwxRef | undefined>): Promise<void> {
    for (const ref of refs) {
      if (!ref || this.names.has(ref.raw)) continue;
      const key = this.refKey(ref);
      if (key.startsWith('app:') || key.startsWith('sys:')) continue;
      const location = await this.file.locate(ref.raw);
      if (!location) {
        this.names.set(ref.raw, ref.id);
        continue;
      }
      this.names.set(ref.raw, location.name ?? ref.id);
      if (location.scope === 'toolkit') {
        const project = location.toolkit.dependency?.project ?? (await location.toolkit.package())?.project;
        this.scopes.set(ref.raw, project?.name ?? project?.shortName ?? 'toolkit');
      }
    }
  }

  /** The name of the object a reference names: an app object's, a System Data type's, a toolkit object's (after prefetch), else the id. */
  refName(ref: TwxRef | undefined): string | undefined {
    if (!ref) return undefined;
    const system = SYSTEM_DATA_TYPES[ref.id];
    if (system !== undefined) return system;
    const key = this.refKey(ref);
    if (key.startsWith('app:')) return this.objectName(ref.id);
    return this.names.get(ref.raw) ?? ref.id;
  }

  /** "app", "System Data" or the toolkit's name. */
  refScope(ref: TwxRef): string {
    if (SYSTEM_DATA_TYPES[ref.id] !== undefined) return 'System Data';
    const key = this.refKey(ref);
    if (key.startsWith('app:')) return 'app';
    const tk = ref.toolkitPrefix !== undefined ? this.prefixes.get(ref.toolkitPrefix) : undefined;
    return tk?.name ?? this.scopes.get(ref.raw) ?? 'toolkit';
  }

  /** An object's name: package.xml's, else the object XML's, else the id. */
  objectName(id: string): string {
    return this.entries.get(id)?.name ?? this.file.resolver.objectName(id) ?? id;
  }

  /** Every element that calls an object of this file, by refKey ("app:<id>"), each list in a stable order. */
  callerIndex(): Promise<Map<string, CallerRef[]>> {
    this.callers ??= this.buildCallers();
    return this.callers;
  }

  private async buildCallers(): Promise<Map<string, CallerRef[]>> {
    const index = new Map<string, CallerRef[]>();
    const add = (ref: TwxRef | undefined, caller: CallerRef) => {
      if (!ref) return;
      const key = this.refKey(ref);
      const list = index.get(key);
      if (list) list.push(caller);
      else index.set(key, [caller]);
    };
    for (const entry of this.listed()) {
      if (entry.kind !== 'bpd' && entry.kind !== 'service' && entry.kind !== 'uca') continue;
      const model = await this.model(entry.id);
      if (!model) continue;
      const objectName = entry.name ?? model.name;
      if (model.kind === 'uca') {
        add(model.service, { objectId: entry.id, objectName, objectKind: 'uca', location: [objectName], via: 'uca' });
        continue;
      }
      if (model.kind !== 'bpd' && model.kind !== 'service') continue;
      const byId = new Map(model.nodes.map((n) => [n.id, n]));
      for (const node of model.nodes) {
        const location = [objectName, ...enclosingNames(node, byId), displayName(node.name)];
        const base = { objectId: entry.id, objectName, objectKind: entry.kind, elementId: node.id, elementName: node.name, location };
        if (node.kind === 'call') add(node.calledElement, { ...base, via: 'call' });
        if (node.kind === 'integration') add(node.externalService, { ...base, via: 'integration' });
        if (node.kind === 'event') for (const d of node.definitions) if (d.kind === 'message') add(d.uca, { ...base, via: 'message' });
      }
    }
    for (const list of index.values()) list.sort((a, b) => compareText(a.location.join('\u0000'), b.location.join('\u0000')) || compareText(a.elementId ?? '', b.elementId ?? ''));
    return index;
  }

  /** The file's issues as the result reports them. */
  issues(): DiffIssue[] {
    return this.file.issues.map((i) => ({ side: this.role, code: i.code, message: i.message, ...(i.objectId !== undefined ? { objectId: i.objectId } : {}) }));
  }
}

/** Names of the sub-processes around a node, outermost first. */
export function enclosingNames(node: { parentId?: string }, byId: Map<string, TwxNode>): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let at = node.parentId;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const parent = byId.get(at);
    if (!parent) break;
    chain.unshift(displayName(parent.name));
    at = parent.parentId;
  }
  return chain;
}

/** A name as shown: trimmed, else "(unnamed)". */
export function displayName(name: string | undefined): string {
  const trimmed = (name ?? '').trim();
  return trimmed || '(unnamed)';
}

/** Plain text of a documentation fragment, on one line. */
export function plainDocumentation(html: string | undefined): string {
  return html ? htmlToPlainText(html).replace(/\s+/g, ' ').trim() : '';
}

/** Code-unit order: the same on every machine and locale. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
