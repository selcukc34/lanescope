// readAll over every real export under local/fixtures (skipped when there are
// none): it must finish without an error. The counts of the objects by model
// kind and of the issue codes are written to
// local/output/twx-kit/local-exports.json (kinds, codes and counts only,
// nothing of the exports' content), so new forms show up as unknown-child
// issues instead of being lost.

import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openTwx } from '../src/twxFile';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR, localTwxFiles } from './localFixtures';

const FILES = localTwxFiles();

describe.skipIf(FILES.length === 0)('readAll over the local exports', () => {
  it('reads every object of every export and counts the issues by code', async () => {
    const report: Record<
      string,
      { objects: number; kinds: Record<string, number>; unknownObjects: Record<string, number>; issues: Record<string, number>; unknownChildren: Record<string, number> }
    > = {};
    for (const file of FILES) {
      const twx = await openTwx(file);
      const all = await twx.readAll();
      expect(all.length).toBeGreaterThan(0);
      const issues: Record<string, number> = {};
      const unknownChildren: Record<string, number> = {};
      for (const issue of twx.issues) {
        issues[issue.code] = (issues[issue.code] ?? 0) + 1;
        if (issue.code === 'unknown-child' && issue.element) unknownChildren[issue.element] = (unknownChildren[issue.element] ?? 0) + 1;
      }
      const kinds: Record<string, number> = {};
      const unknownObjects: Record<string, number> = {};
      for (const o of all) {
        kinds[o.kind] = (kinds[o.kind] ?? 0) + 1;
        if (o.kind === 'unknown') unknownObjects[o.objectKind] = (unknownObjects[o.objectKind] ?? 0) + 1;
      }
      // Every BPD, service, business object, EPV, environment variable set and UCA is read into its own type.
      expect(Object.keys(unknownObjects).filter((k) => ['bpd', 'service', 'businessObject', 'epv', 'environmentVariables', 'uca'].includes(k))).toEqual([]);
      report[path.relative(LOCAL_FIXTURE_DIR!, file)] = { objects: all.length, kinds, unknownObjects, issues, unknownChildren };
    }
    mkdirSync(LOCAL_OUTPUT_DIR!, { recursive: true });
    writeFileSync(path.join(LOCAL_OUTPUT_DIR!, 'local-exports.json'), `${JSON.stringify(report, null, 2)}\n`);
  }, 300_000);
});
