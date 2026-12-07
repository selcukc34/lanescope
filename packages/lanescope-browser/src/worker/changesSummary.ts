// The Changes tab's summary of a comparison (twx-diff's AppDiff), with the
// structure of the pull request comment (twx-diff's renderMarkdown): the
// summary table, the object counts, the toolkit changes, and per added,
// removed, renamed or changed object its lines and "Called by", in the
// report's groups (Processes, Services, ...). Texts are twx-diff's own
// labels, so the panel, the comment and the report say the same. No code:
// scripts are named with their line counts, mappings by where they are
// (the code is in the full report). Plain data: the panel sets it as text.

import {
  COUNTS_NOTE,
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
  totalCounts,
  wholeMappingsNote,
  wholeScriptsNote,
  type AppDiff,
  type ElementChange,
  type MappingChange,
  type ObjectDiff,
  type ScriptChange,
} from 'twx-diff';
import { GROUP_LABELS, groupOf, OBJECT_GROUPS, type ObjectGroup } from 'twx-diff-report';
import type { ChangeLine, ChangeObject, ChangesSummary, ItemRef } from '../protocol';

/** What Details shows of an object of the branch (by twx-diff's kind, id and name), if the model holds it. */
export type RefOf = (o: Pick<ObjectDiff, 'kind' | 'id' | 'name'>) => ItemRef | undefined;

/** Longest value of a change line, as twx-diff's renderers cut it. */
const MAX_VALUE_LENGTH = 120;
const cut = (v: string) => (v.length > MAX_VALUE_LENGTH ? `${v.slice(0, MAX_VALUE_LENGTH - 1)}…` : v);

/** Changes that name the called object (shown with it instead of a second "calls"). */
const CALL_FIELDS = new Set(['Called', 'External service']);

export function changesSummary(app: AppDiff, refOf: RefOf, includeToolkits: boolean): ChangesSummary {
  const o = app.counts.objects;
  const layout = o.layoutOnly + o.layoutOnlyElements > 0 ? `; layout only: ${o.layoutOnly} object(s), ${o.layoutOnlyElements} element(s)` : '';
  const groups = new Map<ObjectGroup, ChangeObject[]>(OBJECT_GROUPS.map((g) => [g, []]));
  const labels = generatedLabels(app.objects);
  const byId = new Map(app.objects.map((x) => [x.id, x]));
  for (const x of listedObjects(app)) groups.get(groupOf(x))!.push(changeObject(x, labels, byId, refOf));
  const out: ChangesSummary['groups'] = OBJECT_GROUPS.filter((g) => groups.get(g)!.length > 0).map((g) => ({ label: GROUP_LABELS[g], objects: groups.get(g)! }));
  for (const t of app.toolkits) {
    const inner = t.contents?.objects.filter((x) => x.status !== 'unchanged') ?? [];
    if (inner.length === 0) continue;
    const innerLabels = generatedLabels(t.contents!.objects);
    const innerById = new Map(t.contents!.objects.map((x) => [x.id, x]));
    out.push({ label: `Inside toolkit ${t.name}`, objects: inner.map((x) => ({ ...changeObject(x, innerLabels, innerById, () => undefined), toolkit: t.name })) });
  }
  return {
    app: `${app.name}${app.shortName ? ` (${app.shortName})` : ''}${app.isToolkit ? ' (toolkit)' : ''}`,
    snapshots: snapshotText(app),
    base: app.base?.fileName ?? '',
    head: app.head?.fileName ?? '',
    status: app.status,
    rows: summaryRows(app.counts).map(([label, t]) => ({ label, added: t.added, removed: t.removed, changed: t.changed })),
    countsNote: COUNTS_NOTE,
    objectsLine: `Objects: ${totalCounts(app)}${layout}${regeneratedText(app)}.`,
    toolkits: app.toolkits.map((t) => {
      const contents = t.contents ? `; ${t.contents.objects.filter((x) => x.status !== 'unchanged').length} object(s) changed inside` : '';
      return `${t.status === 'added' ? 'Added' : t.status === 'removed' ? 'Removed' : 'Snapshot changed'}: ${toolkitText(t)}${t.direct ? '' : ' (packed only)'}${contents}`;
    }),
    issues: app.issues.length,
    groups: out,
    hasChanges: app.status !== 'unchanged' && listedObjects(app).length + app.toolkits.length > 0,
    includeToolkits,
  };
}

