// twx-kit's synthetic export (twx-kit/testing) converted into Lanescope's
// model, for the tests of the conversion, the layout and the views. The
// export itself, and what it holds, is described in twx-kit.

import type { ProcessPackage } from 'lanescope-core/model';
import { twxToProcessPackage } from 'lanescope-core/twx';
import { syntheticTwx, type SyntheticOptions } from 'twx-kit/testing';

export * from 'twx-kit/testing';

export async function syntheticTwxPackage(options: SyntheticOptions = {}): Promise<ProcessPackage> {
  return twxToProcessPackage(await syntheticTwx(options));
}
