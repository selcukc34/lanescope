// Finding an object or a node by name, with the id as fallback
// (twx-kit docs/design.md, "Addressing scripts"):
//
//   "Price Order"                    by name, else by id
//   { name, id }                     both as the test was written:
//     both match                     found
//     only the id matches            found, warning "renamed from A to B"
//     only the name matches          found, warning "id changed"
//     neither matches                TwMockLookupError with the closest names
//
// Names are compared exactly as written (BAW keeps trailing spaces and does
// not keep names unique). A name that more than one object or node has is
// an error that lists their ids; a trimmed or case-insensitive match is only
// a hint in the error, never used silently.

import { TwMockLookupError, type TwMockCandidate } from './errors';

/** An object or a node: a name, or { name, id } as the test was written against (either may be left out). */
export type TwMockRef = string | { name?: string; id?: string };

export interface IdentityMatch<T> {
  item: T;
  /** "renamed" and "id changed" warnings; empty when name and id agree. */
  warnings: string[];
}

/**
 * The item `ref` names among `items`. `what` describes it for messages,
 * e.g. 'Service' or 'Node of service "Price Order"'.
 */
export function findByIdentity<T extends TwMockCandidate>(items: readonly T[], ref: TwMockRef, what: string): IdentityMatch<T> {
  const { name, id } = typeof ref === 'string' ? { name: ref, id: undefined } : ref;
  if (name === undefined && id === undefined) throw new TwMockLookupError(`${what}: give a name or an id.`);
  const byName = name !== undefined ? items.filter((i) => i.name === name) : [];
  const byId = id !== undefined ? items.find((i) => i.id === id) : undefined;

  if (typeof ref === 'string') {
    if (byName.length === 1) return { item: byName[0], warnings: [] };
    if (byName.length > 1) throw ambiguous(what, ref, byName);
    const asId = items.find((i) => i.id === ref);
    if (asId) return { item: asId, warnings: [] };
    throw notFound(what, ref, undefined, items);
  }
  if (name === undefined) {
    if (byId) return { item: byId, warnings: [] };
    throw notFound(what, undefined, id, items);
  }
  if (id === undefined) {
    if (byName.length === 1) return { item: byName[0], warnings: [] };
    if (byName.length > 1) throw ambiguous(what, name, byName);
    throw notFound(what, name, undefined, items);
  }
  if (byId && byName.includes(byId)) return { item: byId, warnings: [] };
  if (byId && byName.length === 0) {
    return { item: byId, warnings: [`${what} ${quote(byId.name)} was renamed from ${quote(name)} to ${quote(byId.name)} (found by its id ${id}).`] };
  }
  if (!byId && byName.length === 1) {
    return { item: byName[0], warnings: [`${what} ${quote(name)} has a new id: ${byName[0].id} (the test names ${id}; found by its name).`] };
  }
  if (!byId && byName.length > 1) throw ambiguous(what, name, byName);
  if (byId) {
    throw new TwMockLookupError(
      `${what}: the name ${quote(name)} and the id ${id} name different items (${byName.map((i) => i.id).join(', ')} and ${quote(byId.name)}). Give the one you mean.`,
      [...byName, byId],
    );
  }
  throw notFound(what, name, id, items);
}

function ambiguous(what: string, name: string, matches: readonly TwMockCandidate[]): TwMockLookupError {
  return new TwMockLookupError(
    `${what}: the name ${quote(name)} is used by ${matches.length} items (ids ${matches.map((m) => m.id).join(', ')}). Give { name, id } to choose one.`,
    matches.map(({ id, name }) => ({ id, name })),
  );
}

function notFound(what: string, name: string | undefined, id: string | undefined, items: readonly TwMockCandidate[]): TwMockLookupError {
  const asked = [name !== undefined ? quote(name) : undefined, id !== undefined ? `id ${id}` : undefined].filter(Boolean).join(' / ');
  const close = name !== undefined ? closestNames(name, items) : [];
  const hint = close.length > 0 ? ` Closest names: ${close.map((c) => quote(c.name)).join(', ')}.` : '';
  return new TwMockLookupError(`${what} ${asked} not found.${hint}`, close);
}

/** Up to three items whose names are closest to `name`: trimmed or case-insensitive matches first, then by edit distance. */
export function closestNames<T extends { name: string }>(name: string, items: readonly T[], limit = 3): T[] {
  const loose = (s: string) => s.trim().toLowerCase();
  const seen = new Set<string>();
  const scored = items
    .filter((i) => {
      if (seen.has(i.name)) return false;
      seen.add(i.name);
      return true;
    })
    .map((i) => ({ i, d: loose(i.name) === loose(name) ? -1 : distance(loose(i.name), loose(name)) }))
    .filter(({ d }) => d <= Math.max(2, Math.floor(name.length / 3)))
    .sort((a, b) => a.d - b.d || a.i.name.localeCompare(b.i.name));
  return scored.slice(0, limit).map(({ i }) => i);
}

/** Levenshtein distance. */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** A name in quotes, its trailing spaces visible. */
export function quote(name: string): string {
  return JSON.stringify(name);
}
