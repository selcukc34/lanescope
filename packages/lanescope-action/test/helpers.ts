// What the tests build: synthetic exports (twx-diff's synthetic pair, and a
// copy of it as another app), a "remote" git repository in a temp folder
// (file://…/srv/<owner>/<repo>.git, fetchable by commit id), a fake GitHub
// REST API on a local HTTP server, and a run of both halves of the action
// with the uploads between them faked. Hand-written synthetic data only.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import JSZip from 'jszip';
import { syntheticPair } from 'twx-diff/testing';
import type { ReportAssets } from 'twx-diff-report';
import { run, type RunDeps } from '../src/main';

export const OWNER = 'octo';
export const REPO = 'bpm-apps';
export const TOKEN = 'test-token-0123456789';

// --- Exports -----------------------------------------------------------------

export interface Exports {
  /** The synthetic app (SYN) at two snapshots. */
  base: Uint8Array;
  head: Uint8Array;
  /** The same exports as another app (OTH). */
  otherBase: Uint8Array;
  otherHead: Uint8Array;
}

let exportsOnce: Promise<Exports> | undefined;

/** The synthetic exports, built once per test file. */
export function syntheticExports(): Promise<Exports> {
  exportsOnce ??= (async () => {
    const pair = await syntheticPair();
    return { base: pair.base, head: pair.head, otherBase: await asOtherApp(pair.base), otherHead: await asOtherApp(pair.head) };
  })();
  return exportsOnce;
}

