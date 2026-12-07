// What the report shows about an object below its diagram (or alone, for an
// object without one): its changed values, items, elements, scripts (code
// diffs), mappings, layout-only elements and callers, as tables; and the
// side panel of a selected element. Values are shown as twx-diff gives them
// (secret-looking values masked "***" by twx-diff).

import type { ElementChange, FieldChange, ItemChange, MappingChange, ObjectDiff, ScriptChange } from 'twx-diff';
import type { DiagramSide, LevelElement, ReportObject } from '../types';
import { scriptBlock, type CodeMode } from './codeView';
import { badge, button, h, type Child } from './dom';

export interface DetailActions {
  /** Shows an element of the object's diagram (by its id in the export), on the side given. */
  reveal(twxId: string, side: DiagramSide): void;
  /** Opens another object of the report. */
  open(key: string): void;
  /** Opens a sub-process level of the shown diagram. */
  openLevel(side: DiagramSide, level: string): void;
  /** True when the report lists an object with this key. */
  has(key: string): boolean;
  /** The report key of an app object by its id (head, else base). */
  keyOf(objectId: string): string | undefined;
  codeMode: CodeMode;
  setCodeMode(mode: CodeMode): void;
  /** True when the object's diagram draws this element (so a location can link to it). */
  drawn(twxId: string, side: DiagramSide): boolean;
}

const NONE = '(none)';
const value = (v: string | undefined) => (v === undefined ? h('span', { class: 'muted' }, NONE) : v);

/** A table of changed values: Field, Before, After (a note alone when the values are not shown). */
export function fieldTable(changes: FieldChange[], first?: { label: string; rows: Child[][] }): HTMLTableElement {
  const head = h('tr', {}, ...(first ? [h('th', {}, first.label)] : []), h('th', {}, 'Field'), h('th', {}, 'Before'), h('th', {}, 'After'));
  const body = h('tbody');
  changes.forEach((c) => {
    const after = c.note !== undefined && c.before === undefined && c.after === undefined ? h('span', { class: 'muted' }, c.note) : value(c.after);
    body.append(h('tr', {}, h('td', {}, c.field), h('td', { class: 'mono' }, c.before === undefined && c.note !== undefined && c.after === undefined ? '' : value(c.before)), h('td', { class: 'mono' }, after, c.note && (c.before !== undefined || c.after !== undefined) ? h('span', { class: 'muted' }, ` (${c.note})`) : null)));
  });
  return h('table', { class: 'data-table' }, h('thead', {}, head), body);
}

const GROUP_LABELS: Readonly<Record<ItemChange['group'], string>> = {
  input: 'Input',
  output: 'Output',
  variable: 'Variable',
  field: 'Field',
  epvVariable: 'EPV variable',
  environmentVariable: 'Environment variable',
  epv: 'EPV link',
  operation: 'Operation',
};

function itemTable(items: ItemChange[]): HTMLTableElement {
  const body = h('tbody');
  for (const i of items) {
    const detail: Child =
      i.status === 'changed'
        ? h('ul', { class: 'plain' }, ...i.changes.map((c) => h('li', {}, `${c.field}: `, h('span', { class: 'mono' }, c.before ?? NONE), ' → ', h('span', { class: 'mono' }, c.after ?? c.note ?? NONE))))
        : (i.detail ?? '');
    body.append(h('tr', {}, h('td', {}, GROUP_LABELS[i.group] ?? i.group), h('td', {}, i.name), h('td', {}, badge(i.status)), h('td', {}, detail)));
  }
  return h('table', { class: 'data-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Item'), h('th', {}, 'Name'), h('th', {}, 'Status'), h('th', {}, 'Details'))), body);
}

/** The side an element is drawn on: the base for a removed one, else the head. */
export const elementSide = (e: Pick<ElementChange, 'status'>): DiagramSide => (e.status === 'removed' ? 'base' : 'head');

