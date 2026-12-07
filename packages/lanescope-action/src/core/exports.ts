// Which exports are compared. The pull request's changed files name the apps
// to report: every app (or toolkit) that a changed .twx on either side holds.
// For those apps every .twx of the head and of the baseline is paired by the
// app identity in package.xml (twx-diff's appKey), never by path: an export's
// file name changes with each snapshot ("App - 1.2.twx" → "App - 1.3.twx"),
// which git shows as a removal and an addition. Two exports of one reported
// app on one side are an error that names both files (twx-diff's
// pairExports).

import { appKey, pairExports, type NamedTwx } from 'twx-diff';
import { openTwx, type TwxFile, type TwxLimits } from 'twx-kit/core';
import { matchesAny } from './glob';
import { ComparisonError, type ChangedFile, type PlatformAdapter, type ResolvedRef, type TreeFile } from './types';

export interface SelectedExports {
  /** Pairs first (in the baseline's order), then apps only the head has, then apps only the baseline has. */
  jobs: Array<{ key: string; base?: NamedTwx; head?: NamedTwx }>;
  /** Exports left out because they could not be read and no changed file names them. */
  skipped: string[];
}

/** Paths of changed files (and the old paths of renames) that match the patterns. */
export function changedTwxPaths(changed: readonly ChangedFile[], patterns: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const c of changed) {
    if (matchesAny(c.path, patterns)) out.add(c.path);
    if (c.previousPath !== undefined && matchesAny(c.previousPath, patterns)) out.add(c.previousPath);
  }
  return out;
}

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Opens exports at most once per blob (an unchanged file is the same blob on both sides). */
class Opener {
  private readonly byBlob = new Map<string, Promise<TwxFile>>();

  constructor(
    private readonly adapter: PlatformAdapter,
    private readonly limits: Partial<TwxLimits> | undefined,
  ) {}

  open(ref: ResolvedRef, file: TreeFile): Promise<TwxFile> {
    let p = this.byBlob.get(file.blob);
    if (!p) {
      p = this.adapter.readFile(ref, file.path).then((bytes) => openTwx(bytes, { path: fileName(file.path), ...(this.limits ? { limits: this.limits } : {}) }));
      this.byBlob.set(file.blob, p);
    }
    return p;
  }

  forget(file: TreeFile): void {
    this.byBlob.delete(file.blob);
  }
}

/** "path: message" for an export that cannot be read, without repeating the file name twx-kit already put first. */
function readError(path: string, err: unknown): ComparisonError {
  const message = err instanceof Error ? err.message : String(err);
  const name = fileName(path);
  const text = message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message;
  return new ComparisonError(`${path}: ${text}`, { cause: err });
}

/**
 * Finds the exports to compare: reads the changed .twx files of both sides
 * for their app keys, then the other .twx files of both sides, keeping those
 * of the same apps. Throws ComparisonError for a changed export that cannot be
 * read or has no app identity, and for two exports of one reported app on one
 * side.
 */
export async function selectExports(
  adapter: PlatformAdapter,
  sides: { base: ResolvedRef; head: ResolvedRef },
  patterns: readonly string[],
  changed: ReadonlySet<string>,
  limits?: Partial<TwxLimits>,
): Promise<SelectedExports> {
  const opener = new Opener(adapter, limits);
  const [baseFiles, headFiles] = await Promise.all([adapter.listFiles(sides.base, patterns), adapter.listFiles(sides.head, patterns)]);
  const keys = new Set<string>();
  const kept: Record<'base' | 'head', Array<{ path: string; file: TwxFile }>> = { base: [], head: [] };
  const skipped: string[] = [];

  // Changed files first, one at a time (an export can be large): they name the apps.
  const list = [
    ...baseFiles.map((f) => ({ side: 'base' as const, f })),
    ...headFiles.map((f) => ({ side: 'head' as const, f })),
  ];
  for (const { side, f } of list.filter((x) => changed.has(x.f.path))) {
    let file: TwxFile;
    try {
      file = await opener.open(sides[side], f);
    } catch (err) {
      throw readError(f.path, err);
    }
    const key = appKey(file.archive.package);
    if (!key) throw new ComparisonError(`${f.path} has no project in META-INF/package.xml, so it cannot be paired with an export of the baseline.`);
    keys.add(key);
    kept[side].push({ path: f.path, file });
  }
  // Then the others, kept when they hold a reported app.
  for (const { side, f } of list.filter((x) => !changed.has(x.f.path))) {
    let file: TwxFile;
    try {
      file = await opener.open(sides[side], f);
    } catch (err) {
      adapter.log.warning(`Skipped ${f.path} (${side === 'base' ? 'baseline' : 'head'}), which this pull request does not change: ${readError(f.path, err).message}`);
      skipped.push(f.path);
      opener.forget(f);
      continue;
    }
    const key = appKey(file.archive.package);
    if (key !== undefined && keys.has(key)) kept[side].push({ path: f.path, file });
    else opener.forget(f);
  }

  const info = (items: Array<{ path: string; file: TwxFile }>) =>
    items
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((x) => ({ fileName: x.path, named: { fileName: x.path, file: x.file } as NamedTwx, ...(x.file.archive.package ? { package: x.file.archive.package } : {}) }));
  let pairing;
  try {
    pairing = pairExports(info(kept.base), info(kept.head));
  } catch (err) {
    // "The head holds two exports of App (APP): a.twx and b.twx. Keep one export per app."
    throw new ComparisonError(err instanceof Error ? err.message.replace(/^The base /, 'The baseline ') : String(err), { cause: err });
  }
  const jobs: SelectedExports['jobs'] = [
    ...pairing.pairs.map((p) => ({ key: p.key, base: p.base.named, head: p.head.named })),
    ...pairing.added.map((h) => ({ key: appKey(h.package)!, head: h.named })),
    ...pairing.removed.map((b) => ({ key: appKey(b.package)!, base: b.named })),
  ];
  return { jobs, skipped };
}
