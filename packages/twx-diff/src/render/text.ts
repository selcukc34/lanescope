// The result as plain text, for a terminal (the CLI's default format).
// Control and bidirectional formatting characters of names and texts are
// replaced, so an export cannot send escape sequences to the terminal.

import type { AppDiff, MappingChange, ObjectDiff, ScriptChange, TwxDiffResult } from '../types';
import {
  elementChangesText,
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
  snapshotText,
  summaryRows,
  toolkitText,
  totalCounts,
  wholeMappingsNote,
  wholeScriptsNote,
} from './common';

export interface TextOptions {
  /** Show the hunks of changed scripts and the text of added ones, and mapping expressions. Default false. */
  includeCode?: boolean;
}

/** Control characters (but tab) and bidi overrides become "?"; line ends become spaces. */
export function safeLine(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\r\n]+/g, ' ').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '?');
}

const MARK: Readonly<Record<ObjectDiff['status'], string>> = { added: '+', removed: '-', changed: '~', renamed: '~', unchanged: ' ' };

/** The hunks of a script, indented; none without includeCode. */
function hunkLines(s: ScriptChange, includeCode: boolean, indent: string): string[] {
  const out: string[] = [];
  if (!includeCode) return out;
  for (const h of s.hunks) {
    out.push(`${indent}  @@ -${h.baseStart},${h.baseLines} +${h.headStart},${h.headLines} @@`);
    for (const l of h.lines) out.push(`${indent}  ${l.op === 'added' ? '+' : l.op === 'removed' ? '-' : ' '}${safeLine(l.text)}`);
  }
  return out;
}

function scriptLines(s: ScriptChange, includeCode: boolean, indent: string, labels: Map<string, string>): string[] {
  const head = `${indent}${s.status === 'changed' ? 'Script changed' : s.status === 'added' ? 'Script added' : 'Script removed'} (+${s.linesAdded} −${s.linesRemoved} lines): ${safeLine(locationText(s.location, s.objectId, labels))}`;
  return [head, ...hunkLines(s, includeCode, indent)];
}

function objectLines(o: ObjectDiff, includeCode: boolean, labels: Map<string, string>): string[] {
  const out = [`  ${MARK[o.status]} ${kindLabel(o)} "${safeLine(labels.get(o.id) ?? o.name)}" (${o.status})`];
  const line = (s: string) => out.push(`      ${safeLine(s)}`);
  if (o.previousName !== undefined) line(`Renamed from "${o.previousName}"`);
  const s = o.summary;
  if (s) {
    if (s.inputs) line(`Inputs: ${s.inputs.join(', ')}`);
    if (s.outputs) line(`Outputs: ${s.outputs.join(', ')}`);
    if (s.activities !== undefined) line(`Activities: ${s.activities}${s.activityNames ? ` (${s.activityNames.join(', ')})` : ''}`);
    if (s.lanes) line(`Lanes: ${s.lanes.join(', ')}`);
    if (s.flows !== undefined) line(`Flows: ${s.flows}`);
    if (s.scripts !== undefined) line(`Scripts: ${s.scripts} (${s.scriptLines ?? 0} lines), mappings: ${s.mappings ?? 0}`);
    if (s.calls) line(`Calls: ${s.calls.join(', ')}`);
    if (s.fields) line(`Fields: ${s.fields.join(', ')}`);
  }
  for (const c of o.changes) line(fieldText(c));
  for (const i of o.items) line(itemText(i));
  const scripts = placeScripts(o);
  const mappings = placeMappings(o);
  const values = (m: MappingChange) => (includeCode ? `: ${m.before ?? '(none)'} → ${m.after ?? '(none)'}` : '');
  for (const e of o.elements) {
    const held = scripts.byElement.get(e) ?? [];
    const heldMappings = mappings.byElement.get(e) ?? [];
    if (e.status === 'changed') line(`${elementTitle(e)}: ${elementChangesText(e)}`);
    else line(`${e.status === 'added' ? 'Added' : 'Removed'} ${elementTitle(e)}${wholeScriptsNote(held)}${wholeMappingsNote(heldMappings)}${e.calls ? ` (calls "${labels.get(e.calls.id) ?? e.calls.name}")` : ''}`);
    if (includeCode) for (const m of heldMappings) line(`  ${mappingTitle(m)}${values(m)}`);
    for (const sc of held) out.push(...hunkLines(sc, includeCode, '      '));
  }
  for (const sc of scripts.own) out.push(...scriptLines(sc, includeCode, '      ', labels));
  for (const m of mappings.own) line(`${mappingTitle(m)} at ${locationText(m.location, m.objectId, labels)}${values(m)}`);
  const layout = layoutText(o);
  if (layout !== undefined) line(layout);
  if (o.callers.length > 0) line(`Called by: ${o.callers.map((c) => locationText(c.location, c.objectId, labels)).join('; ')}`);
  return out;
}