/** An export with another project in package.xml (another app). */
async function asOtherApp(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file('META-INF/package.xml')!.async('string');
  const other = xml.replace('<project id="2066.syn" name="Synthetic App" shortName="SYN"', '<project id="2066.oth" name="Other App" shortName="OTH"');
  if (other === xml) throw new Error('asOtherApp: project not found');
  zip.file('META-INF/package.xml', other);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** A zip whose one entry inflates past a small limit (run with limits: { maxEntryBytes: 100_000 }). */
export async function zipBomb(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('META-INF/package.xml', '<p>' + ' '.repeat(400_000) + '</p>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// --- Git -----------------------------------------------------------------------

/** git's environment in the tests: no global or system configuration, a fixed identity. */
export function gitEnv(home: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const empty = path.join(home, 'gitconfig');
  if (!existsSync(empty)) writeFileSync(empty, '');
  return {
    PATH: process.env.PATH,
    HOME: home,
    GIT_CONFIG_GLOBAL: empty,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    ...extra,
  };
}

export type FileContent = string | Uint8Array;

/** A remote repository and a working copy that commits and pushes to it. */
export class TestRepo {
  readonly root: string;
  readonly serverUrl: string;
  readonly remote: string;
  readonly work: string;
  readonly env: NodeJS.ProcessEnv;

  constructor() {
    this.root = mkdtempSync(path.join(os.tmpdir(), 'lanescope-action-test-'));
    this.env = gitEnv(this.root);
    this.serverUrl = `file://${path.join(this.root, 'srv')}`;
    this.remote = path.join(this.root, 'srv', OWNER, `${REPO}.git`);
    this.work = path.join(this.root, 'work');
    mkdirSync(this.remote, { recursive: true });
    this.git(this.remote, 'init', '--quiet', '--bare', '--initial-branch=main');
    this.git(this.remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    mkdirSync(this.work);
    this.git(this.work, 'init', '--quiet', '--initial-branch=main');
    this.git(this.work, 'remote', 'add', 'origin', this.remote);
  }

  git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, env: this.env, encoding: 'utf8' }).trim();
  }

  /** Switches the working copy to a branch (created from the current commit when new). */
  checkout(branch: string, create = false): void {
    this.git(this.work, 'checkout', '--quiet', ...(create ? ['-b'] : []), branch);
  }

  /** Writes and removes files, commits and pushes the branch; returns the commit id. */
  commit(message: string, files: Record<string, FileContent | null>): string {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(this.work, name);
      if (content === null) {
        this.git(this.work, 'rm', '--quiet', name);
        continue;
      }
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
      this.git(this.work, 'add', name);
    }
    this.git(this.work, 'commit', '--quiet', '--allow-empty', '-m', message);
    const branch = this.git(this.work, 'rev-parse', '--abbrev-ref', 'HEAD');
    this.git(this.work, 'push', '--quiet', 'origin', branch);
    return this.git(this.work, 'rev-parse', 'HEAD');
  }

  tag(name: string, annotated = false): void {
    this.git(this.work, 'tag', ...(annotated ? ['-a', '-m', name] : []), name);
    this.git(this.work, 'push', '--quiet', 'origin', `refs/tags/${name}`);
  }

  /** The files that differ between two commits, as GitHub's pull request files list gives them. */
  changedFiles(base: string, head: string): Array<{ filename: string; status: string }> {
    const out = this.git(this.work, 'diff', '--name-status', '--no-renames', base, head);
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [code, filename] = l.split('\t');
        return { filename, status: code === 'A' ? 'added' : code === 'D' ? 'removed' : 'modified' };
      });
  }

  /** A folder for one run's files (event, outputs, summary, work folder). */
  runDir(): string {
    return mkdtempSync(path.join(this.root, 'run-'));
  }

  dispose(): void {
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** A Git LFS pointer to `bytes`, and its oid. */
export function lfsPointer(bytes: Uint8Array): { pointer: string; oid: string } {
  const oid = createHash('sha256').update(bytes).digest('hex');
  return { pointer: `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${bytes.length}\n`, oid };
}

/**
 * A folder with a fake `git-lfs` for PATH: with a store, `git lfs smudge`
 * prints the stored object of the pointer on stdin; without, every command
 * fails as if git-lfs were missing.
 */
export function fakeGitLfs(dir: string, store?: string): string {
  const bin = path.join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const script = store
    ? `#!/bin/sh\ncase "$1" in\n  version) echo "git-lfs/3.6.0 (fake)"; exit 0;;\n  smudge) oid=$(sed -n 's/^oid sha256:\\(.*\\)$/\\1/p'); cat "${store}/$oid"; exit $?;;\nesac\nexit 1\n`
    : `#!/bin/sh\necho "git: 'lfs' is not a git command." >&2\nexit 1\n`;
  writeFileSync(path.join(bin, 'git-lfs'), script);
  chmodSync(path.join(bin, 'git-lfs'), 0o755);
  return bin;
}

// --- Fake GitHub API ----------------------------------------------------------------

export interface FakeComment {
  id: number;
  body: string;
  user: { login: string; type: string };
}

export interface FakeRequest {
  method: string;
  url: string;
  authorization?: string;
  body?: unknown;
}

/** GitHub's REST API for one pull request: its files and its comments. */
export class FakeGitHub {
  files: Array<{ filename: string; status: string; previous_filename?: string }> = [];
  comments: FakeComment[] = [];
  /** 403 on writing a comment (a fork's read-only token). */
  readOnly = false;
  readonly requests: FakeRequest[] = [];
  private server: Server | undefined;
  private nextId = 100;
  url = '';

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      void this.handle(req).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private async handle(req: IncomingMessage): Promise<{ status: number; body?: unknown }> {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const body = text ? JSON.parse(text) : undefined;
    this.requests.push({ method: req.method ?? '', url: req.url ?? '', ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}), ...(body !== undefined ? { body } : {}) });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, body: { message: 'Bad credentials' } };
    const url = new URL(req.url ?? '/', 'http://x');
    const page = Number(url.searchParams.get('page') ?? 1);
    const perPage = Number(url.searchParams.get('per_page') ?? 30);
    const slice = <T>(list: T[]) => list.slice((page - 1) * perPage, page * perPage);
    const repo = `/repos/${OWNER}/${REPO}`;
    if (req.method === 'GET' && url.pathname === `${repo}/pulls/1/files`) return { status: 200, body: slice(this.files) };
    if (req.method === 'GET' && url.pathname === `${repo}/issues/1/comments`) return { status: 200, body: slice(this.comments) };
    if (req.method === 'POST' && url.pathname === `${repo}/issues/1/comments`) {
      if (this.readOnly) return { status: 403, body: { message: 'Resource not accessible by integration' } };
      const c = { id: this.nextId++, body: (body as { body: string }).body, user: { login: 'github-actions[bot]', type: 'Bot' } };
      this.comments.push(c);
      return { status: 201, body: { ...c, html_url: `https://github.com/${OWNER}/${REPO}/pull/1#issuecomment-${c.id}` } };
    }
    const patch = new RegExp(`^${repo}/issues/comments/(\\d+)$`).exec(url.pathname);
    if (req.method === 'PATCH' && patch) {
      if (this.readOnly) return { status: 403, body: { message: 'Resource not accessible by integration' } };
      const c = this.comments.find((x) => x.id === Number(patch[1]));
      if (!c) return { status: 404, body: { message: 'Not Found' } };
      c.body = (body as { body: string }).body;
      return { status: 200, body: { ...c, html_url: `https://github.com/${OWNER}/${REPO}/pull/1#issuecomment-${c.id}` } };
    }
    return { status: 404, body: { message: 'Not Found' } };
  }
}

