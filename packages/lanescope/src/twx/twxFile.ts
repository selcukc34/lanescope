// Reads a .twx file from disk into the shared model: twx-kit opens the file
// (the size checked before it is read), lanescope-core converts the export
// (lanescope-core/twx, Node-free).

import { twxToProcessPackage } from 'lanescope-core/twx';
import type { ProcessPackage } from 'lanescope-core/model';
import { openTwx, type TwxLimits } from 'twx-kit';

/** Reads a .twx file from disk into the shared model. */
export async function readTwxPackage(filePath: string, limits: Partial<TwxLimits> = {}): Promise<ProcessPackage> {
  return twxToProcessPackage(await openTwx(filePath, { limits }));
}
