// A dry run of the GitHub adapter, for trying the action on a machine: the
// event file and git are used as in a workflow, but nothing is sent to the
// REST API. The changed files come from git (the event's base commit against
// its head), and the comment, the summary and the outputs are written to
// files in a folder: comment.md (read back, so a second run updates it),
// summary.md, outputs.txt.

import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { ChangedFile, CommentResult } from '../core/types';
import { GitHubAdapter } from './adapter';

export class DryRunGitHubAdapter extends GitHubAdapter {
  override readonly name = 'github (dry run)';
  private folder = '';

  /** Sets the folder the comment, the summary and the outputs are written to. */
  writeTo(folder: string): this {
    this.folder = folder;
    return this;
  }

  private async file(name: string): Promise<string> {
    await mkdir(this.folder, { recursive: true });
    return path.join(this.folder, name);
  }

  override async changedFiles(): Promise<ChangedFile[]> {
    const git = await this.git();
    const base = await git.fetch(this.context.baseSha);
    const head = await git.fetch(this.context.headSha);
    return git.diffFiles(base, head);
  }

  override async upsertComment(body: string, marker: string, options: { createIfMissing: boolean }): Promise<CommentResult> {
    const file = await this.file('comment.md');
    let existing = '';
    try {
      existing = await readFile(file, 'utf8');
    } catch {
      // No comment yet.
    }
    const url = `file://${file}`;
    if (existing.startsWith(marker)) {
      await writeFile(file, body);
      return { status: 'updated', url };
    }
    if (!options.createIfMissing) return { status: 'skipped' };
    await writeFile(file, body);
    return { status: 'created', url };
  }

  override async writeSummary(markdown: string): Promise<void> {
    await appendFile(await this.file('summary.md'), markdown);
  }

  override async setOutput(name: string, value: string): Promise<void> {
    await appendFile(await this.file('outputs.txt'), `${name}=${value.replace(/\n/g, '\\n')}\n`);
  }
}
