// The comparison of a real pair of exports (local/fixtures/pairs/diff-base.twx
// and diff-head.twx; skipped without them): what Lanescope's Changes tab
// lists for each process says the same as the pull request comment
// (twx-diff's markdown, as lanescope-action posts it): the same objects with
// the same status, the same items, the same counts. Every listed element of
// the shown process is mapped to the diagram.

import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderMarkdown, resultOf } from 'twx-diff';
import type { ProcessPackage } from 'lanescope-core/model';
import { comparedProcess, compareVersions, type ProcessComparison, type VersionComparison } from '../../src/diff/compare';
import { readTwxPackage } from '../../src/twx/twxFile';
import { LOCAL_FIXTURE_DIR } from '../localFixtures';

const BASE = path.join(LOCAL_FIXTURE_DIR, 'pairs', 'diff-base.twx');
const HEAD = path.join(LOCAL_FIXTURE_DIR, 'pairs', 'diff-head.twx');
const REAL = existsSync(BASE) && existsSync(HEAD);

/** Markdown text as read: links as their text, escapes and entities undone, quotes dropped (the comment links a called object instead of quoting it). */
function text(s: string): string {
  return s
    .replace(/\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g, '$1')
    .replace(/\\(.)/g, '$1')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\u200b/g, '')
    .replace(/"/g, '');
}

/** The object sections of the comment: "kind|name|status" → its items. */
function commentSections(markdown: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of markdown.matchAll(/<summary><b>(.*?)<\/b> (.*?) — (\w+)<\/summary>\n\n([\s\S]*?)\n\n<\/details>/g)) {
    out.set(`${text(m[1])}|${text(m[2])}|${m[3]}`, m[4].split('\n').filter((l) => l.startsWith('- ')).map((l) => text(l.slice(2))));
  }
  return out;
}

/** What the Changes tab lists, as sections: the other objects, and the shown process when it changed. */
function changesSections(d: ProcessComparison, processName: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of d.other!.rows) {
    if (r.kind === 'Toolkit') continue;
    const callers = r.callers.length > 0 ? [`Called by: ${r.callers.map((c) => c.text).join('; ')}`] : [];
    out.set(`${r.kind}|${r.label}|${r.status}`, [...r.lines.map((l) => l.text), ...callers].map(text));
  }
  const process = d.changed.find((e) => e.elementType === 'process');
  const elements = [
    ...d.changed.filter((e) => e.elementType !== 'process').map((e) => `${e.label}: ${e.changes.filter((c) => !c.startsWith('Inner changes: ')).join('; ')}`),
    ...d.added.map((e) => `Added ${e.label}`),
    ...d.removed.map((e) => `Removed ${e.label}`),
  ].filter((l) => !l.endsWith(': '));
  const lines = [...(process?.changes ?? []), ...elements, ...(d.layout !== undefined ? [d.layout] : [])];
  if (lines.length > 0) out.set(`Process|${processName}|changed`, lines.map(text));
  return out;
}

describe.skipIf(!REAL)('a real pair: Lanescope\'s Changes tab and the pull request comment', () => {
  let base: ProcessPackage;
  let head: ProcessPackage;
  let versions: VersionComparison;
  let comment: string;

  beforeAll(async () => {
    base = await readTwxPackage(BASE);
    head = await readTwxPackage(HEAD);
    versions = await compareVersions(base, head, { base: 'diff-base.twx', current: 'diff-head.twx' });
    if (versions.engine !== 'twx-diff') throw new Error('twx-diff did not compare the pair');
    comment = renderMarkdown(resultOf([versions.app]), { includeCode: false });
  });

  it('lists the same objects, items and toolkits for every process shown', () => {
    const sections = commentSections(comment);
    expect(sections.size).toBeGreaterThan(0);
    for (const p of head.processes) {
      const d = comparedProcess(versions, base, head, p, { showScripts: false })!;
      expect(d.unmapped, p.name).toEqual([]);
      const shown = changesSections(d, p.name);
      // The comment's element lines name what an added element calls, and every section its callers: the Changes tab says that elsewhere.
      const comparable = (lines: string[], isShown: boolean) => lines.filter((l) => !(isShown && l.startsWith('Called by: '))).map((l) => l.replace(/ → calls .*$/, ''));
      expect([...shown.keys()].sort(), p.name).toEqual([...sections.keys()].sort());
      for (const [key, lines] of sections) {
        const isShown = key === `Process|${p.name}|changed`;
        expect(comparable(shown.get(key)!, isShown), `${p.name}: ${key}`).toEqual(comparable(lines, isShown));
      }
      const toolkits = [...comment.matchAll(/^- (Added|Removed|Snapshot changed): (.*)$/gm)].map((m) => `${m[1]}: ${text(m[2])}`);
      const words = { added: 'Added', removed: 'Removed', changed: 'Snapshot changed', renamed: 'Snapshot changed' } as const;
      expect(d.other!.rows.filter((r) => r.kind === 'Toolkit').map((r) => `${words[r.status]}: ${text(r.label)}`)).toEqual(toolkits);
    }
  });

  it('leads every diagram link of Other objects to a diagram the shown export draws, and to the element in it', async () => {
    const exported = (x: { id: string; originalId?: string }) => x.originalId ?? x.id;
    let checked = 0;
    for (const p of head.processes) {
      const d = comparedProcess(versions, base, head, p, { showScripts: false })!;
      for (const r of d.other!.rows) {
        for (const link of [r.link, ...r.lines.map((l) => l.link), ...r.callers.map((c) => c.link)]) {
          if (link?.open !== 'diagram') continue;
          const process = head.processes.find((x) => exported(x) === link.objectId);
          const diagram = process ?? (head.calleeDiagrams!.openability(link.objectId!).openable ? (await head.calleeDiagrams!.read(link.objectId!))?.process : undefined);
          expect(diagram, `${p.name}: ${r.label}`).toBeDefined();
          if (link.nodeId !== undefined) expect([...diagram!.nodes, ...diagram!.flows].some((x) => exported(x) === link.nodeId), `${r.label}: ${link.nodeId}`).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('gives the same counts', () => {
    const counts = /Objects: (\d+) added, (\d+) removed, (\d+) changed, \d+ unchanged; layout only: (\d+) object\(s\), \d+ element\(s\)(?:; regenerated by BAW, no visible change: (\d+) object\(s\))?/.exec(comment);
    expect(counts).not.toBeNull();
    const [added, removed, changed, layoutOnly, regenerated] = counts!.slice(1).map((n) => Number(n ?? 0));
    for (const p of head.processes) {
      const d = comparedProcess(versions, base, head, p, { showScripts: false })!;
      const listed = [...d.other!.rows.filter((r) => r.kind !== 'Toolkit').map((r) => r.status), ...(changesSections(d, p.name).has(`Process|${p.name}|changed`) ? ['changed'] : [])];
      expect({
        added: listed.filter((s) => s === 'added').length,
        removed: listed.filter((s) => s === 'removed').length,
        changed: listed.filter((s) => s === 'changed' || s === 'renamed').length,
        layoutOnly: d.other!.layoutOnly,
        regenerated: d.other!.regenerated,
      }, p.name).toEqual({ added, removed, changed, layoutOnly, regenerated });
    }
  });
});
