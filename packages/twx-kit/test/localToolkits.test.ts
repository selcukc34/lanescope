// The packed toolkits of every real export under local/fixtures (skipped
// when there are none): each opens, and the calls of the export that it does
// not hold itself are looked up in them. Counts only are written to
// local/output/twx-kit/local-toolkits.json (no names, nothing of the
// exports' content).

import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TwxNode } from '../src/model';
import { openTwx } from '../src/twxFile';
import { LOCAL_FIXTURE_DIR, LOCAL_OUTPUT_DIR, localTwxFiles } from './localFixtures';

const FILES = localTwxFiles();

const calledRefs = (nodes: TwxNode[]) => nodes.flatMap((n) => (n.kind === 'call' && n.calledElement ? [n.calledElement.raw] : []));

describe.skipIf(FILES.length === 0)('packed toolkits of the local exports', () => {
  it('opens every packed toolkit and resolves the calls of the export into them', async () => {
    const report: Record<
      string,
      { toolkits: Array<{ bpds: number; services: number; issues: number }>; appCalls: { inApp: number; inToolkit: number; unresolved: number } }
    > = {};
    for (const file of FILES) {
      const twx = await openTwx(file);
      // Opening the export reads no toolkit.
      expect(twx.toolkits().every((t) => t.state === 'closed')).toBe(true);
      const toolkits = [];
      for (const toolkit of twx.toolkits()) {
        const kit = await toolkit.open();
        expect(kit).toBeDefined();
        const present = kit!.archive.objects.filter((o) => o.inArchive);
        toolkits.push({
          bpds: present.filter((o) => o.kind === 'bpd').length,
          services: present.filter((o) => o.kind === 'service').length,
          issues: kit!.issues.length,
        });
      }
      const appCalls = { inApp: 0, inToolkit: 0, unresolved: 0 };
      for (const o of await twx.readAll()) {
        if (o.kind !== 'bpd' && o.kind !== 'service') continue;
        for (const ref of calledRefs(o.nodes)) {
          const loc = await twx.locate(ref);
          if (!loc) appCalls.unresolved++;
          else if (loc.scope === 'app') appCalls.inApp++;
          else appCalls.inToolkit++;
        }
      }
      expect(twx.issues.filter((i) => i.code.startsWith('toolkit'))).toEqual([]);
      if (twx.toolkits().length === 0) expect(appCalls.inToolkit).toBe(0);
      report[path.relative(LOCAL_FIXTURE_DIR!, file)] = { toolkits, appCalls };
    }
    mkdirSync(LOCAL_OUTPUT_DIR!, { recursive: true });
    writeFileSync(path.join(LOCAL_OUTPUT_DIR!, 'local-toolkits.json'), `${JSON.stringify(report, null, 2)}\n`);
  }, 300_000);
});
