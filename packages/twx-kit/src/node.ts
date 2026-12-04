// The Node-only part of twx-kit: reading a .twx from disk. Everything else
// reads bytes and is Node-free (twx-kit/core). The package root and
// twx-kit/archive export what is here; twx-kit/core does not.

import { readFile, stat } from 'node:fs/promises';
import { openTwx as openTwxBytes, TwxFile, type OpenTwxOptions } from './twxFile';
import { DEFAULT_TWX_LIMITS, readTwxArchive, TwxReadError, type TwxArchiveContent, type TwxLimits } from './twxReader';

/** Reads a .twx file from disk. */
export async function readTwxFile(filePath: string, limits: Partial<TwxLimits> = {}): Promise<TwxArchiveContent> {
  const lim = { ...DEFAULT_TWX_LIMITS, ...limits };
  const info = await stat(filePath);
  if (info.size > lim.maxFileBytes) {
    throw new TwxReadError(`The TWX file is larger than ${lim.maxFileBytes} bytes.`);
  }
  return readTwxArchive(await readFile(filePath), filePath, lim);
}

/** Opens a .twx file (a path) or its bytes: the archive index at once, the objects on demand. */
export async function openTwx(source: string | Uint8Array, options: OpenTwxOptions = {}): Promise<TwxFile> {
  if (typeof source !== 'string') return openTwxBytes(source, options);
  return TwxFile.fromContent(await readTwxFile(source, options.limits), options);
}
