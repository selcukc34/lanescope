// The GitHub adapter: one pull request of a `pull_request` event. The
// event file gives the pull request; files come from the repository with
// git (core/git.ts, the token as an HTTP header); the changed files and the
// comment from the REST API (GITHUB_API_URL); outputs and the summary go to
// the runner's files. Nothing else is contacted.

import { readFile } from 'node:fs/promises';
import { GitRepository } from '../core/git';
import { newestMatch, matchesAny } from '../core/glob';
import {
  ActionError,
  type BaselineSpec,
  type ChangedFile,
  type CommentResult,
  type Log,
  type PlatformAdapter,
  type ResolvedRef,
  type TreeFile,
} from '../core/types';
import { GitHubApi, GitHubApiError } from './api';
import { appendOutput, appendSummary } from './runner';

/** What the adapter takes from the environment of a GitHub Actions step. */
export interface GitHubContext {
  owner: string;
  repo: string;
  pullNumber: number;
  headSha: string;
  /** The pull request's target branch. */
  baseRef: string;
  /** The target branch's commit when the event was sent (the dry run compares with it). */
  baseSha: string;
  token: string;
  serverUrl: string;
  apiUrl: string;
  outputFile?: string;
  summaryFile?: string;
}

interface PullRequestEvent {
  pull_request?: {
    number?: number;
    head?: { sha?: string };
    base?: { ref?: string; sha?: string };
  };
}

/** Reads the context of a `pull_request` event; throws ActionError for any other event. */
export async function contextFromEnv(env: NodeJS.ProcessEnv, token: string): Promise<GitHubContext> {
  const event = env.GITHUB_EVENT_NAME;
  if (event === 'pull_request_target') {
    throw new ActionError(
      'lanescope-action does not run on pull_request_target: that event runs with a write token while the action reads files of the pull request, which a fork controls. Use the pull_request event.',
    );
  }
  if (event !== 'pull_request') throw new ActionError(`lanescope-action runs on pull_request events (opened, synchronize, reopened), not on ${event ?? 'an unknown event'}.`);
  const repository = env.GITHUB_REPOSITORY ?? '';
  const [owner, repo] = repository.split('/');
  if (!owner || !repo) throw new ActionError('GITHUB_REPOSITORY is not set.');
  if (!env.GITHUB_EVENT_PATH) throw new ActionError('GITHUB_EVENT_PATH is not set.');
  const payload = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8')) as PullRequestEvent;
  const pr = payload.pull_request;
  if (!pr?.number || !pr.head?.sha || !pr.base?.ref || !pr.base.sha) throw new ActionError('The event has no pull request (number, head and base).');
  return {
    owner,
    repo,
    pullNumber: pr.number,
    headSha: pr.head.sha,
    baseRef: pr.base.ref,
    baseSha: pr.base.sha,
    token,
    serverUrl: env.GITHUB_SERVER_URL || 'https://github.com',
    apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    ...(env.GITHUB_OUTPUT ? { outputFile: env.GITHUB_OUTPUT } : {}),
    ...(env.GITHUB_STEP_SUMMARY ? { summaryFile: env.GITHUB_STEP_SUMMARY } : {}),
  };
}

interface PullFile {
  filename: string;
  status: string;
  previous_filename?: string;
}

interface IssueComment {
  id: number;
  body?: string;
  html_url?: string;
  user?: { type?: string } | null;
}

