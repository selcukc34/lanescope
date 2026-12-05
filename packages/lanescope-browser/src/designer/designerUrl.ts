// Reads the tab's URL: is it Process Designer, and which branch is open?
//
//   https://<host>[/<context root>]/WebPD/jsp/bootstrap.jsp?containerRef=2063.<id>&...
//
// Only the end of the path and the containerRef parameter count; a context
// root may come before /WebPD (the REST calls then go below it too). The
// URL does not change while the user opens processes or services inside
// Designer, so only the process app and branch are known, not what is open.

/** The branch open in Process Designer, and where its BAW is. */
export interface DesignerTarget {
  /** "https://baw.example.com" (no path). */
  origin: string;
  /** origin and context root, no trailing "/": the base of the REST calls. */
  base: string;
  /** The branch (track) id, "2063.…". */
  containerRef: string;
}

export type DesignerUrl =
  | { kind: 'designer'; target: DesignerTarget }
  /**
   * Not a web page (chrome://, a file, no tab), not Process Designer,
   * Designer without a branch, or a tab whose URL the browser does not show
   * Lanescope (a site not allowed yet, before the toolbar button is clicked there).
   */
  | { kind: 'other'; reason: 'no-tab' | 'not-web' | 'not-designer' | 'no-branch' | 'hidden' };

/** What the platform gives of the tab the panel works with: its URL, or that the browser hides it. */
export type TabUrl = string | { hidden: true } | undefined;

const DESIGNER_PATH = '/WebPD/jsp/bootstrap.jsp';
/** A branch id as Process Designer writes it: "2063." and an id (a UUID on a server). */
const BRANCH_ID = /^2063\.[0-9A-Za-z-]{1,64}$/;
/** Segments a context root may have. */
const CONTEXT_ROOT = /^(\/[0-9A-Za-z._~-]+)*$/;

export function parseDesignerUrl(url: TabUrl): DesignerUrl {
  if (typeof url === 'object') return { kind: 'other', reason: 'hidden' };
  if (url === undefined || url === '') return { kind: 'other', reason: 'no-tab' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: 'other', reason: 'not-web' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { kind: 'other', reason: 'not-web' };
  if (!parsed.pathname.endsWith(DESIGNER_PATH)) return { kind: 'other', reason: 'not-designer' };
  const contextRoot = parsed.pathname.slice(0, -DESIGNER_PATH.length);
  if (!CONTEXT_ROOT.test(contextRoot)) return { kind: 'other', reason: 'not-designer' };
  const containerRef = parsed.searchParams.get('containerRef') ?? '';
  if (!BRANCH_ID.test(containerRef)) return { kind: 'other', reason: 'no-branch' };
  return { kind: 'designer', target: { origin: parsed.origin, base: parsed.origin + contextRoot, containerRef } };
}

/** The same BAW and branch: nothing to download again. */
export function sameTarget(a: DesignerTarget | undefined, b: DesignerTarget | undefined): boolean {
  return a !== undefined && b !== undefined && a.base === b.base && a.containerRef === b.containerRef;
}

/** What the panel says when the tab is not a branch in Process Designer. */
export function otherTabMessage(reason: Extract<DesignerUrl, { kind: 'other' }>['reason']): string {
  if (reason === 'no-branch') return 'This Process Designer page names no branch. Open a process app in Process Designer to use Lanescope.';
  if (reason === 'hidden') return HIDDEN_TAB_MESSAGE;
  return 'Open a process app in Process Designer to use Lanescope.';
}

/** A tab Lanescope may not see yet: the toolbar button shows it the tab (activeTab), without the "tabs" permission. */
export const HIDDEN_TAB_MESSAGE = 'Lanescope cannot see this tab yet. If it is Process Designer, click the Lanescope button in the toolbar: Lanescope then reads which branch is open there.';
