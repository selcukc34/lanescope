// The core without git or a platform: glob patterns, version order of tag
// names, the inputs, and the comment's text (links, escaping, the length
// limit).

import { beforeAll, describe, expect, it } from 'vitest';
import { diffTwx, type ObjectDiff, type TwxDiffResult } from 'twx-diff';
import { commentBody, footer, summaryBody } from '../src/core/comment';
import { compareVersionNames, matchesAny, newestMatch, parsePatterns } from '../src/core/glob';
import { readSettings } from '../src/core/settings';
import { COMMENT_MARKER, MAX_COMMENT_LENGTH, type PrepareState } from '../src/core/types';
import { syntheticExports } from './helpers';

describe('glob patterns', () => {
  it('"**/" any folders (none too), "*" one segment, "?" one character', () => {
    expect(matchesAny('App.twx', ['**/*.twx'])).toBe(true);
    expect(matchesAny('deploy/prod/App - 1.2.twx', ['**/*.twx'])).toBe(true);
    expect(matchesAny('deploy/App.twx', ['*.twx'])).toBe(false);
    expect(matchesAny('deploy/App.twx', ['deploy/*.twx'])).toBe(true);
    expect(matchesAny('deploy/a/App.twx', ['deploy/*.twx'])).toBe(false);
    expect(matchesAny('deploy/a/b/App.twx', ['deploy/**'])).toBe(true);
    expect(matchesAny('App1.twx', ['App?.twx'])).toBe(true);
    expect(matchesAny('App.twx.bak', ['**/*.twx'])).toBe(false);
    expect(matchesAny('a+b (1).twx', ['a+b (?).twx'])).toBe(true);
  });

  it('parses patterns from lines and commas', () => {
    expect(parsePatterns(' deploy/**/*.twx\n\n./toolkits/*.twx , /x.twx ', ['**/*.twx'])).toEqual(['deploy/**/*.twx', 'toolkits/*.twx', 'x.twx']);
    expect(parsePatterns('  ', ['**/*.twx'])).toEqual(['**/*.twx']);
  });

  it('orders tag names by version: numbers as numbers', () => {
    const tags = ['prod-9', 'prod-10', 'prod-2', 'prod-2026.11.30', 'prod-2026.12.1', 'staging-99', 'prod-1.0.10', 'prod-1.0.9'];
    expect([...tags].sort(compareVersionNames)).toEqual(['prod-1.0.9', 'prod-1.0.10', 'prod-2', 'prod-9', 'prod-10', 'prod-2026.11.30', 'prod-2026.12.1', 'staging-99']);
    expect(newestMatch(tags, 'prod-*')).toBe('prod-2026.12.1');
    expect(newestMatch(['prod-9', 'prod-10'], 'prod-*')).toBe('prod-10');
    expect(newestMatch(tags, 'release-*')).toBeUndefined();
  });
});

describe('inputs', () => {
  const read = (values: Record<string, string>) => (name: string) => values[name];

  it('defaults', () => {
    expect(readSettings(read({}))).toEqual({
      paths: ['**/*.twx'],
      baseline: { kind: 'target' },
      includeToolkits: false,
      report: true,
      comment: true,
      failOnError: true,
    });
  });

  it('a baseline branch or a tag pattern, not both; booleans as YAML takes them', () => {
    expect(readSettings(read({ 'baseline-branch': 'prod' })).baseline).toEqual({ kind: 'branch', branch: 'prod' });
    expect(readSettings(read({ 'baseline-tag': 'prod-*' })).baseline).toEqual({ kind: 'tag', pattern: 'prod-*' });
    expect(() => readSettings(read({ 'baseline-branch': 'prod', 'baseline-tag': 'prod-*' }))).toThrow(/not both/);
    expect(readSettings(read({ report: 'False', 'include-toolkits': 'TRUE' }))).toMatchObject({ report: false, includeToolkits: true });
    expect(() => readSettings(read({ comment: 'yes' }))).toThrow('The input comment must be true or false (got "yes").');
  });
});

