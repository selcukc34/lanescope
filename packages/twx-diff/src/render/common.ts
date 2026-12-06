// What the text and markdown renderers share: labels of kinds, counts and
// changes, and the order in which sections are shown.

import type { TwxObjectKind } from 'twx-kit/core';
import type { AppDiff, DiffCounts, ElementChange, FieldChange, ItemChange, ObjectDiff, Tally } from '../types';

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
