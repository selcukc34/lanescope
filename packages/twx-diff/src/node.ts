// twx-diff/node: reading exports from disk. A side of a comparison is a .twx
// file or a folder of them (not recursive); folders are paired by app.
// Results hold file names only, never the paths given here.

import { readdir, readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { DEFAULT_TWX_LIMITS, openTwx, TwxReadError, type TwxLimits } from 'twx-kit/core';
import { diffApps, diffExportSets, resultOf } from './diff';
import type { NamedTwx } from './side';
import type { TwxDiffOptions, TwxDiffResult } from './types';

export interface NodeDiffOptions extends TwxDiffOptions {
  limits?: Partial<TwxLimits>;
}

/** Opens one .twx file: the archive index at once, objects on demand, under twx-kit's limits. */
export async function openExport(filePath: string, limits: Partial<TwxLimits> = {}): Promise<NamedTwx> {
  const lim = { ...DEFAULT_TWX_LIMITS, ...limits };
  const fileName = path.basename(filePath);
  const info = await stat(filePath);
  if (info.size > lim.maxFileBytes) throw new TwxReadError(`${fileName}: the TWX file is larger than ${lim.maxFileBytes} bytes.`);
  const bytes = new Uint8Array(await readFile(filePath));
  try {
    return { fileName, file: await openTwx(bytes, { path: fileName, limits: lim }) };
  } catch (err) {
    if (err instanceof TwxReadError) throw new TwxReadError(`${fileName}: ${err.message}`, { cause: err });
    throw err;
  }
}

async function isFolder(target: string): Promise<boolean> {
  return (await stat(target)).isDirectory();
}

/** The .twx files a side names: the file itself, or those of a folder (sorted by name). */
export async function exportPaths(target: string): Promise<string[]> {
  const info = await stat(target);
  if (!info.isDirectory()) return [target];
  const entries = await readdir(target, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.twx'))
    .map((e) => path.join(target, e.name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Compares two .twx files (of the same app: TwxDiffError otherwise), or two
 * folders of them (paired by app), or a file with a folder.
 */
export async function diffPaths(base: string, head: string, options: NodeDiffOptions = {}): Promise<TwxDiffResult> {
  const [baseIsFolder, headIsFolder] = await Promise.all([isFolder(base), isFolder(head)]);
  if (!baseIsFolder && !headIsFolder) {
    const [b, h] = await Promise.all([openExport(base, options.limits), openExport(head, options.limits)]);
    return resultOf([await diffApps(b, h, options)]);
  }
  const open = async (target: string) => {
    const files = await exportPaths(target);
    if (files.length === 0) throw new TwxReadError(`${path.basename(target)} holds no .twx file.`);
    const out: NamedTwx[] = [];
    for (const f of files) out.push(await openExport(f, options.limits));
    return out;
  };
  const [b, h] = await Promise.all([open(base), open(head)]);
  return diffExportSets(b, h, options);
}

export { runCli, type CliIo } from './cli';
