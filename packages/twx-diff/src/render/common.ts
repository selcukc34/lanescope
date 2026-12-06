// What the text and markdown renderers share: labels of kinds, counts and
// changes, and the order in which sections are shown.

import type { TwxObjectKind } from 'twx-kit/core';
import { isGeneratedObject, linesNote } from '../labels';
import type { AppDiff, DiffCounts, ElementChange, FieldChange, ItemChange, Location, MappingChange, ObjectDiff, ScriptChange, Tally, ToolkitChange } from '../types';

const KIND_LABELS: Readonly<Record<TwxObjectKind, string>> = {
  bpd: 'Process',
  service: 'Service',
  businessObject: 'Business object',
  epv: 'EPV',
  environmentVariables: 'Environment variables',
  uca: 'UCA',
  participant: 'Team',
  coachView: 'Coach view',
  managedAsset: 'Managed file',
  projectDefaults: 'Project defaults',
  trackingGroup: 'Tracking group',
  externalServiceFile: 'External service file',
  userAttributeDefinition: 'User attribute',
  resourceBundleGroup: 'Resource bundle',
  uiTheme: 'Theme',
  restService: 'REST service',
  unknown: 'Object',
};

const SERVICE_LABELS: Readonly<Record<string, string>> = {
  serviceFlow: 'Service flow',
  clientSideHumanService: 'Client-side human service',
  externalService: 'External service',
  ucaService: 'UCA service',
  deploymentService: 'Deployment service',
  heritageHumanService: 'Heritage human service',
};

export function kindLabel(o: Pick<ObjectDiff, 'kind' | 'serviceType'>): string {
  if (o.kind === 'service' && o.serviceType && SERVICE_LABELS[o.serviceType]) return SERVICE_LABELS[o.serviceType];
  return KIND_LABELS[o.kind] ?? o.kind;
}

/** The rows of the summary table, in order. */
export function summaryRows(counts: DiffCounts): Array<[string, Tally]> {
  return [
    ['Processes', counts.processes],
    ['Services', counts.services],
    ['Activities', counts.activities],
    ['Flows', counts.flows],
    ['Scripts', counts.scripts],
    ['Mappings', counts.mappings],
    ['Variables', counts.variables],
    ['Business objects', counts.businessObjects],
    ['Other objects', counts.otherObjects],
    ['Toolkits', counts.toolkits],
  ];
}

/** Objects that get a section: every one but the unchanged. */
export function listedObjects(app: AppDiff): ObjectDiff[] {
  return app.objects.filter((o) => o.status !== 'unchanged');
}

export const NONE = '(none)';
/** Longest value shown in a change line; longer ones are cut. */
export const MAX_VALUE_LENGTH = 120;

