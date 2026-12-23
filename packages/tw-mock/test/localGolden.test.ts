// The export of the golden app (local/fixtures/tw-mock-golden-*.twx, the
// newest by name; never committed, skipped when there is none, as in CI):
// scaffold skips no script with a fatal error, and the fatal flow's scripts
// run in tw-mock as they ran on BAW 23.0.2. Its defaults are written as
// Process Designer writes them (new tw.object.listOf.toolkit.TWSYS.String()).
// Lint gives no twlist-on-native finding: its arrays go to typed lists.

import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTwx, planScaffold, sourceLineOf } from '../src/index';
import { localTwxFiles } from './localFixtures';

const golden = localTwxFiles()
  .filter((f) => /^tw-mock-golden-.*\.twx$/i.test(path.basename(f)))
  .sort()
  .at(-1);

describe.skipIf(golden === undefined)('the golden app export', () => {
  it('scaffold skips no case with "fatal on BAW"; the fatal flow has cases that run', async () => {
    const app = await loadTwx(readFileSync(golden!));
    const plan = planScaffold(app, { date: false });
    const fatalSkips = plan.files.flatMap((f) => f.skips.filter((s) => s.reason.includes('fatal on BAW')));
    expect(fatalSkips).toEqual([]);
    const fatalFlow = plan.files.find((f) => f.content.includes('service:\n  name: TW Mock Golden Fatal\n'));
    expect(fatalFlow).toBeDefined();
    expect(fatalFlow!.skips).toEqual([]);
    expect(fatalFlow!.cases).toBeGreaterThan(0);
  }, 120_000);

  it('the defaults Process Designer writes run: a String list from tw.object.listOf.toolkit.TWSYS.String', async () => {
    const app = await loadTwx(readFileSync(golden!));
    const tw = app.service('TW Mock Golden Fatal').createTw();
    expect(tw.local.pListDef.listToNativeArray()).toEqual(['a', 'b']);
    expect(tw.local.pItemDef.tags.listLength).toBe(0);
    expect(app.warnings.join('\n')).not.toContain('assumed, lenient');
  }, 120_000);

  it('lint: an array given to the list field of a business object (b.tags = [...]) is no twlist-on-native finding', async () => {
    const app = await loadTwx(readFileSync(golden!));
    const result = await app.check({ lint: true });
    const listFindings = result.problems.filter((p) => p.feature === 'twlist-on-native');
    expect(listFindings.map((p) => sourceLineOf(p))).toEqual([]);
    const scripts = (await app.scripts()).flatMap((e) => e.parts.map((p) => p.text));
    expect(scripts.some((t) => t.includes("b.tags = ['a', 'b']; return { d: G.d(b.tags), listLength: b.tags.listLength }"))).toBe(true);
  }, 120_000);
});
