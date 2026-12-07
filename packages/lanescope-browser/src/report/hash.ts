// The hash of report.html: the report's id (its data is in the extension's
// IndexedDB), then the selection as twx-diff-report's deep links write it
// (formatDeepLink):
//
//   #report=<id>&object=<object id>&node=<element id>&view=…&level=…
//
// No imports: the panel uses it too (without the report page's code).

/** The report's id in a hash ("#report=…&object=…"). */
export function reportIdOf(hash: string): string | undefined {
  const id = new URLSearchParams(hash.replace(/^#/, '')).get('report');
  return id !== null && /^[\w-]{1,100}$/.test(id) ? id : undefined;
}

/** The hash of the report `id` with a deep link ("#object=…", or "" for none). */
export function reportHash(id: string, deepLink: string): string {
  const rest = deepLink.replace(/^#/, '');
  return `#report=${encodeURIComponent(id)}${rest ? `&${rest}` : ''}`;
}

/** The deep link of an object and an element, as twx-diff-report's formatDeepLink writes it. */
export function objectLink(link: { object?: string; node?: string }): string {
  const parts: string[] = [];
  if (link.object) parts.push(`object=${encodeURIComponent(link.object)}`);
  if (link.node) parts.push(`node=${encodeURIComponent(link.node)}`);
  return parts.length > 0 ? `#${parts.join('&')}` : '';
}

export const MISSING_REPORT_MESSAGE = 'This report is no longer kept in this browser (Lanescope keeps the last three, and Clear cache removes them). Open it again from the Changes tab.';
