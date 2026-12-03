// The packed toolkits of the local exports in Lanescope (skipped without
// them): every toolkit lists its contents, every toolkit diagram opens, the
// export's missing calls are classified, and the search with Include
// toolkits indexes them. Counts only, written to
// local/output/lanescope/local-toolkits.json (no names leave the files).

import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCallGraph, isMissingCall } from '../../src/model/callGraph';
import { buildSearchIndex } from '../../src/search/searchIndex';
import { readTwxPackage } from '../../src/twx/twxImport';
import { hasLocalTwx, localTwx, type LocalTwx } from '../localFixtures';
import { LOCAL_DIR } from '../paths';

const NAMES: LocalTwx[] = ['services', 'orderDelivery', 'orderDeliveryFull'];

describe.skipIf(!hasLocalTwx(...NAMES))('packed toolkits of the local exports', () => {
  it('lists, opens and indexes every packed toolkit; classifies the calls into them', async () => {
    const report: Record<string, unknown> = {};
    for (const name of NAMES) {
      const pkg = await readTwxPackage(localTwx(name));
      const source = pkg.calleeDiagrams!;
      const toolkits = [];
      for (const t of source.toolkits?.() ?? []) {
        const contents = await source.toolkitContents?.(t.entry);
        expect(contents).toBeDefined();
        let opened = 0;
        let notOpened = 0;
        for (const entry of [...contents!.processes, ...contents!.services]) {
          if (!source.openability(entry.id).openable) {
            notOpened++;
            continue;
          }
          if (await source.read(entry.id)) opened++;
          else notOpened++;
        }
        toolkits.push({ processes: contents!.processes.length, services: contents!.services.length, opened, notOpened });
      }
      const graph = await buildCallGraph(pkg, undefined, { toolkits: true });
      const missing = graph.nodes().flatMap((n) => graph.outgoing(n.ref)).filter(isMissingCall);
      const calls = {
        inToolkit: missing.filter((c) => c.missing.location?.toolkit && c.missing.location.inArchive).length,
        declaredOnly: missing.filter((c) => c.missing.location?.toolkit && !c.missing.location.inArchive).length,
        toolkitNotPacked: missing.filter((c) => c.missing.toolkit && !c.missing.location).length,
        notFound: missing.filter((c) => !c.missing.toolkit && !c.missing.location).length,
      };
      const index = await buildSearchIndex(pkg, { showScripts: true, includeToolkits: true });
      const indexed = index.objects.filter((o) => o.toolkit !== undefined).length;
      expect(indexed).toBe(toolkits.reduce((n, t) => n + t.processes + t.services, 0));
      expect(source.toolkitWarnings?.() ?? []).toEqual([]);
      report[name] = { toolkits, calls, indexedToolkitObjects: indexed };
    }
    const out = path.join(LOCAL_DIR, 'output', 'lanescope');
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'local-toolkits.json'), `${JSON.stringify(report, null, 2)}\n`);
  }, 300_000);
});