// --- A run of the action -----------------------------------------------------

/** Tiny stand-ins for the report page's script and styles (the reports' content is twx-diff-report's to test). */
export const FAKE_ASSETS: ReportAssets = { script: 'window.__report = 1;', style: 'body{}' };

export interface RunInput {
  repo: TestRepo;
  api: FakeGitHub;
  baseRef?: string;
  baseSha: string;
  headSha: string;
  inputs?: Record<string, string>;
  /** Extra environment of git (PATH with a fake git-lfs). */
  env?: NodeJS.ProcessEnv;
  deps?: RunDeps;
  event?: string;
}

export interface RunOutput {
  prepare: number;
  finish?: number;
  /** Outputs of prepare and finish. */
  outputs: Record<string, string>;
  summary: string;
  log: string[];
  workDir?: string;
}

/** Parses a $GITHUB_OUTPUT file (name<<delimiter … delimiter). */
export function parseOutputs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^([^<]+)<<(.+)$/.exec(lines[i]);
    if (!m) continue;
    const value: string[] = [];
    for (i++; i < lines.length && lines[i] !== m[2]; i++) value.push(lines[i]);
    out[m[1]] = value.join('\n');
  }
  return out;
}

/** The URL the fake upload gives report slot n. */
export const artifactUrl = (slot: number | 'more') => `https://github.com/${OWNER}/${REPO}/actions/runs/7/artifacts/${slot === 'more' ? 900 : 100 + slot}`;

/** Runs prepare, the uploads (faked: each report gets artifactUrl(slot)) and finish, as action.yml does. */
export async function runAction(input: RunInput): Promise<RunOutput> {
  const dir = input.repo.runDir();
  const eventFile = path.join(dir, 'event.json');
  writeFileSync(
    eventFile,
    JSON.stringify({ pull_request: { number: 1, head: { sha: input.headSha }, base: { ref: input.baseRef ?? 'main', sha: input.baseSha } } }),
  );
  const outputFile = path.join(dir, 'output-prepare.txt');
  const summaryFile = path.join(dir, 'summary.md');
  writeFileSync(summaryFile, '');
  const inputs = Object.fromEntries(Object.entries(input.inputs ?? {}).map(([k, v]) => [`INPUT_${k.replace(/-/g, '_').toUpperCase()}`, v]));
  const base: NodeJS.ProcessEnv = {
    ...input.repo.env,
    ...input.env,
    GITHUB_EVENT_NAME: input.event ?? 'pull_request',
    GITHUB_EVENT_PATH: eventFile,
    GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
    GITHUB_SERVER_URL: input.repo.serverUrl,
    GITHUB_API_URL: input.api.url,
    GITHUB_STEP_SUMMARY: summaryFile,
    RUNNER_TEMP: dir,
    INPUT_GITHUB_TOKEN: TOKEN,
    ...inputs,
  };
  const log: string[] = [];
  const deps: RunDeps = { log: { info: (m) => log.push(m), warning: (m) => log.push(`warning: ${m}`), error: (m) => log.push(`error: ${m}`) }, assets: async () => FAKE_ASSETS, ...input.deps };
  writeFileSync(outputFile, '');
  const prepare = await run(['prepare'], { ...base, GITHUB_OUTPUT: outputFile }, deps);
  const outputs = parseOutputs(readFileSync(outputFile, 'utf8'));
  if (prepare !== 0) return { prepare, outputs, summary: readFileSync(summaryFile, 'utf8'), log };
  const urls: NodeJS.ProcessEnv = {};
  for (let slot = 1; slot <= 5; slot++) if (outputs[`report-${slot}`]) urls[`LANESCOPE_REPORT_URL_${slot}`] = artifactUrl(slot);
  if (outputs['report-more']) urls.LANESCOPE_REPORT_URL_MORE = artifactUrl('more');
  const finishOutput = path.join(dir, 'output-finish.txt');
  writeFileSync(finishOutput, '');
  const finish = await run(['finish'], { ...base, GITHUB_OUTPUT: finishOutput, LANESCOPE_WORK_DIR: outputs['work-dir'], ...urls }, deps);
  return {
    prepare,
    finish,
    outputs: { ...outputs, ...parseOutputs(readFileSync(finishOutput, 'utf8')) },
    summary: readFileSync(summaryFile, 'utf8'),
    log,
    workDir: outputs['work-dir'],
  };
}