function elementTable(o: ObjectDiff, actions: DetailActions): HTMLTableElement {
  const body = h('tbody');
  for (const e of o.elements) {
    const side = elementSide(e);
    const name: Child = actions.drawn(e.id, side) ? button(e.name, () => actions.reveal(e.id, side), { class: 'link', title: 'Show in the diagram' }) : e.name;
    const changes: Child[] = [];
    if (e.previousName !== undefined) changes.push(h('div', {}, 'Renamed from ', h('span', { class: 'mono' }, e.previousName)));
    for (const c of e.changes) changes.push(h('div', {}, `${c.field}: `, h('span', { class: 'mono' }, c.before ?? c.note ?? NONE), ' → ', h('span', { class: 'mono' }, c.after ?? NONE)));
    if (e.calls) {
      const key = e.calls.scope === 'app' ? actions.keyOf(e.calls.id) : undefined;
      changes.push(h('div', {}, 'Calls ', key !== undefined ? button(e.calls.name, () => actions.open(key), { class: 'link' }) : `${e.calls.name}${e.calls.scope !== 'app' ? ` (${e.calls.scope})` : ''}`));
    }
    const where = e.enclosing.length > 0 ? h('div', { class: 'muted' }, `in ${e.enclosing.join(' › ')}`) : null;
    body.append(h('tr', {}, h('td', {}, e.type), h('td', {}, name, where), h('td', {}, badge(e.status)), h('td', {}, ...changes)));
  }
  return h('table', { class: 'data-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Type'), h('th', {}, 'Name'), h('th', {}, 'Status'), h('th', {}, 'Changes'))), body);
}

/** The side a script or mapping is drawn on: the base when it was removed, else the head. */
const heldSide = (s: { status: string }): DiagramSide => (s.status === 'removed' ? 'base' : 'head');

/** The id, on `side`, of the element that holds a script or mapping (a changed element keeps another id in the base). */
export function holderOn(o: ObjectDiff, holderId: string, side: DiagramSide): string {
  if (side === 'head') return holderId;
  const e = o.elements.find((x) => x.id === holderId && x.status !== 'removed');
  return e?.baseId ?? holderId;
}

function revealHeld(o: ObjectDiff, held: { holderId?: string; status: string }, actions: DetailActions): (() => void) | undefined {
  if (held.holderId === undefined) return undefined;
  const side = heldSide(held);
  const id = holderOn(o, held.holderId, side);
  return actions.drawn(id, side) ? () => actions.reveal(id, side) : undefined;
}

function scriptSection(o: ObjectDiff, scripts: Array<{ s: ScriptChange; where: string }>, actions: DetailActions): HTMLElement {
  const section = h('div', { class: 'scripts' });
  const radios = (['unified', 'split'] as const).map((mode) => {
    const input = h('input', { type: 'radio', name: 'code-mode', value: mode, checked: actions.codeMode === mode });
    input.addEventListener('change', () => actions.setCodeMode(mode));
    return h('label', {}, input, mode === 'unified' ? ' Unified' : ' Side by side');
  });
  section.append(h('div', { class: 'code-mode', role: 'radiogroup', 'aria-label': 'Code diff layout' }, ...radios));
  for (const { s, where } of scripts) section.append(scriptBlock(s, where, actions.codeMode, revealHeld(o, s, actions)));
  return section;
}

function mappingTable(o: ObjectDiff, mappings: Array<{ m: MappingChange; where: string }>, actions: DetailActions): HTMLTableElement {
  const body = h('tbody');
  for (const { m, where } of mappings) {
    const reveal = revealHeld(o, m, actions);
    body.append(
      h(
        'tr',
        {},
        h('td', {}, reveal ? button(where, reveal, { class: 'link', title: 'Show in the diagram' }) : where),
        h('td', {}, `${m.direction === 'input' ? 'Input' : 'Output'}: ${m.parameter}`),
        h('td', {}, badge(m.status)),
        h('td', { class: 'mono' }, value(m.before)),
        h('td', { class: 'mono' }, value(m.after)),
      ),
    );
  }
  return h(
    'table',
    { class: 'data-table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Where'), h('th', {}, 'Parameter'), h('th', {}, 'Status'), h('th', {}, 'Before'), h('th', {}, 'After'))),
    body,
  );
}

