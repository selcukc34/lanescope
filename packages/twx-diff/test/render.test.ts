// The renderers: markdown of the synthetic pair (code hidden and shown) as
// file snapshots, the text form, escaping of hostile names and code, and the
// stable cut at maxLength.

import { beforeAll, describe, expect, it } from 'vitest';
import { diffTwx, renderMarkdown, renderText, type AppDiff, type ObjectDiff, type TwxDiffResult } from '../src/index';
import { emptyCounts } from '../src/objects';
import { syntheticPair } from './syntheticPair';

let result: TwxDiffResult;

beforeAll(async () => {
  const pair = await syntheticPair();
  result = await diffTwx(pair.base, pair.head, { baseName: 'App - 1.0.twx', headName: 'App - 1.1.twx' });
});

describe('markdown of the synthetic pair', () => {
  it('without code', async () => {
    const md = renderMarkdown(result);
    expect(md).toContain('| Scripts | 1 | 0 | 1 |');
    expect(md).toContain('Script changed (+2 −1 lines): Price Order › Compute Total › script');
    expect(md).not.toContain('tw.local.amount * rate');
    expect(md).not.toContain('""20""');
    await expect(md).toMatchFileSnapshot('__snapshots__/synthetic-pair.md');
  });

  it('with code', async () => {
    const md = renderMarkdown(result, { includeCode: true });
    expect(md).toContain('```diff\n@@ -1,1 +1,2 @@\n-tw.local.total = tw.local.amount * 1.2;\n+var rate = 1.25;\n+tw.local.total = tw.local.amount * rate;\n```');
    expect(md).toContain('Input mapping changed: amount at Route Shipment › Call Price: ` ""10"" ` → ` ""20"" `');
    await expect(md).toMatchFileSnapshot('__snapshots__/synthetic-pair.code.md');
  });

  it('links an activity to the object it calls, and an object to its callers', () => {
    const md = renderMarkdown(result);
    const anchor = /<a id="(twx-diff-[0-9a-f]+)"><\/a>\n<details>\n<summary><b>Service flow<\/b> Score Order/.exec(md)?.[1];
    expect(anchor).toBeDefined();
    expect(md).toContain(`Added Service task "Score" → calls [Score Order](#${anchor})`);
    const bpdAnchor = /<a id="(twx-diff-[0-9a-f]+)"><\/a>\n<details>\n<summary><b>Process<\/b> Synthetic Order/.exec(md)?.[1];
    expect(md).toContain(`Called by: [Synthetic Order › Score](#${bpdAnchor})`);
  });

  it('text, with and without code', async () => {
    const text = renderText(result);
    expect(text).toContain('~ Process "Synthetic Order" (changed)');
    expect(text).not.toContain('@@');
    expect(renderText(result, { includeCode: true })).toContain('      +var rate = 1.25;');
    await expect(text).toMatchFileSnapshot('__snapshots__/synthetic-pair.txt');
  });
});

/** A result with one changed object, for the escaping tests. */
function crafted(name: string, scriptText: string, count = 1): TwxDiffResult {
  const object = (i: number): ObjectDiff => ({
    kind: 'service',
    serviceType: 'serviceFlow',
    status: 'changed',
    id: `1.${String(i).padStart(4, '0')}`,
    name: `${name} ${i}`,
    changes: [{ field: 'Documentation', before: name, after: `${name}!` }],
    items: [],
    elements: [],
    scripts: [
      {
        location: [name, 'step', 'script'],
        objectId: `1.${i}`,
        scriptKind: 'server',
        status: 'changed',
        linesAdded: 1,
        linesRemoved: 1,
        before: 'a',
        after: scriptText,
        hunks: [{ baseStart: 1, baseLines: 1, headStart: 1, headLines: 1, lines: [{ op: 'removed', text: 'a' }, { op: 'added', text: scriptText }] }],
      },
    ],
    mappings: [],
    layoutOnlyElements: 0,
    callers: [],
  });
  const app: AppDiff = {
    key: 'k',
    name,
    isToolkit: false,
    status: 'changed',
    base: { fileName: `${name}.twx`, objectCount: 1, objectsByKind: {}, packedToolkits: 0 },
    head: { fileName: 'b.twx', objectCount: 1, objectsByKind: {}, packedToolkits: 0 },
    counts: emptyCounts(),
    matching: { objects: { byId: 1, byName: 0 }, elements: { byId: 0, byName: 0, byNeighbors: 0 } },
    toolkits: [],
    objects: Array.from({ length: count }, (_, i) => object(i)),
    issues: [],
  };
  return { schemaVersion: 1, hasChanges: true, apps: [app] };
}

const HOSTILE = '<img src=x onerror=alert(1)> **bold** [link](javascript:x) | @octocat #12 `tick`';

describe('escaping', () => {
  it('leaves no HTML tag, link, mention or issue reference from a name', () => {
    const md = renderMarkdown(crafted(HOSTILE, 'x'));
    expect(md).not.toMatch(/<img/i);
    expect(md).not.toContain('**bold**');
    expect(md).not.toContain('[link](');
    expect(md).not.toMatch(/@octocat/);
    expect(md).not.toMatch(/#12(?!\d)/);
    expect(md).toContain('&lt;img src=x onerror=alert(1)&gt; \\*\\*bold\\*\\* \\[link\\](javascript:x) \\| @\u200boctocat #\u200b12 \\`tick\\`');
    // Inside <summary> only HTML entities: a backslash would show.
    expect(md).toContain('<summary><b>Service flow</b> &lt;img src=x onerror=alert(1)&gt; &#42;&#42;bold&#42;&#42; &#91;link&#93;(javascript:x) &#124;');
  });

  it('fences code longer than any backtick run inside it', () => {
    const md = renderMarkdown(crafted('n', 'x = "````"; ```'), { includeCode: true });
    expect(md).toContain('`````diff\n@@ -1,1 +1,1 @@\n-a\n+x = "````"; ```\n`````');
  });

  it('drops control characters from text and markdown', () => {
    /* eslint-disable no-control-regex */
    const r = crafted('evil\u001b[31mred‮', 'ok\u0007');
    expect(renderText(r)).not.toMatch(/[\u001b‮]/);
    expect(renderText(r)).toContain('evil?[31mred?');
    expect(renderMarkdown(r, { includeCode: true })).not.toMatch(/[\u001b‮\u0007]/);
  });
});

describe('maxLength', () => {
  it('drops object sections from the end and says how many', () => {
    const r = crafted('Object', 'x', 40);
    const full = renderMarkdown(r);
    const cut = renderMarkdown(r, { maxLength: 4000 });
    expect(full.length).toBeGreaterThan(4000);
    expect(cut.length).toBeLessThanOrEqual(4000);
    const shown = cut.match(/<details>/g)?.length ?? 0;
    expect(shown).toBeGreaterThan(0);
    expect(cut).toContain(`_${40 - shown} more objects, see the full report._`);
    // The sections kept are the first ones, in order.
    expect(full.startsWith(cut.slice(0, cut.lastIndexOf('</details>')))).toBe(true);
    expect(renderMarkdown(r, { maxLength: 4000 })).toBe(cut);
  });

  it('still fits when even the headers do not', () => {
    const out = renderMarkdown(crafted('Object', 'x', 3), { maxLength: 300 });
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out).toContain('3 more objects, see the full report.');
  });
});
