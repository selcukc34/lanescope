// The result as GitHub-flavoured markdown, for a pull request comment. Per
// app: a heading, the snapshots, a summary table and the toolkit changes,
// then one <details> section per added, removed, renamed or changed object.
// Activities link to the section of the object they call; an object's
// section lists who calls it, linked to the callers' sections. With linkFor
// those links (and each object's title and element lines) go to another
// page instead, such as the HTML report (a pull request comment).
//
// Every name and text from an export is escaped: for markdown where markdown
// is read, for HTML inside HTML (summary lines), and "@name" and "#123"
// cannot mention a user or link an issue. Code goes into fenced blocks whose
// fence is longer than any run of backticks inside. When the output would
// pass maxLength, object sections are dropped from the end (in their stable
// order) and a closing line counts them.

import { digest } from '../normalize';
import type { AppDiff, CalledRef, ElementChange, MappingChange, ObjectDiff, ScriptChange, TwxDiffResult } from '../types';
import {
  COUNTS_NOTE,
  cut,
  elementTitle,
  fieldText,
  generatedLabels,
  itemText,
  kindLabel,
  layoutText,
  listedObjects,
  locationText,
  mappingTitle,
  placeMappings,
  placeScripts,
  regeneratedText,
  snapshotText,
  summaryRows,
  toolkitText,
  wholeMappingsNote,
  wholeScriptsNote,
} from './common';

export interface MarkdownOptions {
  /** Show script hunks (and the text of added scripts) and mapping expressions. Default false. */
  includeCode?: boolean;
  /** Longest output, in characters (GitHub comments take 65,536). Default 60,000. */
  maxLength?: number;
  /**
   * Where an object (and an element of it) links to, such as a deep link into
   * the HTML report; undefined keeps the section link inside the markdown.
   * Only http(s) URLs and "#" fragments are used. Without linkFor, objects
   * link to their sections in the markdown.
   */
  linkFor?: (objectId: string, nodeId: string | undefined, context: LinkContext) => string | undefined;
}

/** What linkFor is told besides the ids: the app, and the toolkit's key for an object inside a packed toolkit (includeToolkitContents). */
export interface LinkContext {
  app: AppDiff;
  toolkit?: string;
}

export const DEFAULT_MAX_LENGTH = 60000;

