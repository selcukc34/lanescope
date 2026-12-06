// Entry points of the comparison (Node-free): two exports as bytes, two
// opened exports of one app, or two sets of exports paired by app.

import { openTwx, type TwxFile, type TwxLimits, type TwxObjectKind, type TwxPackageInfo } from 'twx-kit/core';
import { appKey, assertSameApp, fileNameOf, pairExports } from './identity';
import { diffObjects } from './objects';
import { Side, type NamedTwx } from './side';
import { diffToolkits } from './toolkits';
import { SCHEMA_VERSION, type AppDiff, type DiffIssue, type ExportHeader, type TwxDiffOptions, type TwxDiffResult } from './types';

export interface DiffBytesOptions extends TwxDiffOptions {
  /** File names shown for the two exports (a directory part is dropped). */
  baseName?: string;
  headName?: string;
  limits?: Partial<TwxLimits>;
}

function header(t: NamedTwx): ExportHeader {
  const pkg = t.file.archive.package;
  const objectsByKind: Partial<Record<TwxObjectKind, number>> = {};
  for (const o of t.file.archive.objects) objectsByKind[o.kind] = (objectsByKind[o.kind] ?? 0) + 1;
  return {
    fileName: fileNameOf(t.fileName),
    ...(pkg?.project.id ? { projectId: pkg.project.id } : {}),
    ...(pkg?.branch?.name ? { branch: pkg.branch.name } : {}),
    ...(pkg?.snapshot?.name ? { snapshot: pkg.snapshot.name } : {}),
    ...(pkg?.format.buildVersion ? { buildVersion: pkg.format.buildVersion } : {}),
    ...(pkg?.format.fixPack ? { fixPack: pkg.format.fixPack } : {}),
    objectCount: t.file.archive.objects.length,
    objectsByKind,
    packedToolkits: t.file.archive.packedToolkits.length,
  };
}

/** Issues once each, in order. */
function unique(issues: DiffIssue[]): DiffIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.side}\u0000${i.code}\u0000${i.objectId ?? ''}\u0000${i.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Compares two exports of one app; either may be missing (an app only one
 * set of exports holds: every object added or removed). Throws TwxDiffError
 * when both are given and hold different apps.
 */
export async function diffApps(base: NamedTwx | undefined, head: NamedTwx | undefined, options: TwxDiffOptions = {}): Promise<AppDiff> {
  const info = (t: NamedTwx | undefined): TwxPackageInfo | undefined => t?.file.archive.package;
  const named = (t: NamedTwx) => ({ fileName: fileNameOf(t.fileName), ...(info(t) ? { package: info(t)! } : {}) });
  if (!base && !head) throw new Error('diffApps needs at least one export.');
  const key = base && head ? assertSameApp(named(base), named(head)) : (appKey(info(head ?? base)) ?? fileNameOf((head ?? base)!.fileName));
  const baseSide = base ? new Side('base', base.file) : undefined;
  const headSide = head ? new Side('head', head.file) : undefined;
  const objects = await diffObjects(baseSide, headSide, options);
  const toolkits = await diffToolkits(baseSide, headSide, options);
  for (const t of toolkits.toolkits) objects.counts.toolkits[t.status === 'unchanged' ? 'changed' : t.status]++;
  const project = (info(head) ?? info(base))?.project;
  const changed = toolkits.toolkits.length > 0 || objects.objects.some((o) => o.status !== 'unchanged');
  return {
    key,
    name: project?.name ?? project?.shortName ?? key,
    ...(project?.shortName ? { shortName: project.shortName } : {}),
    isToolkit: project?.isToolkit ?? false,
    status: !base ? 'added' : !head ? 'removed' : changed ? 'changed' : 'unchanged',
    ...(base ? { base: header(base) } : {}),
    ...(head ? { head: header(head) } : {}),
    counts: objects.counts,
    matching: objects.matching,
    toolkits: toolkits.toolkits,
    objects: objects.objects,
    issues: unique([...objects.issues, ...toolkits.issues]),
  };
}

/** The result of a list of app comparisons. */
export function resultOf(apps: AppDiff[]): TwxDiffResult {
  return { schemaVersion: SCHEMA_VERSION, hasChanges: apps.some((a) => a.status !== 'unchanged'), apps };
}

/** Compares two sets of exports, paired by app (pairExports): pairs first, then added apps, then removed ones. */
export async function diffExportSets(base: readonly NamedTwx[], head: readonly NamedTwx[], options: TwxDiffOptions = {}): Promise<TwxDiffResult> {
  const withInfo = (list: readonly NamedTwx[]) => list.map((t) => ({ t, fileName: fileNameOf(t.fileName), ...(t.file.archive.package ? { package: t.file.archive.package } : {}) }));
  const pairing = pairExports(withInfo(base), withInfo(head));
  const apps: AppDiff[] = [];
  for (const p of pairing.pairs) apps.push(await diffApps(p.base.t, p.head.t, options));
  for (const h of pairing.added) apps.push(await diffApps(undefined, h.t, options));
  for (const b of pairing.removed) apps.push(await diffApps(b.t, undefined, options));
  return resultOf(apps);
}

/** Opens two exports (bytes) and compares them. Throws TwxDiffError for two different apps, twx-kit's TwxReadError for an unreadable export. */
export async function diffTwx(base: Uint8Array, head: Uint8Array, options: DiffBytesOptions = {}): Promise<TwxDiffResult> {
  const open = (bytes: Uint8Array, name: string): Promise<TwxFile> => openTwx(bytes, { path: name, ...(options.limits ? { limits: options.limits } : {}) });
  const baseName = fileNameOf(options.baseName ?? 'base.twx');
  const headName = fileNameOf(options.headName ?? 'head.twx');
  const [b, h] = await Promise.all([open(base, baseName), open(head, headName)]);
  return resultOf([await diffApps({ fileName: baseName, file: b }, { fileName: headName, file: h }, options)]);
}