describe('the comment', () => {
  let result: TwxDiffResult;
  const sha = (c: string) => c.repeat(40);
  const state = (over: Partial<PrepareState> = {}): PrepareState => ({
    version: 1,
    status: 'changes',
    settings: readSettings(() => undefined),
    head: { kind: 'commit', name: sha('b'), sha: sha('b') },
    baseline: { kind: 'branch', name: 'main', sha: sha('a') },
    hasChanges: true,
    apps: [{ key: '2066.syn', name: 'Synthetic App (SYN)', report: { file: '/tmp/r.html', slot: 1 } }],
    ...over,
  });
  const urls = { slots: new Map([[1, 'https://github.com/o/r/actions/runs/1/artifacts/11']]) };

  beforeAll(async () => {
    const ex = await syntheticExports();
    result = await diffTwx(ex.base, ex.head, { baseName: 'App - 1.twx', headName: 'App - 2.twx', includeToolkitContents: true });
  });

  it('starts with the marker and the report link, ends with the versions and the baseline', () => {
    const body = commentBody(state(), result, urls);
    expect(body.split('\n').slice(0, 3)).toEqual([
      COMMENT_MARKER,
      '**[Open the interactive report](https://github.com/o/r/actions/runs/1/artifacts/11)**',
      '<sub>Diagrams and code diffs; opening a workflow artifact needs a GitHub login. Tip: Cmd/Ctrl+click a link to open the report in a new tab.</sub>',
    ]);
    expect(body.trimEnd().split('\n').pop()).toBe('<sub>Compared by twx-diff 0.0.0 · baseline: branch main (aaaaaaa) · head: bbbbbbb</sub>');
  });

  it('links the objects inside a toolkit by the report key "<toolkit key>/<id>"', () => {
    const body = commentBody(state(), result, urls);
    expect(body).toContain('#### Inside toolkit Synthetic Kit');
    const kit = result.apps[0].toolkits.find((t) => t.contents)!;
    const inner = kit.contents!.objects.find((o: ObjectDiff) => o.status !== 'unchanged')!;
    expect(body).toContain(`#object=${encodeURIComponent(`${kit.key}/${inner.id}`)}`);
  });

  it('escapes branch and tag names', () => {
    const body = commentBody(state({ baseline: { kind: 'tag', name: 'prod_*<b>[x](y)', sha: sha('c') } }), result, urls);
    expect(body).toContain('baseline: tag prod\\_\\*&lt;b&gt;\\[x\\](y) (ccccccc)');
  });

  it('stays within 65,536 characters: object sections dropped from the end, the links and the footer kept', () => {
    const app = result.apps[0];
    const many: ObjectDiff[] = [];
    for (let i = 0; i < 400; i++) for (const o of app.objects.filter((x) => x.status !== 'unchanged')) many.push({ ...o, id: `${o.id}-${i}`, name: `${o.name} ${i}` });
    const big: TwxDiffResult = { ...result, apps: [{ ...app, objects: many }] };
    const body = commentBody(state(), big, urls);
    expect(body.length).toBeLessThanOrEqual(MAX_COMMENT_LENGTH);
    expect(body.length).toBeGreaterThan(MAX_COMMENT_LENGTH - 2000);
    expect(body).toMatch(/_\d+ more objects, see the full report\._/);
    expect(body).toContain('**[Open the interactive report]');
    expect(body.trimEnd().endsWith('</sub>')).toBe(true);
    // The same input gives the same cut.
    expect(commentBody(state(), big, urls)).toBe(body);
  });

  it('reports past the fifth: one zip link, their objects not linked', () => {
    const apps = [...Array(6).keys()].map((i) => ({ key: i === 5 ? '2066.syn' : `k${i}`, name: `App ${i}`, report: { file: `/tmp/${i}.html`, slot: i < 5 ? i + 1 : 0 } }));
    const slots = new Map([...Array(5).keys()].map((i) => [i + 1, `https://github.com/o/r/actions/runs/1/artifacts/${i + 1}`]));
    const body = commentBody(state({ apps }), result, { slots, more: 'https://github.com/o/r/actions/runs/1/artifacts/99' });
    expect(body).toContain('[1 more app (zip)](https://github.com/o/r/actions/runs/1/artifacts/99)');
    expect(body).not.toContain('#object=');
    expect(body).toContain('<a id="twx-diff-');
  });

  it('no TWX anymore, and errors, with the footer', () => {
    expect(commentBody(state({ status: 'no-twx', baseline: undefined, head: undefined }), undefined, urls)).toBe(
      `${COMMENT_MARKER}\n## TWX changes\n\nNo TWX changes in this PR anymore.\n\n<sub>Compared by twx-diff 0.0.0</sub>\n`,
    );
    expect(summaryBody(state({ status: 'no-twx' }), undefined, urls)).toBe('## TWX changes\n\nThis pull request changes no TWX file.\n');
    expect(commentBody(state({ status: 'error', error: 'a.twx: <bad> *zip*' }), undefined, urls)).toContain('**The TWX comparison failed:** a.twx: &lt;bad&gt; \\*zip\\*');
    expect(footer(state())).toContain('head: bbbbbbb');
  });
});
