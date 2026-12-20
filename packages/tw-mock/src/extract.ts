// `tw-mock extract`: every script of an export as a file, and index.json.
//
//   <out>/<object kind>/<object name>/<holder name>.<script kind>.js
//
// Names are made safe (paths.ts); a folder or file name another object or
// holder already has gets its id added ("Helper~1.…"). Client-side scripts
// are written too, their kind in the file name ("clientSide"). The folder
// must be empty unless `force` is given.

import { existsSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import type { TwMockApp } from './app';
import { TwMockError } from './errors';
import { safeSegment, writeInside } from './paths';
import type { ScriptEntry } from './scripts';

/** One file of index.json. */
export interface ExtractedFile {
  /** Relative to the output folder, with "/" separators. */
  file: string;
  objectKind: ScriptEntry['objectKind'];
  objectName: string;
  objectId: string;
  holder: string;
  holderId: string;
  holderKind: ScriptEntry['holderKind'];
  kind: string;
  language?: string;
  clientSide: boolean;
}

export interface ExtractResult {
  /** The output folder (absolute). */
  dir: string;
  files: ExtractedFile[];
}

export interface ExtractOptions {
  /** Write into a folder that is not empty (files of the same name are overwritten). */
  force?: boolean;
  /** Kept in index.json: the export's file name. */
  source?: string;
  /** How messages name the folder (default: outDir as given). */
  label?: string;
}

/** Writes every script of the export's services and BPDs into `outDir`. */
export async function extractScripts(app: TwMockApp, outDir: string, options: ExtractOptions = {}): Promise<ExtractResult> {
  const dir = path.resolve(outDir);
  if (existsSync(dir)) {
    const label = options.label ?? outDir;
    if (!statSync(dir).isDirectory()) throw new TwMockError(`${label} is not a folder.`);
    if (readdirSync(dir).length > 0 && !options.force) throw new TwMockError(`${label} is not empty; pass --force to write into it anyway.`);
  }
  const entries = await app.scripts();
  const folders = new Map<string, string>(); // object id -> folder
  const taken = new Set<string>(); // lower-cased relative paths in use
  const files: ExtractedFile[] = [];
  for (const entry of entries) {
    let folder = folders.get(entry.objectId);
    if (folder === undefined) {
      const base = `${entry.objectKind}/${safeSegment(entry.objectName)}`;
      folder = taken.has(base.toLowerCase()) ? `${entry.objectKind}/${safeSegment(`${entry.objectName}~${entry.objectId}`)}` : base;
      taken.add(folder.toLowerCase());
      folders.set(entry.objectId, folder);
    }
    const file = unique(taken, folder, entry);
    writeInside(dir, file, entry.text.endsWith('\n') ? entry.text : `${entry.text}\n`);
    files.push({
      file,
      objectKind: entry.objectKind,
      objectName: entry.objectName,
      objectId: entry.objectId,
      holder: entry.holder,
      holderId: entry.holderId,
      holderKind: entry.holderKind,
      kind: entry.kind,
      ...(entry.language !== undefined ? { language: entry.language } : {}),
      clientSide: entry.clientSide,
    });
  }
  const index = { app: app.twx.archive.package?.project.name ?? null, ...(options.source !== undefined ? { source: options.source } : {}), files };
  writeInside(dir, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
  return { dir, files };
}

/** A file name in `folder` no other script has (case-insensitive): the holder's name, else with its id, else numbered. */
function unique(taken: Set<string>, folder: string, entry: ScriptEntry): string {
  const candidates = [safeSegment(entry.holder), safeSegment(`${entry.holder}~${entry.holderId}`)];
  for (const name of candidates) {
    const file = `${folder}/${name}.${entry.kind}.js`;
    if (!taken.has(file.toLowerCase())) {
      taken.add(file.toLowerCase());
      return file;
    }
  }
  for (let n = 2; ; n++) {
    const file = `${folder}/${candidates[1]}~${n}.${entry.kind}.js`;
    if (!taken.has(file.toLowerCase())) {
      taken.add(file.toLowerCase());
      return file;
    }
  }
}
