// What scaffold wrote into a test file, kept next to its snapshots
// (__snapshots__/<name>.scaffold.yaml) so that the test file holds nothing
// but the test: per case, a fingerprint of its inputs (the defaults merged
// in) and the ids of the nodes its steps name.
//
//   tw-mock test        a case whose inputs still have scaffold's fingerprint
//                       ran with placeholder values only: counted and named
//   scaffold --add-missing
//                       a step a case names that no longer exists: the id
//                       scaffold recorded tells whether it was renamed
//
// Node-free: the fingerprint is SHA-256 over canonical JSON.

import { parseDocument, stringify } from 'yaml';
import type { ScenarioInputs, StepKind } from './scenario';
import { sha256 } from './sha256';
import { isPlainObject } from './values';

export const SCAFFOLD_META_VERSION = 1;

/** One case as scaffold wrote it. */
export interface ScaffoldMetaCase {
  /** "sha256:<hex>" of the case's inputs as scaffold wrote them. */
  inputs: string;
  /** The steps, with the node each named when it was written. */
  steps: Array<{ kind: StepKind; name: string; id: string }>;
}

/** JSON with object keys sorted (the same value gives the same text). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The fingerprint of a case's inputs (defaults merged in): local, epv, env, system, services, environment, clock, returns. */
export function inputsFingerprint(c: ScenarioInputs & { returns?: unknown }): string {
  const data = { local: c.local, epv: c.epv, env: c.env, system: c.system, services: c.services, environment: c.environment, clock: c.clock, returns: c.returns };
  const bytes = sha256(new TextEncoder().encode(canonical(data)));
  return `sha256:${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The case has values scaffold made up: tw.local, tw.system or a stub's result (a case with none has nothing to replace). */
export function hasMadeUpValues(c: ScenarioInputs): boolean {
  const filled = (v: unknown) => isPlainObject(v) && Object.keys(v).length > 0;
  return filled(c.local) || filled(c.system) || Object.values(c.services ?? {}).some((s) => s.returns !== undefined || (s.calls?.length ?? 0) > 0);
}

/** The sidecar's text. */
export function renderScaffoldMeta(testFile: string, cases: ReadonlyArray<[name: string, entry: ScaffoldMetaCase]>): string {
  const body: Record<string, unknown> = {};
  for (const [name, entry] of cases) body[name] = { inputs: entry.inputs, steps: entry.steps.map((s) => ({ [s.kind]: { name: s.name, id: s.id } })) };
  return [
    `# Written by tw-mock scaffold: a fingerprint of the inputs it wrote into ${testFile} for each case, and the ids of the steps.`,
    '# tw-mock test counts the cases whose inputs are still as scaffold wrote them (placeholder values only); scaffold --add-missing',
    '# finds a renamed step by its id. Commit it with the test file; do not edit it (it holds no values).',
    stringify({ version: SCAFFOLD_META_VERSION, cases: body }, { lineWidth: 0, minContentWidth: 0, aliasDuplicateObjects: false }),
  ].join('\n');
}

/** The cases of a sidecar by name; an empty map for a file of another version or shape (it is advice, never an error). */
export function parseScaffoldMeta(text: string): Map<string, ScaffoldMetaCase> {
  const out = new Map<string, ScaffoldMetaCase>();
  let data: unknown;
  try {
    const doc = parseDocument(text, { schema: 'core', resolveKnownTags: false, uniqueKeys: true, merge: false });
    if (doc.errors.length > 0) return out;
    data = doc.toJS({ maxAliasCount: 0 });
  } catch {
    return out;
  }
  if (!isPlainObject(data) || data.version !== SCAFFOLD_META_VERSION || !isPlainObject(data.cases)) return out;
  for (const [name, entry] of Object.entries(data.cases)) {
    if (!isPlainObject(entry) || typeof entry.inputs !== 'string') continue;
    const steps = (Array.isArray(entry.steps) ? entry.steps : []).flatMap((s): ScaffoldMetaCase['steps'] => {
      if (!isPlainObject(s)) return [];
      const [kind, ref] = Object.entries(s)[0] ?? [];
      return isPlainObject(ref) && typeof ref.id === 'string' ? [{ kind: kind as StepKind, name: typeof ref.name === 'string' ? ref.name : '', id: ref.id }] : [];
    });
    out.set(name, { inputs: entry.inputs, steps });
  }
  return out;
}
