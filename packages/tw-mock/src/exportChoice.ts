// Which export a test file runs on when it has no "twx:" line:
//
//   - the one .twx in the exports folder of tw-mock.config.json;
//   - with several there, the one export that holds the file's service or
//     process (by id, else by name; its packed toolkits count);
//   - else an error that says what to write.
//
// scaffold writes a "twx:" line into every file, so a second export never
// leaves a scaffolded file without its export.

import { existsSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import type { TwMockApp } from './app';
import { TwMockError } from './errors';
import type { TwMockRef } from './identity';
import { flowObjectsOf } from './scripts';

/** The .twx files of a folder, sorted, as full paths (none when it is not a folder). */
export function exportsIn(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((n) => n.toLowerCase().endsWith('.twx'))
    .sort()
    .map((n) => path.join(dir, n));
}

/** What a test file runs: its service or process. */
export interface TestTarget {
  service?: TwMockRef;
  process?: TwMockRef;
}

const idOf = (r: TwMockRef) => (typeof r === 'string' ? undefined : r.id);
const nameOf = (r: TwMockRef) => (typeof r === 'string' ? r : r.name);

/** True when the export (or one of its packed toolkits) has the service or BPD, by id or name (a plain string is a name or an id). */
export function holds(app: TwMockApp, target: TestTarget): boolean {
  const kind = target.service !== undefined ? 'service' : target.process !== undefined ? 'bpd' : undefined;
  const ref = target.service ?? target.process;
  if (kind === undefined || ref === undefined) return false;
  const id = idOf(ref);
  const name = nameOf(ref);
  for (const file of [app.twx, ...app.toolkits.map((k) => k.file)]) {
    for (const m of flowObjectsOf(file)) {
      if (m.kind !== kind) continue;
      if ((id !== undefined && m.id === id) || m.name === name || (typeof ref === 'string' && m.id === ref)) return true;
    }
  }
  return false;
}

/**
 * The export of a test file without "twx:" among `exports` (full paths):
 * the only one, else the only one that holds its object. `label` names the
 * exports folder in messages; `load` opens an export (cached by the caller).
 */
export async function chooseExport(target: TestTarget, exports: readonly string[], label: string, load: (file: string) => Promise<TwMockApp>): Promise<string> {
  if (exports.length === 1) return exports[0];
  if (exports.length === 0) throw new TwMockError(`no export: give twx: <file> in the test file, or put the .twx in ${label}/.`);
  const names = exports.map((f) => path.basename(f));
  const ref = target.service ?? target.process;
  const what = target.service !== undefined ? 'service' : 'process';
  if (ref === undefined) throw new TwMockError(`${exports.length} exports in ${label}/ (${names.join(', ')}): give twx: <file> in the test file.`);
  const holding: string[] = [];
  for (const file of exports) if (holds(await load(file), target)) holding.push(file);
  if (holding.length === 1) return holding[0];
  const shown = JSON.stringify(nameOf(ref));
  if (holding.length === 0) throw new TwMockError(`${exports.length} exports in ${label}/ (${names.join(', ')}) and none has ${what} ${shown}: give twx: <file> in the test file.`);
  throw new TwMockError(`${holding.length} exports in ${label}/ have ${what} ${shown} (${holding.map((f) => path.basename(f)).join(', ')}): give twx: <file> in the test file.`);
}