function appLines(app: AppDiff, includeCode: boolean): string[] {
  const out = [`${safeLine(app.name)}${app.shortName ? ` (${safeLine(app.shortName)})` : ''}${app.isToolkit ? ' [toolkit]' : ''}: ${safeLine(snapshotText(app))} [${app.status}]`];
  for (const [role, h] of [['base', app.base], ['head', app.head]] as const) {
    if (h) out.push(`  ${role}: ${safeLine(h.fileName)} (branch ${safeLine(h.branch ?? '?')}, snapshot ${safeLine(h.snapshot ?? '?')}, ${h.objectCount} objects)`);
  }
  out.push(`  Objects: ${totalCounts(app)}`);
  const rows = summaryRows(app.counts).filter(([, t]) => t.added + t.removed + t.changed > 0);
  if (rows.length > 0) {
    out.push(`  ${'Summary'.padEnd(18)}${'added'.padStart(7)}${'removed'.padStart(9)}${'changed'.padStart(9)}`);
    for (const [label, t] of rows) out.push(`  ${label.padEnd(18)}${String(t.added).padStart(7)}${String(t.removed).padStart(9)}${String(t.changed).padStart(9)}`);
  }
  if (app.toolkits.length > 0) {
    out.push('  Toolkits:');
    for (const t of app.toolkits) {
      out.push(`  ${t.status === 'added' ? '+' : t.status === 'removed' ? '-' : '~'} ${safeLine(toolkitText(t))}${t.direct ? '' : ' (packed only)'}`);
      if (t.contents) {
        const labels = generatedLabels(t.contents.objects);
        for (const o of t.contents.objects.filter((x) => x.status !== 'unchanged')) out.push(...objectLines(o, includeCode, labels).map((l) => `    ${l}`));
      }
    }
  }
  const listed = listedObjects(app);
  if (listed.length > 0) out.push('  Objects:');
  const labels = generatedLabels(app.objects);
  for (const o of listed) out.push(...objectLines(o, includeCode, labels));
  const o = app.counts.objects;
  if (o.versionIdOnly + o.skippedByVersionId + o.layoutOnly + o.regenerated > 0) {
    out.push(
      `  Unchanged: ${o.skippedByVersionId} with the same versionId, ${o.versionIdOnly} with only a new versionId, ${o.layoutOnly} with layout changes only` +
        (o.regenerated > 0 ? `, ${o.regenerated} regenerated by BAW with no visible change` : ''),
    );
  }
  for (const i of app.issues) out.push(`  Issue (${i.side}): ${safeLine(i.message)}`);
  return out;
}

/** The result as plain text. */
export function renderText(result: TwxDiffResult, options: TextOptions = {}): string {
  if (result.apps.length === 0) return 'No exports compared.\n';
  const out: string[] = [];
  for (const app of result.apps) {
    if (out.length > 0) out.push('');
    out.push(...appLines(app, options.includeCode ?? false));
  }
  if (!result.hasChanges) out.push('', 'No changes.');
  return `${out.join('\n')}\n`;
}
