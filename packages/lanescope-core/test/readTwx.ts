// Reads a local export from disk into the shared model, for the tests: as
// Lanescope does (src/twx/twxFile.ts), twx-kit's package root opens the file
// and lanescope-core converts it. Tests run in Node; src/ stays Node-free.

import { openTwx, type TwxLimits } from 'twx-kit';
import type { ProcessPackage } from '../src/model/model';
import { twxToProcessPackage } from '../src/twx/twxImport';

export async function readTwxPackage(filePath: string, limits: Partial<TwxLimits> = {}): Promise<ProcessPackage> {
  return twxToProcessPackage(await openTwx(filePath, { limits }));
}
