// Glob patterns of the `paths` input and of `baseline-tag`, without a
// dependency: "**" any number of folders, "*" any characters but "/", "?" one
// character but "/". Paths use "/" and are relative to the repository root;
// matching is case-sensitive, as git's paths are.

const cache = new Map<string, RegExp>();

/** The regular expression of a glob pattern. */
export function globRegExp(pattern: string): RegExp {
  let re = cache.get(pattern);
  if (re) return re;
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      // "**/" any folders (none too), a trailing "**" anything.
      if (pattern[i + 2] === '/') {
        out += '(?:[^/]*/)*';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  re = new RegExp(`^${out}$`);
  cache.set(pattern, re);
  return re;
}

export function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => globRegExp(p).test(path));
}

/** The patterns of an input: one per line or separated by commas, blank ones dropped, a leading "./" or "/" removed. */
export function parsePatterns(input: string | undefined, fallback: readonly string[]): string[] {
  const list = (input ?? '')
    .split(/[\n,]/)
    .map((p) => p.trim().replace(/^\.?\//, ''))
    .filter((p) => p !== '');
  return list.length > 0 ? list : [...fallback];
}

/**
 * Version order of two names, as `git tag --sort=version:refname` mostly
 * does: runs of digits compare as numbers ("prod-10" after "prod-9",
 * "prod-2026.12.1" after "prod-2026.11.30"), the rest as text.
 */
export function compareVersionNames(a: string, b: string): number {
  const parts = (s: string) => s.match(/\d+|\D+/g) ?? [];
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    const nx = /^\d/.test(x);
    const ny = /^\d/.test(y);
    if (nx && ny) {
      const d = BigInt(x) - BigInt(y);
      if (d !== 0n) return d < 0n ? -1 : 1;
      // Equal numbers, different zeros: the shorter first.
      return x.length - y.length;
    }
    return x < y ? -1 : 1;
  }
  return pa.length - pb.length;
}

/** The newest name matching a glob pattern, in version order; undefined when none matches. */
export function newestMatch(names: Iterable<string>, pattern: string): string | undefined {
  const re = globRegExp(pattern);
  let best: string | undefined;
  for (const n of names) if (re.test(n) && (best === undefined || compareVersionNames(n, best) > 0)) best = n;
  return best;
}