function summaryList(o: ObjectDiff): HTMLElement | null {
  const s = o.summary;
  if (!s) return null;
  const rows: Array<[string, string]> = [];
  if (s.inputs) rows.push(['Inputs', s.inputs.join(', ')]);
  if (s.outputs) rows.push(['Outputs', s.outputs.join(', ')]);
  if (s.activities !== undefined) rows.push(['Activities', `${s.activities}${s.activityNames ? ` (${s.activityNames.join(', ')})` : ''}`]);
  if (s.lanes) rows.push(['Lanes', s.lanes.join(', ')]);
  if (s.flows !== undefined) rows.push(['Flows', String(s.flows)]);
  if (s.variables !== undefined) rows.push(['Variables', String(s.variables)]);
  if (s.scripts !== undefined) rows.push(['Scripts', `${s.scripts} (${s.scriptLines ?? 0} lines); mappings: ${s.mappings ?? 0}`]);
  if (s.calls) rows.push(['Calls', s.calls.join(', ')]);
  if (s.fields) rows.push(['Fields', s.fields.join(', ')]);
  if (rows.length === 0) return null;
  return h('table', { class: 'data-table' }, h('tbody', {}, ...rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v)))));
}

/** The sections below the diagram of an object (or the whole view of one without a diagram). */
export function objectSections(o: ReportObject, actions: DetailActions): HTMLElement {
  const out = h('div', { class: 'sections' });
  const section = (title: string, ...body: Child[]) => out.append(h('h3', {}, title), ...body.filter((b): b is Node | string => !!b));
  const t = o.toolkitChange;
  if (t) {
    const rows: FieldChange[] = [
      { field: 'Snapshot', ...(t.baseSnapshot !== undefined ? { before: t.baseSnapshot } : {}), ...(t.headSnapshot !== undefined ? { after: t.headSnapshot } : {}) },
      { field: 'Dependency', note: t.direct ? 'listed in package.xml' : 'packed only (a dependency of a dependency)' },
    ];
    section('Toolkit', fieldTable(rows));
    return out;
  }
  const d = o.diff;
  if (!d) return out;
  if (o.hiddenBy === 'regenerated') out.append(h('p', { class: 'muted' }, 'Regenerated by BAW: its element ids were generated again; nothing visible changed.'));
  if (o.hiddenBy === 'layoutOnly') out.append(h('p', { class: 'muted' }, 'Layout only: elements were moved or resized; nothing else changed.'));
  const summary = summaryList(d);
  if (summary) section(d.status === 'added' ? 'What it holds' : 'What it held', summary);
  const changes: FieldChange[] = [...(d.previousName !== undefined ? [{ field: 'Name', before: d.previousName, after: d.name }] : []), ...d.changes];
  if (changes.length > 0) section('Changes', fieldTable(changes));
  if (d.items.length > 0) section('Items', itemTable(d.items));
  if (d.elements.length > 0) section('Elements', elementTable(d, actions));
  const scripts = d.scripts.map((s, i) => ({ s, where: o.scriptWhere?.[i] ?? s.location.join(' › ') }));
  if (scripts.length > 0) section(`Scripts (${scripts.length})`, scriptSection(d, scripts, actions));
  const mappings = d.mappings.map((m, i) => ({ m, where: o.mappingWhere?.[i] ?? m.location.join(' › ') }));
  if (mappings.length > 0) section(`Mappings (${mappings.length})`, mappingTable(d, mappings, actions));
  if (d.layoutElements.length > 0 || d.layoutOnlyElements > 0) {
    const items = d.layoutElements.map((l) => h('li', {}, actions.drawn(l.id, 'head') ? button(l.name, () => actions.reveal(l.id, 'head'), { class: 'link' }) : l.name, h('span', { class: 'muted' }, ` (${l.element})`)));
    section(`Moved or resized (${d.layoutOnlyElements})`, items.length > 0 ? h('ul', {}, ...items) : null);
  }
  if (d.callers.length > 0) {
    const items = d.callers.map((c, i) => {
      const where = o.callerWhere?.[i] ?? c.location.join(' › ');
      const key = c.objectId !== d.id ? actions.keyOf(c.objectId) : undefined;
      return h('li', {}, key !== undefined ? button(where, () => actions.open(key), { class: 'link' }) : where, h('span', { class: 'muted' }, ` (${c.via})`));
    });
    section('Called by', h('ul', {}, ...items));
  }
  if (d.digest) section('Content', fieldTable([{ field: 'Digest of the normalised XML', ...(d.digest.base ? { before: d.digest.base } : {}), ...(d.digest.head ? { after: d.digest.head } : {}) }]));
  if (out.childElementCount === 0) out.append(h('p', { class: 'muted' }, 'No changes to show.'));
  return out;
}

