// Read-only documents of the files inside an opened file (Raw XML search):
// lanescope-xml:/<path inside the file>?<path of the opened file>, e.g.
// lanescope-xml:/toolkits/a.zip!/objects/25.x.xml?/work/app.twx. The text
// comes from the viewer of that file (its ViewerSession keeps it); nothing
// is written to disk, and a document of a content provider cannot be saved.

import * as path from 'node:path';
import * as vscode from 'vscode';
import { rawEntryLanguage } from 'lanescope-core/raw-text';
import type { OpenRawEntryMessage } from './protocol';

export const RAW_SCHEME = 'lanescope-xml';

/** Where the text of a document comes from: the open viewers' sessions of a file. */
export type RawTextSource = (filePath: string, entryPath: string) => Promise<string | undefined>;

/** The URI of one file inside the opened file at `filePath`. */
export function rawEntryUri(filePath: string, entryPath: string): vscode.Uri {
  return vscode.Uri.from({ scheme: RAW_SCHEME, path: `/${entryPath}`, query: filePath });
}

export class RawDocumentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changes.event;

  constructor(private readonly source: RawTextSource) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const entryPath = uri.path.replace(/^\//, '');
    const text = await this.source(uri.query, entryPath);
    if (text === undefined) {
      throw new Error(`${entryPath} is not available: open ${path.basename(uri.query)} in Lanescope to read the files inside it.`);
    }
    return text;
  }

  /** The texts of the file at `filePath` changed: its open documents read them again. */
  changed(filePath: string): void {
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.uri.scheme === RAW_SCHEME && doc.uri.query === filePath) this.changes.fire(doc.uri);
    }
  }

  dispose(): void {
    this.changes.dispose();
  }
}

/** Opens one file inside the opened file beside the viewer, read-only, at the line with the match selected. */
export async function openRawEntry(filePath: string, target: Omit<OpenRawEntryMessage, 'type'>): Promise<void> {
  try {
    let doc = await vscode.workspace.openTextDocument(rawEntryUri(filePath, target.path));
    const language = rawEntryLanguage(target.path);
    if (doc.languageId !== language) doc = await vscode.languages.setTextDocumentLanguage(doc, language);
    const line = Math.min(target.line - 1, doc.lineCount - 1);
    const start = new vscode.Position(line, target.column);
    const selection = new vscode.Range(start, start.translate(0, target.length));
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true, selection });
  } catch (err) {
    void vscode.window.showErrorMessage(`Cannot open ${target.path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