export function cut(value: string, max = MAX_VALUE_LENGTH): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** "Field: before → after", "Field: note". */
export function fieldText(c: FieldChange): string {
  if (c.note !== undefined && c.before === undefined && c.after === undefined) return `${c.field}: ${c.note}`;
  const value = (v: string | undefined) => (v === undefined ? NONE : `"${cut(v)}"`);
  return `${c.field}: ${value(c.before)} → ${value(c.after)}${c.note ? ` (${c.note})` : ''}`;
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

/** "Input added: amount (Decimal)", "Field changed: weight: Type: …". */
export function itemText(i: ItemChange): string {
  const head = `${GROUP_LABELS[i.group]} ${i.status}: ${i.name}`;
  if (i.status !== 'changed') return i.detail ? `${head} (${cut(i.detail)})` : head;
  return `${head}: ${i.changes.map(fieldText).join('; ')}`;
}

/** "Call activity "Check Credit"" (with "in Sub-process" when nested). */
export function elementTitle(e: ElementChange): string {
  const where = e.enclosing.length > 0 ? ` in ${e.enclosing.join(' › ')}` : '';
  return `${e.type} "${e.name}"${where}`;
}

/** "Renamed from "x"; Lane: …" for a changed element. */
export function elementChangesText(e: ElementChange): string {
  const parts = e.previousName !== undefined ? [`Renamed from "${e.previousName}"`] : [];
  parts.push(...e.changes.map(fieldText));
  return parts.join('; ');
}

export function snapshotText(app: AppDiff): string {
  const b = app.base?.snapshot ?? app.base?.fileName;
  const h = app.head?.snapshot ?? app.head?.fileName;
  if (b && h) return b === h ? b : `${b} → ${h}`;
  return h ?? b ?? '';
}

export function totalCounts(app: AppDiff): string {
  const o = app.counts.objects;
  return `${o.added} added, ${o.removed} removed, ${o.changed + o.renamed} changed, ${o.unchanged} unchanged`;
}

/** "Client-side human service" → "client-side human service"; "UCA service" stays. */
const lowerFirst = (s: string) => (/^[A-Z][A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * A readable name for an object. Objects BAW generates are named after their
 * id; they are named after what calls them instead ('Generated UI of "Review"
 * (Loan Process)'), else "Unnamed <kind> <first 8 digits of the id>". The id
 * itself stays in the JSON result.
 */
export function objectLabel(o: Pick<ObjectDiff, 'kind' | 'serviceType' | 'id' | 'name' | 'callers'>): string {
  if (!isGeneratedObject(o.kind, o.id, o.name)) return o.name;
  const kind = lowerFirst(kindLabel(o));
  const c = o.callers[0];
  if (c) {
    const what = o.serviceType === 'clientSideHumanService' ? 'Generated UI' : `Generated ${kind}`;
    return c.elementName !== undefined ? `${what} of "${c.elementName}" (${c.objectName})` : `${what} of "${c.objectName}"`;
  }
  return `Unnamed ${kind} ${o.id.replace(/^\d+\./, '').slice(0, 8)}`;
}

/** Labels of an app's objects that BAW named after their id, by id. */
export function generatedLabels(objects: ObjectDiff[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of objects) {
    const label = objectLabel(o);
    if (label !== o.name) out.set(o.id, label);
  }
  return out;
}

/** A location with its first part (an object's name) replaced by the object's label. */
export function locationText(location: Location, objectId: string | undefined, labels: Map<string, string>): string {
  const label = objectId !== undefined ? labels.get(objectId) : undefined;
  return (label !== undefined && location.length > 0 ? [label, ...location.slice(1)] : location).join(' › ');
}

export interface Placed<T> {
  byElement: Map<ElementChange, T[]>;
  own: T[];
}

/**
 * Where each script or mapping change is shown: in the line of the listed
 * element that holds it (a changed element names it among its changes; an
 * added or removed one gets a note), else on a line of its own (those of an
 * added or removed object, or of a holder that is not listed).
 */
function place<T extends { holderId?: string; status: string }>(o: ObjectDiff, list: T[]): Placed<T> {
  const byElement = new Map<ElementChange, T[]>();
  const own: T[] = [];
  for (const s of list) {
    const e = s.holderId === undefined ? undefined : o.elements.find((x) => x.id === s.holderId && (x.status === 'changed' || x.status === s.status));
    if (e) byElement.set(e, [...(byElement.get(e) ?? []), s]);
    else own.push(s);
  }
  return { byElement, own };
}

export const placeScripts = (o: ObjectDiff): Placed<ScriptChange> => place(o, o.scripts);
export const placeMappings = (o: ObjectDiff): Placed<MappingChange> => place(o, o.mappings);

/** " (input mappings: amount)" for the mappings of an added or removed element. */
export function wholeMappingsNote(mappings: MappingChange[]): string {
  const names = (direction: MappingChange['direction']) => [...new Set(mappings.filter((m) => m.direction === direction).map((m) => m.parameter))];
  const parts = [
    ...(names('input').length > 0 ? [`input mappings: ${names('input').join(', ')}`] : []),
    ...(names('output').length > 0 ? [`output mappings: ${names('output').join(', ')}`] : []),
  ];
  return parts.length > 0 ? ` (${parts.join('; ')})` : '';
}

/** "Input mapping changed: amount" (the expressions are added by the renderer, with includeCode). */
export function mappingTitle(m: MappingChange): string {
  return `${m.direction === 'input' ? 'Input' : 'Output'} mapping ${m.status}: ${m.parameter}`;
}

/** "HC6TK (snapshot HC6TK 1)" for an added or removed toolkit, "HC6TK: 1.2 → 1.3" for a changed one. */
export function toolkitText(t: ToolkitChange): string {
  const name = `${t.name}${t.shortName && t.shortName !== t.name ? ` (${t.shortName})` : ''}`;
  if (t.status === 'changed') return `${name}: ${t.baseSnapshot ?? '?'} → ${t.headSnapshot ?? '?'}`;
  const snapshot = t.headSnapshot ?? t.baseSnapshot;
  return snapshot !== undefined ? `${name} (snapshot ${snapshot})` : name;
}

/** " (script: +3 −0 lines)" for the scripts of an added or removed element. */
export function wholeScriptsNote(scripts: ScriptChange[]): string {
  if (scripts.length === 0) return '';
  return ` (${scripts.map((s) => `${s.location[s.location.length - 1]}: ${linesNote(s.linesAdded, s.linesRemoved)}`).join('; ')})`;
}

/** Most layout-only elements named. */
export const MAX_LAYOUT_NAMES = 5;

/** 'Layout only (moved or resized): Start, flow "To End"'; undefined when there are none. */
export function layoutText(o: ObjectDiff): string | undefined {
  if (o.layoutOnlyElements === 0) return undefined;
  const names = o.layoutElements.map((l) => (l.element === 'node' ? l.name : `${l.element} "${l.name}"`));
  if (names.length === 0) return `Layout only (moved or resized): ${o.layoutOnlyElements} element(s)`;
  const more = names.length - MAX_LAYOUT_NAMES;
  return `Layout only (moved or resized): ${names.slice(0, MAX_LAYOUT_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** How the summary counts are made (shown under the summary table). */
export const COUNTS_NOTE =
  'Activities, flows and variables count the changes inside processes and services found in both exports; what an added or removed object holds is in its own section (its scripts and mappings are counted).';

/** "; regenerated by BAW, no visible change: 1 object(s)" when there are any. */
export function regeneratedText(app: AppDiff): string {
  const n = app.counts.objects.regenerated;
  return n > 0 ? `; regenerated by BAW, no visible change: ${n} object(s)` : '';
}
