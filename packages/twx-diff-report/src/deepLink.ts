// Deep links into a report: the URL hash names what is selected, so a link
// (a pull request comment's object line) opens the report on an object and,
// optionally, an element of its diagram:
//
//   report.html#object=<object key>&node=<element id>&view=head|base|side&level=<level id>
//
// The object key is the object's id (ReportObject.key) and the element id the
// id in the export that twx-diff names (ElementChange.id). Values are
// percent-encoded; unknown parameters are ignored.

import type { DiagramSide } from './types';

export type DiagramView = DiagramSide | 'side';

export interface DeepLink {
  object?: string;
  node?: string;
  view?: DiagramView;
  /** The level of the diagram shown ("" or absent: the object's own; "sub:<id>" a sub-process). */
  level?: string;
}

const VIEWS: readonly string[] = ['head', 'base', 'side'];

/** The selection a hash names ("#object=..&node=.."; a leading "#" is optional). */
export function parseDeepLink(hash: string): DeepLink {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const value = (name: string) => {
    const v = params.get(name);
    return v !== null && v !== '' ? v : undefined;
  };
  const view = value('view');
  return {
    ...(value('object') !== undefined ? { object: value('object') } : {}),
    ...(value('node') !== undefined ? { node: value('node') } : {}),
    ...(view !== undefined && VIEWS.includes(view) ? { view: view as DiagramView } : {}),
    ...(value('level') !== undefined ? { level: value('level') } : {}),
  };
}

/** The hash of a selection ("#object=..."), or "" for none. */
export function formatDeepLink(link: DeepLink): string {
  const parts: string[] = [];
  const add = (name: string, v: string | undefined) => {
    if (v !== undefined && v !== '') parts.push(`${name}=${encodeURIComponent(v)}`);
  };
  add('object', link.object);
  add('node', link.node);
  add('view', link.view);
  add('level', link.level);
  return parts.length > 0 ? `#${parts.join('&')}` : '';
}
