// What the platform-independent core asks of a code hosting platform (GitHub
// now, Bitbucket Data Center next): the pull request's changed files, files
// at a commit, the baseline commit, one comment kept up to date, a job
// summary, outputs and log lines. The core compares, writes the report and
// the comment text; an adapter only moves data in and out.

/** A commit the core reads files from, with how it was chosen (shown in the comment). */
export interface ResolvedRef {
  /** The full commit id. */
  sha: string;
  /** branch: the tip of a branch; tag: a tag (newest match of a pattern); commit: a commit named by its id (the pull request's head). */
  kind: 'branch' | 'tag' | 'commit';
  /** Branch or tag name; the commit id for kind "commit". */
  name: string;
}

/** Which commit the head is compared with. */
export type BaselineSpec =
  /** The pull request's target branch (the default). */
  | { kind: 'target' }
  | { kind: 'branch'; branch: string }
  /** The newest tag matching a glob pattern ("prod-*"), in version order of the names. */
  | { kind: 'tag'; pattern: string };

/** A file the pull request changes. */
export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  /** The path before a rename. */
  previousPath?: string;
}

/** A file of a commit's tree. */
export interface TreeFile {
  path: string;
  /** The blob id: equal ids are equal contents (read once). */
  blob: string;
}

export interface CommentResult {
  /** created / updated: written; skipped: no comment to update and none created; forbidden: the token may not write (a fork's pull request). */
  status: 'created' | 'updated' | 'skipped' | 'forbidden';
  url?: string;
  /** Why it could not be written (forbidden). */
  message?: string;
}

export interface Log {
  info(message: string): void;
  warning(message: string): void;
  error(message: string): void;
}

/**
 * A code hosting platform, for one pull request. Every method may throw
 * ActionError (configuration, platform) or a reading error; the core turns
 * them into the job's result.
 */
export interface PlatformAdapter {
  /** "github", "bitbucket-dc": shown in messages. */
  readonly name: string;
  readonly log: Log;
  /** The pull request's head commit. */
  head(): Promise<ResolvedRef>;
  /** The baseline commit for a spec (fetched so readFile can read it). */
  resolveBaseline(spec: BaselineSpec): Promise<ResolvedRef>;
  /** Files the pull request changes (against its merge base), with renames. */
  changedFiles(): Promise<ChangedFile[]>;
  /** Files of a commit whose path matches one of the glob patterns (matchesAny). */
  listFiles(ref: ResolvedRef, patterns: readonly string[]): Promise<TreeFile[]>;
  /** A file's bytes at a commit (a Git LFS pointer replaced by the object, or an ActionError). */
  readFile(ref: ResolvedRef, path: string): Promise<Uint8Array>;
  /**
   * Writes the comment that starts with `marker`, or updates it. With
   * createIfMissing false an absent comment stays absent ("skipped").
   * A token without write access gives "forbidden", never an exception.
   */
  upsertComment(body: string, marker: string, options: { createIfMissing: boolean }): Promise<CommentResult>;
  /** Appends markdown to the job's summary (a no-op where there is none). */
  writeSummary(markdown: string): Promise<void>;
  /** Sets an output of the step. */
  setOutput(name: string, value: string): Promise<void>;
}

/** A problem with the configuration or the platform (not with a TWX): always fails the job. */
export class ActionError extends Error {
  override name = 'ActionError';
}

/** A TWX that cannot be read or compared (unreadable, a Git LFS pointer, two exports of one app): fails the job when fail-on-error is true. */
export class ComparisonError extends Error {
  override name = 'ComparisonError';
}

/** The settings of a run, from the action's inputs. */
export interface ActionSettings {
  /** Glob patterns of the TWX files (default ["**\/*.twx"]). */
  paths: string[];
  baseline: BaselineSpec;
  includeToolkits: boolean;
  report: boolean;
  comment: boolean;
  failOnError: boolean;
}

export const COMMENT_MARKER = '<!-- lanescope-action -->';
/** GitHub's longest comment, in characters. */
export const MAX_COMMENT_LENGTH = 65536;
/** Reports uploaded one artifact each (archive: false); the rest go into one zipped artifact (action.yml has one upload step per slot). */
export const REPORT_SLOTS = 5;

/** What prepare leaves for finish (state.json in the work folder). */
export interface PrepareState {
  version: 1;
  /** changes: compared (even when nothing differs); no-twx: the pull request changes no TWX; error: a comparison error. */
  status: 'changes' | 'no-twx' | 'error';
  error?: string;
  settings: ActionSettings;
  head?: ResolvedRef;
  baseline?: ResolvedRef;
  hasChanges: boolean;
  /** twx-diff's JSON result (result.json). */
  resultFile?: string;
  /** One per app, in the result's order. */
  apps: Array<{ key: string; name: string; report?: { file: string; slot: number } }>;
  /** The report file (one app) or the folder of the reports (several). */
  reportPath?: string;
  /** The folder of the reports past REPORT_SLOTS (one zipped artifact). */
  moreReports?: string;
}
