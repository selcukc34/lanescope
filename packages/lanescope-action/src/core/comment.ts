// The pull request comment (and job summary): one comment, found again by
// its hidden marker and updated on each run. twx-diff's markdown without
// code (scripts and mappings by their line counts only; the code is in the
// HTML report), objects and elements linked into the report
// (`<report url>#object=<id>&node=<id>`), the report links first and the
// versions and baseline last, all within GitHub's 65,536 characters.

import { escapeMarkdown, renderMarkdown, VERSION as TWX_DIFF_VERSION, type TwxDiffResult } from 'twx-diff';
import { formatDeepLink } from 'twx-diff-report';
import { COMMENT_MARKER, MAX_COMMENT_LENGTH, type PrepareState, type ResolvedRef } from './types';

/** The URLs the reports were uploaded to: by slot (1…REPORT_SLOTS), and the zipped artifact of the rest. */
export interface ReportUrls {
  slots: ReadonlyMap<number, string>;
  more?: string;
}

export const NO_TWX_ANYMORE = 'No TWX changes in this PR anymore.';
export const NO_TWX = 'This pull request changes no TWX file.';

const HEADING = '## TWX changes';

/** Room kept free below GitHub's limit, for what GitHub adds and for counting differences. */
const MARGIN = 500;

function refText(ref: ResolvedRef): string {
  const sha = ref.sha.slice(0, 7);
  return ref.kind === 'commit' ? sha : `${ref.kind} ${escapeMarkdown(ref.name)} (${sha})`;
}

/** The closing line: twx-diff's version and the baseline. */
export function footer(state: PrepareState): string {
  const parts = [`Compared by twx-diff ${TWX_DIFF_VERSION}`];
  if (state.baseline) parts.push(`baseline: ${refText(state.baseline)}`);
  if (state.head) parts.push(`head: ${refText(state.head)}`);
  return `<sub>${parts.join(' · ')}</sub>`;
}

/** The report URL of each app that has one (by app key), and the line of links that opens the comment. */
function reportLinks(state: PrepareState, urls: ReportUrls): { byApp: Map<string, string>; line: string } {
  const byApp = new Map<string, string>();
  const named: string[] = [];
  let more = 0;
  for (const app of state.apps) {
    if (!app.report) continue;
    if (app.report.slot === 0) {
      more++;
      continue;
    }
    const url = safeLink(urls.slots.get(app.report.slot));
    if (url === undefined) continue;
    byApp.set(app.key, url);
    named.push(`[${escapeMarkdown(app.name)}](${url})`);
  }
  const moreUrl = safeLink(urls.more);
  if (more > 0 && moreUrl !== undefined) named.push(`[${more} more app${more === 1 ? '' : 's'} (zip)](${moreUrl})`);
  if (named.length === 0) return { byApp, line: '' };
  const hint = '<sub>Diagrams and code diffs; opening a workflow artifact needs a GitHub login. Tip: Cmd/Ctrl+click a link to open the report in a new tab.</sub>';
  if (byApp.size === 1 && more === 0) return { byApp, line: `**[Open the interactive report](${[...byApp.values()][0]})**\n${hint}` };
  return { byApp, line: `**Open the interactive report:** ${named.join(' · ')}\n${hint}` };
}

/** An http(s) URL with the characters that would end a markdown link encoded; undefined otherwise. */
function safeLink(url: string | undefined): string | undefined {
  if (url === undefined || !/^https?:\/\/\S+$/i.test(url.trim())) return undefined;
  return url.trim().replace(/[<>"'()\\`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

/** The comment's text for a state; `result` is twx-diff's result when the state has one. */
export function commentBody(state: PrepareState, result: TwxDiffResult | undefined, urls: ReportUrls): string {
  const end = footer(state);
  if (state.status === 'no-twx') return `${COMMENT_MARKER}\n${HEADING}\n\n${NO_TWX_ANYMORE}\n\n${end}\n`;
  if (state.status === 'error' || !result) {
    const message = escapeMarkdown(state.error ?? 'The comparison gave no result.');
    return `${COMMENT_MARKER}\n${HEADING}\n\n**The TWX comparison failed:** ${message}\n\n${end}\n`;
  }
  const links = reportLinks(state, urls);
  const head = links.line !== '' ? `${COMMENT_MARKER}\n${links.line}\n\n` : `${COMMENT_MARKER}\n`;
  const maxLength = MAX_COMMENT_LENGTH - MARGIN - head.length - end.length;
  const markdown = renderMarkdown(result, {
    includeCode: false,
    maxLength,
    linkFor: (objectId, nodeId, context) => {
      const url = links.byApp.get(context.app.key);
      if (url === undefined) return undefined;
      const object = context.toolkit !== undefined ? `${context.toolkit}/${objectId}` : objectId;
      return `${url}${formatDeepLink({ object, ...(nodeId !== undefined ? { node: nodeId } : {}) })}`;
    },
  });
  return `${head}${markdown}\n${end}\n`;
}

/** The job summary: the comment's text, or a line when the pull request changes no TWX. */
export function summaryBody(state: PrepareState, result: TwxDiffResult | undefined, urls: ReportUrls): string {
  if (state.status === 'no-twx') return `${HEADING}\n\n${NO_TWX}\n`;
  return commentBody(state, result, urls);
}
