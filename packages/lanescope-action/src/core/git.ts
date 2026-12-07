// Reading files of a remote repository with git, for every platform: a
// repository of the action's own in a work folder (never the job's checkout,
// whatever its depth), commits fetched one by one with `git fetch --depth=1`,
// trees listed with `git ls-tree` and files read as bytes with
// `git cat-file`. A Git LFS pointer is replaced by its object with
// `git lfs smudge` when git-lfs is installed, else it is a ComparisonError
// that says what to do.
//
// Authentication: an HTTP header given in the environment of each git
// process (GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n), so it
// is never on a command line, in a file or in a message.

import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { ActionError, ComparisonError, type ChangedFile, type TreeFile } from './types';

export interface GitOptions {
  /** The work folder (created; a repository is initialised in it). */
  dir: string;
  /** The remote's URL (https://github.com/owner/repo.git, or file:// in tests). */
  remote: string;
  /** "AUTHORIZATION: basic …" sent to the remote's host (git and git-lfs), or none. */
  authHeader?: string;
  /** Largest file read, in bytes (twx-kit's maxFileBytes). */
  maxFileBytes: number;
  /** The environment of git (default: this process's). */
  env?: NodeJS.ProcessEnv;
}

/** First line of a Git LFS pointer file. */
const LFS_POINTER = 'version https://git-lfs.github.com/spec/v1';
/** Pointer files are small (the spec keeps them under 1024 bytes). */
const MAX_POINTER_BYTES = 1024;

interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export class GitRepository {
  private lfs: Promise<boolean> | undefined;
  private readonly env: NodeJS.ProcessEnv;

  private constructor(private readonly options: GitOptions) {
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env), GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '0' };
    if (options.authHeader !== undefined) {
      const origin = /^(https?:\/\/[^/]+)\//i.exec(options.remote)?.[1];
      if (origin) {
        // Scoped to the remote's host, as actions/checkout does.
        const count = Number(env.GIT_CONFIG_COUNT ?? 0) || 0;
        env.GIT_CONFIG_COUNT = String(count + 1);
        env[`GIT_CONFIG_KEY_${count}`] = `http.${origin}/.extraheader`;
        env[`GIT_CONFIG_VALUE_${count}`] = options.authHeader;
      }
    }
    this.env = env;
  }

  /** A new repository in options.dir with the remote as "origin". */
  static async create(options: GitOptions): Promise<GitRepository> {
    await mkdir(options.dir, { recursive: true });
    const repo = new GitRepository(options);
    await repo.git(['init', '--quiet', '.']);
    await repo.git(['remote', 'add', 'origin', options.remote]);
    return repo;
  }

  /** Runs git in the work folder; throws ActionError with git's message on a non-zero exit. */
  private async git(args: string[], input?: Buffer): Promise<Buffer> {
    const r = await this.run('git', args, input);
    if (r.code !== 0) throw new ActionError(`git ${args[0]} failed: ${oneLine(r.stderr) || `exit code ${r.code}`}`);
    return r.stdout;
  }

  private run(command: string, args: string[], input?: Buffer, maxBytes = this.options.maxFileBytes + 1024 * 1024): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: this.options.dir, env: this.env, stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let size = 0;
      let err = '';
      child.stdout.on('data', (b: Buffer) => {
        size += b.length;
        if (size > maxBytes) {
          child.kill();
          reject(new ComparisonError(`git ${args[0]} gave more than ${maxBytes} bytes.`));
          return;
        }
        out.push(b);
      });
      child.stderr.on('data', (b: Buffer) => {
        if (err.length < 4000) err += b.toString('utf8');
      });
      child.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'ENOENT' ? new ActionError(`${command} is not installed or not on PATH.`) : e));
      child.on('close', (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: err }));
      child.stdin.on('error', () => undefined);
      child.stdin.end(input);
    });
  }

  /** Fetches one commit (by its id, or the tip of a ref such as refs/heads/main) without history; returns its id. */
  async fetch(ref: string): Promise<string> {
    await this.git(['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', ref]);
    return (await this.git(['rev-parse', 'FETCH_HEAD^{commit}'])).toString('utf8').trim();
  }

  /** Fetches the first of `refs` that the remote gives. */
  async fetchFirst(refs: readonly string[]): Promise<string> {
    let last: unknown;
    for (const ref of refs) {
      try {
        return await this.fetch(ref);
      } catch (err) {
        last = err;
      }
    }
    throw last instanceof Error ? last : new ActionError('git fetch failed.');
  }

  /** The remote's tags: name → commit id (annotated tags peeled). */
  async remoteTags(): Promise<Map<string, string>> {
    const text = (await this.git(['ls-remote', '--tags', 'origin'])).toString('utf8');
    const tags = new Map<string, string>();
    const peeled = new Map<string, string>();
    for (const line of text.split('\n')) {
      const m = /^([0-9a-f]{40,64})\trefs\/tags\/(.+)$/.exec(line.trim());
      if (!m) continue;
      if (m[2].endsWith('^{}')) peeled.set(m[2].slice(0, -3), m[1]);
      else tags.set(m[2], m[1]);
    }
    for (const [name, sha] of peeled) tags.set(name, sha);
    return tags;
  }

  /** Files of a commit's tree (blobs only, no submodules), with their blob ids. */
  async listFiles(commit: string): Promise<TreeFile[]> {
    const out = (await this.git(['ls-tree', '-r', '-z', '--full-tree', commit])).toString('utf8');
    const files: TreeFile[] = [];
    for (const entry of out.split('\0')) {
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
      if (m && m[2] === 'blob') files.push({ path: m[4], blob: m[3] });
    }
    return files;
  }

  /** Files that differ between two fetched commits' trees (a rename as a removal and an addition), for a run without a platform API. */
  async diffFiles(from: string, to: string): Promise<ChangedFile[]> {
    const out = (await this.git(['diff', '--name-status', '-z', '--no-renames', from, to])).toString('utf8');
    const parts = out.split('\0').filter((p) => p !== '');
    const files: ChangedFile[] = [];
    for (let i = 0; i < parts.length; ) {
      const code = parts[i++];
      const path = parts[i++];
      files.push({ path, status: code === 'A' ? 'added' : code === 'D' ? 'removed' : 'modified' });
    }
    return files;
  }

  /** The bytes of `path` at a commit; a Git LFS pointer is replaced by its object. */
  async readFile(commit: string, path: string): Promise<Uint8Array> {
    const spec = `${commit}:${path}`;
    const sizeResult = await this.run('git', ['cat-file', '-s', spec]);
    if (sizeResult.code !== 0) throw new ComparisonError(`${path} is not in commit ${commit.slice(0, 7)}.`);
    const size = Number(sizeResult.stdout.toString('utf8').trim());
    if (size > this.options.maxFileBytes) throw new ComparisonError(`${path}: the file is larger than ${this.options.maxFileBytes} bytes.`);
    const bytes = await this.git(['cat-file', 'blob', spec]);
    if (size < MAX_POINTER_BYTES && bytes.subarray(0, LFS_POINTER.length).toString('utf8') === LFS_POINTER) return this.smudge(path, bytes);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** True when `git lfs` runs. */
  hasLfs(): Promise<boolean> {
    this.lfs ??= this.run('git', ['lfs', 'version'], undefined, 64 * 1024).then(
      (r) => r.code === 0,
      () => false,
    );
    return this.lfs;
  }

  private async smudge(path: string, pointer: Buffer): Promise<Uint8Array> {
    const size = Number(/^size (\d+)$/m.exec(pointer.toString('utf8'))?.[1] ?? NaN);
    if (!(await this.hasLfs())) {
      throw new ComparisonError(
        `${path} is a Git LFS pointer and git-lfs is not installed on the runner. Install Git LFS on the runner (GitHub-hosted runners have it), or keep .twx files out of LFS.`,
      );
    }
    if (size > this.options.maxFileBytes) throw new ComparisonError(`${path}: the Git LFS object is larger than ${this.options.maxFileBytes} bytes.`);
    const r = await this.run('git', ['lfs', 'smudge', '--', path], pointer);
    if (r.code !== 0) throw new ComparisonError(`${path}: git lfs could not download the LFS object: ${oneLine(r.stderr) || `exit code ${r.code}`}`);
    return new Uint8Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength);
  }
}

/** A message on one line, at most 300 characters. */
export function oneLine(text: string): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > 300 ? `${s.slice(0, 299)}…` : s;
}
