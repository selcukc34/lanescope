// twx-kit's synthetic export (twx-kit/testing) converted into Lanescope's
// model, for the tests of the conversion, the search and the call graph (as
// Lanescope's test/syntheticPackage.ts). The export itself, and what it
// holds, is described in twx-kit.

import type { ProcessPackage } from '../src/model/model';
import { twxToProcessPackage } from '../src/twx/twxImport';
import { syntheticTwx, type SyntheticOptions } from 'twx-kit/testing';

export * from 'twx-kit/testing';

export async function syntheticTwxPackage(options: SyntheticOptions = {}): Promise<ProcessPackage> {
  return twxToProcessPackage(await syntheticTwx(options));
}
