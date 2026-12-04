// A TWX conversion over object XML held in memory, for tests of shapes no
// export holds: no zip, no package.xml, no packed toolkits.

import { TwxFile } from 'twx-kit';
import type { TwxArchiveContent } from 'twx-kit/archive';
import { TwxConversion } from 'lanescope-core/twx/context';

export function conversionOf(objects: Record<string, string>): TwxConversion {
  const preloaded = new Map(Object.entries(objects));
  const content: TwxArchiveContent = {
    archive: { path: 'memory.twx', objects: [], packedToolkits: [], issues: [] },
    preloaded,
    readObjectXml: async (id) => preloaded.get(id),
    readToolkitPackages: async () => ({ packages: [], issues: [] }),
  };
  return new TwxConversion(TwxFile.fromContent(content));
}
