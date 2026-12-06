// Toolkit dependencies of two exports: package.xml dependencies and packed
// toolkits, keyed by the toolkit's project. A toolkit packed on both sides
// under the same entry (named after its snapshot id) is the same snapshot and
// is not opened; only one packed on one side is opened (its package.xml) to
// name it. With includeToolkitContents, both snapshots of a toolkit whose
// snapshot changed are opened and their objects compared.

import type { TwxToolkit } from 'twx-kit/core';
import { diffObjects } from './objects';
import { compareText, projectKey, Side } from './side';
import type { DiffIssue, ToolkitChange, TwxDiffOptions } from './types';

interface Dependency {
  key: string;
  name: string;
  shortName?: string;
  snapshotId?: string;
  snapshotName?: string;
  direct: boolean;
}

async function dependenciesOf(side: Side | undefined, otherEntries: Set<string>): Promise<Map<string, Dependency>> {
  const out = new Map<string, Dependency>();
  if (!side) return out;
  for (const d of side.file.archive.package?.dependencies ?? []) {
    const key = projectKey(d.project, d.snapshot.id);
    out.set(key, {
      key,
      name: d.project.name ?? d.project.shortName ?? key,
      ...(d.project.shortName ? { shortName: d.project.shortName } : {}),
      ...(d.snapshot.id ? { snapshotId: d.snapshot.id } : {}),
      ...(d.snapshot.name ? { snapshotName: d.snapshot.name } : {}),
      direct: true,
    });
  }
  const directSnapshots = new Set([...out.values()].map((d) => d.snapshotId));
  for (const t of side.file.toolkits()) {
    if (t.snapshotId !== undefined && directSnapshots.has(t.snapshotId)) continue;
    // The same entry on both sides is the same snapshot: unchanged, not opened.
    if (otherEntries.has(t.entry)) continue;
    const pkg = await t.package();
    const key = projectKey(pkg?.project, pkg?.snapshot?.id ?? t.snapshotId ?? t.entry);
    if (out.has(key)) continue;
    const snapshotId = pkg?.snapshot?.id ?? t.snapshotId;
    out.set(key, {
      key,
      name: pkg?.project.name ?? pkg?.project.shortName ?? t.entry,
      ...(pkg?.project.shortName ? { shortName: pkg.project.shortName } : {}),
      ...(snapshotId ? { snapshotId } : {}),
      ...(pkg?.snapshot?.name ? { snapshotName: pkg.snapshot.name } : {}),
      direct: false,
    });
  }
  return out;
}

async function toolkitOf(side: Side, snapshotId: string | undefined): Promise<TwxToolkit | undefined> {
  if (snapshotId === undefined) return undefined;
  const all = side.file.toolkits();
  const named = all.find((t) => t.snapshotId === snapshotId);
  if (named) return named;
  for (const t of all) if (t.snapshotId === undefined && (await t.package())?.snapshot?.id === snapshotId) return t;
  return undefined;
}

/** Added, removed and changed toolkits, by name. */
export async function diffToolkits(base: Side | undefined, head: Side | undefined, options: TwxDiffOptions = {}): Promise<{ toolkits: ToolkitChange[]; issues: DiffIssue[] }> {
  const entries = (side: Side | undefined) => new Set(side?.file.toolkits().map((t) => t.entry) ?? []);
  const b = await dependenciesOf(base, entries(head));
  const h = await dependenciesOf(head, entries(base));
  const out: ToolkitChange[] = [];
  const issues: DiffIssue[] = [];
  for (const key of [...new Set([...b.keys(), ...h.keys()])]) {
    const bd = b.get(key);
    const hd = h.get(key);
    const d = (hd ?? bd)!;
    const status = !bd ? 'added' : !hd ? 'removed' : bd.snapshotId === hd.snapshotId ? 'unchanged' : 'changed';
    if (status === 'unchanged') continue;
    const change: ToolkitChange = {
      key,
      name: d.name,
      ...(d.shortName ? { shortName: d.shortName } : {}),
      status,
      direct: (bd?.direct ?? false) || (hd?.direct ?? false),
      ...(bd ? { baseSnapshot: bd.snapshotName ?? bd.snapshotId ?? '' } : {}),
      ...(hd ? { headSnapshot: hd.snapshotName ?? hd.snapshotId ?? '' } : {}),
    };
    if (status === 'changed' && options.includeToolkitContents && base && head) {
      const [bt, ht] = await Promise.all([toolkitOf(base, bd?.snapshotId), toolkitOf(head, hd?.snapshotId)]);
      const [bf, hf] = await Promise.all([bt?.open(), ht?.open()]);
      if (bf && hf) {
        const contents = await diffObjects(new Side('base', bf), new Side('head', hf), options);
        change.contents = contents;
      } else {
        issues.push({ side: bf ? 'head' : 'base', code: 'toolkit-not-packed', message: `The contents of toolkit ${d.name} are not compared: a snapshot of it is not packed in the export.` });
      }
    }
    out.push(change);
  }
  out.sort((x, y) => compareText(x.name, y.name) || compareText(x.key, y.key));
  return { toolkits: out, issues };
}