/** Control and bidi formatting characters dropped, line ends as spaces; "@" and "#" kept from mentioning and linking. */
function plain(s: string): string {
  return (
    s
      .replace(/[\r\n]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '')
      .replace(/@(?=\w)/g, '@​')
      .replace(/#(?=\d)/g, '#​')
  );
}

/**
 * Text for markdown: HTML escaped, and the punctuation that starts markup
 * anywhere (\\ ` * _ [ ] | ~) backslash-escaped; "#", "+", "-" and a number
 * followed by "." only where a line could start with them.
 */
export function md(s: string): string {
  return plain(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]|~]/g, (c) => `\\${c}`)
    .replace(/^([#+-])/, '\\$1')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}

/** Text inside HTML (summary lines): entities only, markdown punctuation too (a backslash would show). */
export function html(s: string): string {
  return plain(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/[`*_[\]|~\\]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A fenced code block, its fence longer than any backtick run in the code. */
function codeBlock(language: string, lines: string[]): string {
  // eslint-disable-next-line no-control-regex
  const body = lines.map((l) => l.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '')).join('\n');
  const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${body}\n${fence}`;
}

/** An inline code span safe for any text. */
function inlineCode(s: string): string {
  const text = plain(cut(s, 200));
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks} ${text} ${ticks}`;
}

const anchorOf = (app: AppDiff, id: string) => `twx-diff-${digest(`${app.key}\u0000${id}`).slice(0, 12)}`;

/** A URL linkFor gave, made safe for a markdown link and an HTML attribute; undefined unless http(s) or a fragment. */
function safeUrl(url: string | undefined): string | undefined {
  if (url === undefined || !/^(https?:\/\/|#)/i.test(url)) return undefined;
  return url.replace(/[\s<>"'()\\`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`).replace(/&/g, '&amp;');
}

/** The links of one app's sections: linkFor's, else the anchors of the sections the markdown holds. */
class Links {
  constructor(
    private readonly app: AppDiff,
    private readonly sections: Set<string>,
    private readonly linkFor: MarkdownOptions['linkFor'],
    private readonly toolkit?: string,
  ) {}

  /** The page linkFor gives for an object or an element of it. */
  external(objectId: string, nodeId?: string): string | undefined {
    if (!this.linkFor) return undefined;
    return safeUrl(this.linkFor(objectId, nodeId, { app: this.app, ...(this.toolkit !== undefined ? { toolkit: this.toolkit } : {}) }));
  }

  /** Where a name of a listed object links: linkFor's page, else its section; undefined for an object without a section. */
  object(objectId: string, nodeId?: string): string | undefined {
    if (!this.sections.has(objectId)) return undefined;
    return this.external(objectId, nodeId) ?? `#${anchorOf(this.app, objectId)}`;
  }

  /** True when a section needs its anchor: something links to it inside the markdown. */
  needsAnchor(objectId: string): boolean {
    return this.external(objectId) === undefined;
  }
}

const STATUS_WORDS: Readonly<Record<ObjectDiff['status'], string>> = { added: 'added', removed: 'removed', changed: 'changed', renamed: 'renamed', unchanged: 'unchanged' };

/** The hunks of a script as a diff block (with blank lines around it); none without includeCode. */
function scriptCode(s: ScriptChange, includeCode: boolean): string[] {
  if (!includeCode) return [];
  const lines: string[] = [];
  for (const h of s.hunks) {
    lines.push(`@@ -${h.baseStart},${h.baseLines} +${h.headStart},${h.headLines} @@`);
    for (const l of h.lines) lines.push(`${l.op === 'added' ? '+' : l.op === 'removed' ? '-' : ' '}${l.text}`);
  }
  return lines.length > 0 ? ['', codeBlock('diff', lines), ''] : [];
}

function scriptMarkdown(s: ScriptChange, includeCode: boolean, labels: Map<string, string>): string[] {
  const what = s.status === 'changed' ? 'Script changed' : s.status === 'added' ? 'Script added' : 'Script removed';
  return [`- ${what} (+${s.linesAdded} −${s.linesRemoved} lines): ${md(locationText(s.location, s.objectId, labels))}`, ...scriptCode(s, includeCode)];
}

/** ": `before` → `after`" with includeCode, else nothing. */
function mappingValues(m: MappingChange, includeCode: boolean): string {
  if (!includeCode) return '';
  const value = (v: string | undefined) => (v === undefined ? '(none)' : inlineCode(v));
  return `: ${value(m.before)} → ${value(m.after)}`;
}

function mappingMarkdown(m: MappingChange, includeCode: boolean, labels: Map<string, string>): string {
  return `- ${md(mappingTitle(m))} at ${md(locationText(m.location, m.objectId, labels))}${mappingValues(m, includeCode)}`;
}

/** The expressions of the mappings an element holds, as nested items; none without includeCode. */
function heldMappings(mappings: MappingChange[], includeCode: boolean): string[] {
  return includeCode ? mappings.map((m) => `  - ${md(mappingTitle(m))}${mappingValues(m, includeCode)}`) : [];
}

/** A called object: a link to its section when it has one, else its name (and toolkit). */
function calledName(calls: CalledRef, links: Links, labels: Map<string, string>): string {
  if (calls.scope !== 'app') return `${md(calls.name)} (${md(calls.scope)})`;
  const name = md(labels.get(calls.id) ?? calls.name);
  const link = links.object(calls.id);
  return link !== undefined ? `[${name}](${link})` : name;
}

/** Changes that name the called object; shown with a link to it instead of a second "calls" link. */
const CALL_FIELDS = new Set(['Called', 'External service']);

/** One line for an element: its changes (the scripts and mappings it holds among them), or added or removed with notes on its scripts and mappings. */
function elementMarkdown(
  o: ObjectDiff,
  e: ElementChange,
  held: { scripts: ScriptChange[]; mappings: MappingChange[] },
  links: Links,
  labels: Map<string, string>,
  includeCode: boolean,
): string[] {
  const { scripts, mappings } = held;
  const calls = e.calls ? ` → calls ${calledName(e.calls, links, labels)}` : '';
  const below = [...heldMappings(mappings, includeCode), ...scripts.flatMap((s) => scriptCode(s, includeCode))];
  const node = links.external(o.id, e.id);
  const linked = (text: string) => (node !== undefined ? `[${text}](${node})` : text);
  if (e.status !== 'changed') {
    const notes = md(`${wholeScriptsNote(scripts)}${wholeMappingsNote(mappings)}`);
    return [`- ${linked(md(`${e.status === 'added' ? 'Added' : 'Removed'} ${elementTitle(e)}`))}${notes}${calls}`, ...below];
  }
  const parts = e.previousName !== undefined ? [md(`Renamed from "${e.previousName}"`)] : [];
  let callShown = false;
  for (const c of e.changes) {
    if (e.calls && CALL_FIELDS.has(c.field) && c.after !== undefined) {
      parts.push(`${md(c.field)}: ${c.before !== undefined ? md(`"${cut(c.before)}"`) : '(none)'} → ${calledName(e.calls, links, labels)}`);
      callShown = true;
    } else {
      parts.push(md(fieldText(c)));
    }
  }
  return [`- ${linked(md(elementTitle(e)))}: ${parts.join('; ')}${callShown ? '' : calls}`, ...below];
}

function objectSection(app: AppDiff, o: ObjectDiff, links: Links, labels: Map<string, string>, includeCode: boolean): string {
  const lines: string[] = [];
  const name = html(labels.get(o.id) ?? o.name);
  const page = links.external(o.id);
  const title = `<b>${html(kindLabel(o))}</b> ${page !== undefined ? `<a href="${page}">${name}</a>` : name} — ${STATUS_WORDS[o.status]}`;
  if (links.needsAnchor(o.id)) lines.push(`<a id="${anchorOf(app, o.id)}"></a>`);
  lines.push('<details>', `<summary>${title}</summary>`, '');
  if (o.previousName !== undefined) lines.push(`- Renamed from ${md(`"${o.previousName}"`)}`);
  const s = o.summary;
  if (s) {
    if (s.inputs) lines.push(`- Inputs: ${md(s.inputs.join(', '))}`);
    if (s.outputs) lines.push(`- Outputs: ${md(s.outputs.join(', '))}`);
    if (s.activities !== undefined) lines.push(`- Activities: ${s.activities}${s.activityNames ? ` (${md(s.activityNames.join(', '))})` : ''}`);
    if (s.lanes) lines.push(`- Lanes: ${md(s.lanes.join(', '))}`);
    if (s.flows !== undefined) lines.push(`- Flows: ${s.flows}`);
    if (s.scripts !== undefined) lines.push(`- Scripts: ${s.scripts} (${s.scriptLines ?? 0} lines); mappings: ${s.mappings ?? 0}`);
    if (s.calls) lines.push(`- Calls: ${md(s.calls.join(', '))}`);
    if (s.fields) lines.push(`- Fields: ${md(s.fields.join(', '))}`);
  }
  for (const c of o.changes) lines.push(`- ${md(fieldText(c))}`);
  for (const i of o.items) lines.push(`- ${md(itemText(i))}`);
  const scripts = placeScripts(o);
  const mappings = placeMappings(o);
  for (const e of o.elements) {
    lines.push(...elementMarkdown(o, e, { scripts: scripts.byElement.get(e) ?? [], mappings: mappings.byElement.get(e) ?? [] }, links, labels, includeCode));
  }
  for (const sc of scripts.own) lines.push(...scriptMarkdown(sc, includeCode, labels));
  for (const m of mappings.own) lines.push(mappingMarkdown(m, includeCode, labels));
  const layout = layoutText(o);
  if (layout !== undefined) lines.push(`- ${md(layout)}`);
  if (o.callers.length > 0) {
    const callers = o.callers.map((c) => {
      const text = md(locationText(c.location, c.objectId, labels));
      const link = c.objectId !== o.id ? links.object(c.objectId, c.elementId) : undefined;
      return link !== undefined ? `[${text}](${link})` : text;
    });
    lines.push(`- Called by: ${callers.join('; ')}`);
  }
  lines.push('', '</details>');
  return lines.join('\n');
}

function appHeader(app: AppDiff): string {
  const lines: string[] = [];
  const name = `${app.name}${app.shortName ? ` (${app.shortName})` : ''}`;
  lines.push(`### ${md(name)}${app.isToolkit ? ' (toolkit)' : ''}: ${md(snapshotText(app))}`);
  lines.push('');
  const files = [app.base ? `base ${md(app.base.fileName)}` : undefined, app.head ? `head ${md(app.head.fileName)}` : undefined].filter(Boolean);
  const status = app.status === 'added' ? 'New app. ' : app.status === 'removed' ? 'App removed. ' : app.status === 'unchanged' ? 'No changes. ' : '';
  lines.push(`${status}${files.join(', ')}`);
  lines.push('');
  lines.push('| | Added | Removed | Changed |', '| --- | ---: | ---: | ---: |');
  for (const [label, t] of summaryRows(app.counts)) lines.push(`| ${label} | ${t.added} | ${t.removed} | ${t.changed} |`);
  lines.push('', `<sub>${COUNTS_NOTE}</sub>`);
  const o = app.counts.objects;
  lines.push('');
  lines.push(
    `Objects: ${o.added} added, ${o.removed} removed, ${o.changed + o.renamed} changed, ${o.unchanged} unchanged` +
      (o.layoutOnly + o.layoutOnlyElements > 0 ? `; layout only: ${o.layoutOnly} object(s), ${o.layoutOnlyElements} element(s)` : '') +
      regeneratedText(app) +
      '.',
  );
  if (app.toolkits.length > 0) {
    lines.push('', '**Toolkits**', '');
    for (const t of app.toolkits) {
      const contents = t.contents ? `; ${t.contents.objects.filter((x) => x.status !== 'unchanged').length} object(s) changed inside` : '';
      lines.push(`- ${t.status === 'added' ? 'Added' : t.status === 'removed' ? 'Removed' : 'Snapshot changed'}: ${md(toolkitText(t))}${t.direct ? '' : ' (packed only)'}${contents}`);
    }
  }
  if (app.issues.length > 0) {
    lines.push('', `<sub>${app.issues.length} reading issue(s), see the full report.</sub>`);
  }
  return lines.join('\n');
}

/** The result as markdown for a pull request comment. */
export function renderMarkdown(result: TwxDiffResult, options: MarkdownOptions = {}): string {
  const includeCode = options.includeCode ?? false;
  const maxLength = Math.max(200, options.maxLength ?? DEFAULT_MAX_LENGTH);
  const blocks: Array<{ text: string; object: boolean }> = [{ text: '## TWX changes', object: false }];
  if (result.apps.length === 0) blocks.push({ text: 'No exports compared.', object: false });
  for (const app of result.apps) {
    blocks.push({ text: appHeader(app), object: false });
    const listed = listedObjects(app);
    const links = new Links(app, new Set(listed.map((o) => o.id)), options.linkFor);
    const labels = generatedLabels(app.objects);
    for (const o of listed) blocks.push({ text: objectSection(app, o, links, labels, includeCode), object: true });
    for (const t of app.toolkits) {
      if (!t.contents) continue;
      const inner = t.contents.objects.filter((x) => x.status !== 'unchanged');
      if (inner.length === 0) continue;
      blocks.push({ text: `#### ${md(`Inside toolkit ${t.name}`)}`, object: false });
      const innerApp = { ...app, key: `${app.key}\u0000${t.key}` };
      const innerLinks = new Links(innerApp, new Set(inner.map((o) => o.id)), options.linkFor && ((id, node, context) => options.linkFor!(id, node, { ...context, app })), t.key);
      const innerLabels = generatedLabels(t.contents.objects);
      for (const o of inner) blocks.push({ text: objectSection(innerApp, o, innerLinks, innerLabels, includeCode), object: true });
    }
  }
  if (!result.hasChanges && result.apps.length > 0) blocks.push({ text: 'No changes.', object: false });

  const join = (list: typeof blocks) => `${list.map((b) => b.text).join('\n\n')}\n`;
  let out = join(blocks);
  if (out.length <= maxLength) return out;

  // Drop object sections from the end until the rest and the closing line fit.
  const kept = [...blocks];
  let dropped = 0;
  const footer = (n: number) => `_${n} more object${n === 1 ? '' : 's'}, see the full report._`;
  while (dropped < blocks.filter((b) => b.object).length) {
    let last = -1;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (kept[i].object) {
        last = i;
        break;
      }
    }
    if (last < 0) break;
    kept.splice(last, 1);
    dropped++;
    out = join([...kept, { text: footer(dropped), object: false }]);
    if (out.length <= maxLength) return out;
  }
  // Even the headers do not fit: cut them, at a line end.
  const closing = `\n\n${footer(dropped)}\n`;
  const body = join(kept).slice(0, maxLength - closing.length);
  return `${body.slice(0, Math.max(0, body.lastIndexOf('\n')))}${closing}`;
}
