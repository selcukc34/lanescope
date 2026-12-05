// Small texts the search results show, shared by Lanescope's webview
// (webview/panelText re-exports them) and the browser extension's panel:
// where a caller is, what calls an object, what a field label is about,
// which icon an object or element gets, and how a file of the Raw XML
// search is named. Pure: no DOM, no vscode.

import type { RawFileInfo } from '../search/rawSearch';
import type { SearchCaller, SearchGroup, SearchObject } from '../search/search';

/** A file path split for display: the folder part (muted) and the file name. */
export function splitRawPath(entryPath: string): { dir: string; name: string } {
  const at = entryPath.lastIndexOf('/');
  return at < 0 ? { dir: '', name: entryPath } : { dir: entryPath.slice(0, at + 1), name: entryPath.slice(at + 1) };
}

/** What a file of the Raw XML search holds, as its head names the kind: "Service flow", else "Object". */
export function rawFileKind(f: Pick<RawFileInfo, 'kind'>): string {
  return f.kind ?? 'Object';
}

/** The head of a file of the Raw XML search: "Approve Order — Service flow", else its file name. */
export function rawFileTitle(f: Pick<RawFileInfo, 'path' | 'title' | 'kind'>): string {
  return f.title !== undefined ? `${f.title} — ${rawFileKind(f)}` : splitRawPath(f.path).name;
}

/**
 * "Toolkit: X · objects/1.y.xml": where a file of the Raw XML search is.
 * With `pathShown` (the head already shows the path), the object's name
 * and kind instead of the path.
 */
export function rawFileInfoText(f: RawFileInfo, pathShown: boolean): string {
  const bits = [];
  if (f.title !== undefined && pathShown) bits.push(rawFileTitle(f));
  if (f.toolkit !== undefined) bits.push(`Toolkit: ${f.toolkit}`);
  if (!pathShown) bits.push(f.path);
  return bits.join(' · ');
}

/** The icons of search results. */
export type IconKind =
  | 'process'
  | 'service'
  | 'humanService'
  | 'dataType'
  | 'task'
  | 'userTask'
  | 'scriptTask'
  | 'callActivity'
  | 'subProcess'
  | 'gateway'
  | 'event'
  | 'flow'
  | 'field'
  | 'file';

/** The icon of an object of the file. */
export function objectIcon(o: Pick<SearchObject, 'kind' | 'label'>): IconKind {
  if (o.kind === 'process') return 'process';
  if (o.kind === 'dataType') return 'dataType';
  return /human service/i.test(o.label) ? 'humanService' : 'service';
}

/** The icon of a result group, by the BPMN kind of its element. */
export function groupIcon(group: Pick<SearchGroup, 'target' | 'kind'>, object: Pick<SearchObject, 'kind' | 'label'>): IconKind {
  const t = group.target;
  if (t.type === 'flow') return 'flow';
  if (t.type === 'dataType') return 'field';
  if (t.type === 'root') return objectIcon(object);
  const kind = group.kind.toLowerCase();
  if (kind.includes('gateway')) return 'gateway';
  if (kind.includes('event')) return 'event';
  if (kind.includes('sub-process')) return 'subProcess';
  if (kind === 'user task') return 'userTask';
  if (kind === 'script task') return 'scriptTask';
  if (kind === 'call activity' || kind === 'service task') return 'callActivity';
  return 'task';
}

/** What a field label is about, for the colour-free pill style of the results. */
export type PillCategory = 'name' | 'documentation' | 'script' | 'condition' | 'mapping' | 'data' | 'setting' | 'call' | 'coach' | 'field';

const SETTING_LABELS = new Set(['Lane', 'Performer', 'Assignment', 'Priority', 'Due date', 'Subject', 'Timer', 'Event', 'Catches', 'Loop']);

/** A loop's expressions and conditions: code, searched like scripts. */
const LOOP_CODE_LABELS = new Set(['Loop maximum', 'Loop condition', 'Loop instances', 'Completion condition']);

export function pillCategory(label: string): PillCategory {
  if (label === 'Name') return 'name';
  if (label === 'Documentation') return 'documentation';
  if (label === 'Script' || LOOP_CODE_LABELS.has(label)) return 'script';
  if (label === 'Condition') return 'condition';
  if (/mapping$/i.test(label)) return 'mapping';
  if (label === 'Field') return 'field';
  if (SETTING_LABELS.has(label)) return 'setting';
  if (label === 'Calls' || label === 'REST service' || label === 'Operation') return 'call';
  if (label.startsWith('Control') || label === 'Binding') return 'coach';
  return 'data';
}

/** "in Process: Order" or "in Service: Price Order": where a caller is. */
export function callerWhere(c: Pick<SearchCaller, 'via' | 'ownerName'>): string {
  return `in ${c.via === 'service' ? 'Service' : 'Process'}: ${c.ownerName}`;
}

/**
 * "called by Order Process, Service: Price Order": what holds the callers
 * (the activities are in the Callers list); "not called" for a service
 * nothing calls; undefined for a process nothing calls.
 */
export function calledByText(o: Pick<SearchObject, 'kind' | 'calledBy'>): string | undefined {
  const callers = o.calledBy;
  if (callers === undefined || (callers.length === 0 && o.kind !== 'service')) return undefined;
  if (callers.length === 0) return 'not called';
  const names = callers.map((c) => (c.via === 'service' ? `Service: ${c.ownerName}` : c.ownerName));
  return `called by ${[...new Set(names)].join(', ')}`;
}