/** git's HTTP header for a token, as actions/checkout sets it. */
export function authHeader(token: string): string | undefined {
  return token === '' ? undefined : `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
}

/** How a GitHubAdapter reads git. */
export interface GitHubAdapterOptions {
  /** The work folder of git; the repository is created on first use. */
  gitDir: string;
  /** Largest file read, in bytes (twx-kit's maxFileBytes). */
  maxFileBytes: number;
  fetcher?: typeof fetch;
  /** The environment of git (default: this process's). */
  env?: NodeJS.ProcessEnv;
}

export class GitHubAdapter implements PlatformAdapter {
  readonly name: string = 'github';
  protected readonly api: GitHubApi;
  private gitRepo: Promise<GitRepository> | undefined;

  constructor(
    protected readonly context: GitHubContext,
    readonly log: Log,
    private readonly options: GitHubAdapterOptions,
  ) {
    this.api = new GitHubApi(context.apiUrl, context.token, options.fetcher);
  }

  protected git(): Promise<GitRepository> {
    const { serverUrl, owner, repo, token } = this.context;
    const header = authHeader(token);
    this.gitRepo ??= GitRepository.create({
      dir: this.options.gitDir,
      remote: `${serverUrl.replace(/\/+$/, '')}/${owner}/${repo}.git`,
      ...(header !== undefined ? { authHeader: header } : {}),
      maxFileBytes: this.options.maxFileBytes,
      ...(this.options.env ? { env: this.options.env } : {}),
    });
    return this.gitRepo;
  }

  private get repoPath(): string {
    return `/repos/${encodeURIComponent(this.context.owner)}/${encodeURIComponent(this.context.repo)}`;
  }

  async head(): Promise<ResolvedRef> {
    const git = await this.git();
    const { headSha, pullNumber } = this.context;
    let sha: string;
    try {
      sha = await git.fetchFirst([headSha, `refs/pull/${pullNumber}/head`]);
    } catch (err) {
      throw new ActionError(`Could not fetch the pull request's head ${headSha.slice(0, 7)}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (sha !== headSha) throw new ActionError(`The pull request's head moved on (${headSha.slice(0, 7)} → ${sha.slice(0, 7)}); a newer run compares it.`);
    return { kind: 'commit', name: headSha, sha };
  }

  async resolveBaseline(spec: BaselineSpec): Promise<ResolvedRef> {
    const git = await this.git();
    if (spec.kind === 'tag') {
      const tags = await git.remoteTags();
      const name = newestMatch(tags.keys(), spec.pattern);
      if (name === undefined) throw new ActionError(`No tag matches baseline-tag "${spec.pattern}".`);
      const sha = await git.fetch(`refs/tags/${name}`);
      return { kind: 'tag', name, sha };
    }
    const branch = spec.kind === 'branch' ? spec.branch : this.context.baseRef;
    let sha: string;
    try {
      sha = await git.fetch(`refs/heads/${branch}`);
    } catch (err) {
      throw new ActionError(`Could not fetch the baseline branch "${branch}": ${err instanceof Error ? err.message : String(err)}`);
    }
    return { kind: 'branch', name: branch, sha };
  }

  async changedFiles(): Promise<ChangedFile[]> {
    const files = await this.api.paginate<PullFile>(`${this.repoPath}/pulls/${this.context.pullNumber}/files`);
    return files.map((f) => {
      const status: ChangedFile['status'] = f.status === 'added' ? 'added' : f.status === 'removed' ? 'removed' : f.status === 'renamed' ? 'renamed' : 'modified';
      return { path: f.filename, status, ...(f.previous_filename ? { previousPath: f.previous_filename } : {}) };
    });
  }

  async listFiles(ref: ResolvedRef, patterns: readonly string[]): Promise<TreeFile[]> {
    return (await (await this.git()).listFiles(ref.sha)).filter((f) => matchesAny(f.path, patterns));
  }

  async readFile(ref: ResolvedRef, path: string): Promise<Uint8Array> {
    return (await this.git()).readFile(ref.sha, path);
  }

  async upsertComment(body: string, marker: string, options: { createIfMissing: boolean }): Promise<CommentResult> {
    const issue = `${this.repoPath}/issues/${this.context.pullNumber}/comments`;
    try {
      const comments = (await this.api.paginate<IssueComment>(issue)).filter((c) => (c.body ?? '').startsWith(marker));
      // The action's own comment: a bot's first (GITHUB_TOKEN writes as github-actions[bot]), else the first.
      const existing = comments.find((c) => c.user?.type === 'Bot') ?? comments[0];
      if (existing) {
        const { data } = await this.api.request<IssueComment>('PATCH', `${this.repoPath}/issues/comments/${existing.id}`, { body });
        return { status: 'updated', ...(data?.html_url ? { url: data.html_url } : {}) };
      }
      if (!options.createIfMissing) return { status: 'skipped' };
      const { data } = await this.api.request<IssueComment>('POST', issue, { body });
      return { status: 'created', ...(data?.html_url ? { url: data.html_url } : {}) };
    } catch (err) {
      if (err instanceof GitHubApiError && (err.status === 403 || err.status === 404)) return { status: 'forbidden', message: err.message };
      throw new ActionError(`Could not write the pull request comment: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async writeSummary(markdown: string): Promise<void> {
    if (this.context.summaryFile) await appendSummary(this.context.summaryFile, markdown);
  }

  async setOutput(name: string, value: string): Promise<void> {
    if (this.context.outputFile) await appendOutput(this.context.outputFile, name, value);
    else this.log.info(`output ${name}: ${value}`);
  }
}
