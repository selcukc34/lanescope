// Which app an export is, and pairing two sets of exports by app. An
// export's file name changes with each snapshot ("App - 1.2.twx" →
// "App - 1.3.twx"), so exports are paired by the project of their
// package.xml, never by file name.

import type { TwxPackageInfo } from 'twx-kit/core';

/** A comparison that cannot be made: different apps, two exports of one app on one side, no package.xml. */
export class TwxDiffError extends Error {
  override name = 'TwxDiffError';
}

/** The identity of the app (or toolkit) an export holds: its project id, else its short name; undefined when package.xml names neither. */
export function appKey(info: TwxPackageInfo | undefined): string | undefined {
  return info?.project.id || info?.project.shortName || undefined;
}

/** What pairExports needs to know about an export. */
export interface ExportInfo {
  /** The file name (shown in messages). */
  fileName: string;
  package?: TwxPackageInfo;
}

export interface ExportPairing<T extends ExportInfo> {
  /** Exports of one app on both sides, in the base's order. */
  pairs: Array<{ key: string; base: T; head: T }>;
  /** Apps only the head has, in the head's order. */
  added: T[];
  /** Apps only the base has, in the base's order. */
  removed: T[];
}

/** A short name for an app in messages: "Name (SHORT)". */
export function appLabel(info: TwxPackageInfo | undefined): string {
  const name = info?.project.name ?? info?.project.shortName ?? 'unknown app';
  const short = info?.project.shortName;
  return short && short !== name ? `${name} (${short})` : name;
}

/**
 * Pairs the exports of two sets by app (appKey). Throws TwxDiffError when an
 * export has no app identity or one side holds two exports of the same app.
 */
export function pairExports<T extends ExportInfo>(base: readonly T[], head: readonly T[]): ExportPairing<T> {
  const index = (side: 'base' | 'head', items: readonly T[]) => {
    const byKey = new Map<string, T>();
    for (const item of items) {
      const key = appKey(item.package);
      if (!key) throw new TwxDiffError(`${item.fileName} (${side}) has no project in META-INF/package.xml; it cannot be paired with another export.`);
      const other = byKey.get(key);
      if (other) {
        throw new TwxDiffError(`The ${side} holds two exports of ${appLabel(item.package)}: ${other.fileName} and ${item.fileName}. Keep one export per app.`);
      }
      byKey.set(key, item);
    }
    return byKey;
  };
  const baseByKey = index('base', base);
  const headByKey = index('head', head);
  const pairs: ExportPairing<T>['pairs'] = [];
  const removed: T[] = [];
  for (const [key, b] of baseByKey) {
    const h = headByKey.get(key);
    if (h) pairs.push({ key, base: b, head: h });
    else removed.push(b);
  }
  const added = [...headByKey].filter(([key]) => !baseByKey.has(key)).map(([, h]) => h);
  return { pairs, added, removed };
}

/** Throws TwxDiffError unless both exports hold the same app. */
export function assertSameApp(base: ExportInfo, head: ExportInfo): string {
  const b = appKey(base.package);
  const h = appKey(head.package);
  if (!b) throw new TwxDiffError(`${base.fileName} (base) has no project in META-INF/package.xml.`);
  if (!h) throw new TwxDiffError(`${head.fileName} (head) has no project in META-INF/package.xml.`);
  if (b !== h) {
    throw new TwxDiffError(
      `The two exports hold different apps: ${appLabel(base.package)} in ${base.fileName} and ${appLabel(head.package)} in ${head.fileName}. Compare two snapshots of the same app.`,
    );
  }
  return b;
}

/** The last segment of a path or file name, so a result never holds a directory. */
export function fileNameOf(name: string): string {
  const parts = name.split(/[\\/]/);
  return parts[parts.length - 1] || name;
}