/** The element of the object a diagram element stands for: its change, the scripts and mappings it holds. */
export function elementOf(d: ObjectDiff, side: DiagramSide, twxId: string): { change?: ElementChange; scripts: ScriptChange[]; mappings: MappingChange[]; headId: string } {
  const change = d.elements.find((e) => (side === 'head' ? e.status !== 'removed' && e.id === twxId : (e.status === 'removed' && e.id === twxId) || (e.status === 'changed' && (e.baseId ?? e.id) === twxId)));
  const headId = change?.id ?? twxId;
  const held = <T extends { holderId?: string; status: string }>(list: T[]) =>
    list.filter((x) => x.holderId === headId && (side === 'head' ? x.status !== 'removed' || change?.status === 'changed' : x.status !== 'added' || change?.status === 'changed'));
  return { ...(change ? { change } : {}), scripts: held(d.scripts), mappings: held(d.mappings), headId };
}

/** The side panel of a selected element; `drawn` is its name and BPMN type as the diagram draws it. */
export function nodePanel(o: ReportObject, side: DiagramSide, element: LevelElement | undefined, drawn: { name: string; type: string }, actions: DetailActions): HTMLElement {
  const d = o.diff!;
  const out = h('div', { class: 'node-panel' });
  out.append(h('h2', { class: 'panel-title' }, drawn.name || drawn.type));
  if (!element) {
    out.append(h('p', { class: 'muted' }, 'Not part of the comparison.'));
    return out;
  }
  const { change, scripts, mappings } = elementOf(d, side, element.twxId);
  out.append(h('p', { class: 'muted' }, `${change?.type ?? drawn.type} · ${side === 'head' ? 'Head' : 'Base'}`));
  if (change) out.append(h('p', {}, badge(change.status)));
  else if (element.mark === 'inside') out.append(h('p', {}, 'Changes inside this sub-process.'));
  else if (d.layoutElements.some((l) => l.id === element.twxId)) out.append(h('p', { class: 'muted' }, 'Moved or resized only.'));
  else if (scripts.length === 0 && mappings.length === 0) out.append(h('p', { class: 'muted' }, 'No changes.'));
  const actionsBox = h('div', { class: 'panel-actions' });
  if (element.opens !== undefined) actionsBox.append(button('Open sub-process', () => actions.openLevel(side, element.opens!)));
  if (element.calls) {
    const key = element.calls.key;
    actionsBox.append(
      key !== undefined && actions.has(key)
        ? button(`Open ${element.calls.name}`, () => actions.open(key))
        : h('p', { class: 'muted' }, `Calls ${element.calls.name} (unchanged, not in this report).`),
    );
  }
  if (actionsBox.childElementCount > 0) out.append(actionsBox);
  if (change) {
    const rows: FieldChange[] = [...(change.previousName !== undefined ? [{ field: 'Name', before: change.previousName, after: change.name }] : []), ...change.changes];
    if (change.enclosing.length > 0) out.append(h('p', { class: 'muted' }, `In ${change.enclosing.join(' › ')}`));
    if (rows.length > 0) out.append(fieldTable(rows));
  }
  for (const s of scripts) out.append(scriptBlock(s, s.location[s.location.length - 1] ?? 'script', actions.codeMode));
  if (mappings.length > 0) {
    out.append(
      h('h3', {}, 'Mappings'),
      fieldTable(mappings.map((m) => ({ field: `${m.direction === 'input' ? 'Input' : 'Output'} ${m.parameter} (${m.status})`, ...(m.before !== undefined ? { before: m.before } : {}), ...(m.after !== undefined ? { after: m.after } : {}) }))),
    );
  }
  return out;
}