function changeObject(o: ObjectDiff, labels: Map<string, string>, byId: Map<string, ObjectDiff>, refOf: RefOf): ChangeObject {
  const link = (objectId: string): ChangeLine['link'] => {
    const target = byId.get(objectId);
    const ref = target && target.status !== 'removed' ? refOf(target) : undefined;
    return { objectId, ...(ref ? { ref } : {}) };
  };
  const lines: ChangeLine[] = [];
  const add = (text: string) => lines.push({ text });
  if (o.previousName !== undefined) add(`Renamed from "${o.previousName}"`);
  const s = o.summary;
  if (s) {
    if (s.inputs) add(`Inputs: ${s.inputs.join(', ')}`);
    if (s.outputs) add(`Outputs: ${s.outputs.join(', ')}`);
    if (s.activities !== undefined) add(`Activities: ${s.activities}${s.activityNames ? ` (${s.activityNames.join(', ')})` : ''}`);
    if (s.lanes) add(`Lanes: ${s.lanes.join(', ')}`);
    if (s.flows !== undefined) add(`Flows: ${s.flows}`);
    if (s.scripts !== undefined) add(`Scripts: ${s.scripts} (${s.scriptLines ?? 0} lines); mappings: ${s.mappings ?? 0}`);
    if (s.calls) add(`Calls: ${s.calls.join(', ')}`);
    if (s.fields) add(`Fields: ${s.fields.join(', ')}`);
  }
  for (const c of o.changes) add(fieldText(c));
  for (const i of o.items) add(itemText(i));
  const scripts = placeScripts(o);
  const mappings = placeMappings(o);
  for (const e of o.elements) lines.push(elementLine(e, scripts.byElement.get(e) ?? [], mappings.byElement.get(e) ?? [], labels, link));
  for (const sc of scripts.own) add(scriptLine(sc, labels));
  for (const m of mappings.own) add(`${mappingTitle(m)} at ${locationText(m.location, m.objectId, labels)}`);
  const layout = layoutText(o);
  if (layout !== undefined) add(layout);
  const calledBy = o.callers.map((c): ChangeLine => {
    const text = locationText(c.location, c.objectId, labels);
    return c.objectId !== o.id ? { text, link: link(c.objectId) } : { text };
  });
  const ref = o.status !== 'removed' ? refOf(o) : undefined;
  return {
    id: o.id,
    kind: kindLabel(o),
    name: labels.get(o.id) ?? o.name,
    status: o.status as ChangeObject['status'],
    lines,
    calledBy,
    ...(ref ? { ref } : {}),
  };
}

function scriptLine(s: ScriptChange, labels: Map<string, string>): string {
  const what = s.status === 'changed' ? 'Script changed' : s.status === 'added' ? 'Script added' : 'Script removed';
  return `${what} (+${s.linesAdded} −${s.linesRemoved} lines): ${locationText(s.location, s.objectId, labels)}`;
}

/** One line for an element, as the comment writes it (the scripts and mappings it holds as notes, never their code). */
function elementLine(e: ElementChange, scripts: ScriptChange[], mappings: MappingChange[], labels: Map<string, string>, link: (id: string) => ChangeLine['link']): ChangeLine {
  const calledName = e.calls ? (e.calls.scope !== 'app' ? `${e.calls.name} (${e.calls.scope})` : (labels.get(e.calls.id) ?? e.calls.name)) : undefined;
  const callLink = e.calls && e.calls.scope === 'app' ? link(e.calls.id) : undefined;
  const withLink = (text: string): ChangeLine => (callLink ? { text, link: callLink } : { text });
  const calls = calledName !== undefined ? ` → calls ${calledName}` : '';
  if (e.status !== 'changed') {
    return withLink(`${e.status === 'added' ? 'Added' : 'Removed'} ${elementTitle(e)}${wholeScriptsNote(scripts)}${wholeMappingsNote(mappings)}${calls}`);
  }
  const parts = e.previousName !== undefined ? [`Renamed from "${e.previousName}"`] : [];
  let callShown = false;
  for (const c of e.changes) {
    if (e.calls && CALL_FIELDS.has(c.field) && c.after !== undefined) {
      parts.push(`${c.field}: ${c.before !== undefined ? `"${cut(c.before)}"` : '(none)'} → ${calledName}`);
      callShown = true;
    } else {
      parts.push(fieldText(c));
    }
  }
  return withLink(`${elementTitle(e)}: ${parts.join('; ')}${callShown ? '' : calls}`);
}
