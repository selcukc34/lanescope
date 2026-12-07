// Which engine compares two versions, decided here and nowhere else:
//
//   both versions read from TWX exports   twx-diff (packages/twx-diff), on
//                                         the exports themselves, so that
//                                         Lanescope, the pull request comment
//                                         and the HTML report say the same
//   anything else (Bob and Bob,           Lanescope's own comparison of the
//   Bob and TWX)                          model (./diff), which twx-diff
//                                         cannot do: it reads TWX only
//
// Two TWX exports of different apps (twx-diff refuses them) are compared by
// ./diff too, with a note that says why.
//
// compareVersions() compares the whole versions once (twx-diff compares the
// app; ./diff needs nothing up front); comparedProcess() gives the entries of
// one process from it, so the viewer can keep the first and redraw (another
// process, showScripts) without comparing again. Pure: no vscode, no file
// access (twx-diff reads the exports already opened, through twx-kit).

import { diffApps, generatedLabels, type AppDiff } from 'twx-diff';
import type { Process, ProcessPackage } from 'lanescope-core/model';
import { twxFileOf } from 'lanescope-core/twx';
import { diffProcess, matchProcess } from './diff';
import { baseProcess, drawnObject, otherObjects, processObject, twxProcessView, type OtherObjects, type ProcessEntries } from './twxDiffView';

export type CompareEngine = 'twx-diff' | 'lanescope';

/** The engine for two versions: twx-diff when both were read from TWX exports, else Lanescope's. */
export function compareEngine(base: ProcessPackage, current: ProcessPackage): CompareEngine {
  return twxFileOf(base) !== undefined && twxFileOf(current) !== undefined ? 'twx-diff' : 'lanescope';
}

/** Two versions compared as a whole. */
export type VersionComparison =
  | { engine: 'twx-diff'; app: AppDiff }
  /** `fallback`: why twx-diff did not compare two TWX exports. */
  | { engine: 'lanescope'; fallback?: string };

/** File names of the two versions, as twx-diff's result names them. */
export interface VersionNames {
  base: string;
  current: string;
}

/** Compares two versions with the engine compareEngine chooses. Never throws for what twx-diff refuses. */
export async function compareVersions(base: ProcessPackage, current: ProcessPackage, names: VersionNames): Promise<VersionComparison> {
  const baseFile = twxFileOf(base);
  const currentFile = twxFileOf(current);
  if (compareEngine(base, current) !== 'twx-diff' || !baseFile || !currentFile) return { engine: 'lanescope' };
  try {
    const app = await diffApps({ fileName: names.base, file: baseFile }, { fileName: names.current, file: currentFile });
    return { engine: 'twx-diff', app };
  } catch (err) {
    return { engine: 'lanescope', fallback: `twx-diff cannot compare the two exports (${err instanceof Error ? err.message : String(err)}); only the diagrams are compared.` };
  }
}

/** The comparison of one process of the current version (the Changes tab, the diagram marks). */
export interface ProcessComparison extends ProcessEntries {
  engine: CompareEngine;
  /** twx-diff: the app's other changed objects and toolkits. */
  other?: OtherObjects;
  /** twx-diff: listed elements with no diagram element (none expected). */
  unmapped?: string[];
  /** twx-diff: the elements that only moved. */
  layout?: string;
  /** Why twx-diff did not compare two TWX exports. */
  fallback?: string;
}

/**
 * The comparison of `root` (a process of `current`) with its process in
 * `base`; undefined when `base` has none like it. `showScripts` lets twx-diff's
 * code (script hunks, mapped expressions) into the entries.
 */
export function comparedProcess(
  versions: VersionComparison,
  base: ProcessPackage,
  current: ProcessPackage,
  root: Process,
  options: { showScripts: boolean },
): ProcessComparison | undefined {
  if (versions.engine === 'twx-diff') {
    const object = processObject(versions.app, root);
    if (!object || object.status === 'added') return undefined;
    const view = twxProcessView(object, baseProcess(object, base.processes), root, generatedLabels(versions.app.objects), options);
    return { engine: 'twx-diff', ...view, other: otherObjects(versions.app, object.id) };
  }
  const matched = matchProcess(base, root, current);
  if (!matched) return undefined;
  const d = diffProcess(matched, root, base.dataTypes, current.dataTypes);
  return {
    engine: 'lanescope',
    added: d.added,
    removed: d.removed,
    changed: d.changed,
    counts: d.counts,
    marks: d.marks,
    enclosing: d.enclosing,
    ...(versions.fallback !== undefined ? { fallback: versions.fallback } : {}),
  };
}

/**
 * twx-diff: the comparison of a process or service of `current` drawn as a
 * diagram of its own (a called service, a linked process, a service shown on
 * its own), as comparedProcess gives that of the chosen process; its
 * elements are marked, and the other objects are the app's others (the
 * chosen process among them). Undefined for Lanescope's comparison, a
 * toolkit's diagram, or one twx-diff did not compare.
 */
export async function comparedLevel(
  versions: VersionComparison,
  base: ProcessPackage,
  drawn: Process,
  options: { showScripts: boolean },
): Promise<ProcessComparison | undefined> {
  if (versions.engine !== 'twx-diff' || drawn.toolkit !== undefined) return undefined;
  const object = drawnObject(versions.app, drawn);
  if (!object) return undefined;
  const baseId = object.baseId ?? object.id;
  const before =
    object.status === 'added' ? undefined : object.kind === 'bpd' ? baseProcess(object, base.processes) : (await base.calleeDiagrams?.read(baseId))?.process;
  const view = twxProcessView(object, before, drawn, generatedLabels(versions.app.objects), options);
  return { engine: 'twx-diff', ...view, other: otherObjects(versions.app, object.id) };
}

/**
 * True when `current` differs from `base` as the comparison sees it (layout
 * alone is no difference): twx-diff, anything in the app; Lanescope's, the
 * process `root` or the business objects.
 */
export function versionsDiffer(versions: VersionComparison, base: ProcessPackage, current: ProcessPackage, root: Process): boolean {
  if (versions.engine === 'twx-diff') return versions.app.status !== 'unchanged';
  const before = matchProcess(base, root, current);
  if (!before) return true;
  const d = diffProcess(before, root, base.dataTypes, current.dataTypes);
  return d.counts.added + d.counts.removed + d.counts.changed > 0;
}
