// Raw XML search: a plain substring search over the text of every file
// inside the open file (src/input/rawText), like "Find in Files". No regular
// expressions on the query (it is plain text), case-insensitive by default
// with the same case folding as the keyword search, optionally case
// sensitive and whole word. Results are lines: a line with several matches
// is one row with each match marked. File names (paths inside the open file
// and the names of the objects they hold) are searched too, as results of
// their own. Pure: no vscode.
//
// XML entities: a file is searched as written and with its entities decoded
// (&lt; &gt; &amp; &quot; &apos; and numeric ones), so "a < b" finds
// "a &lt; b". Line breaks written as entities (&#10;, &#13;) are not
// decoded: line numbers stay those of the file. Rows show the decoded text;
// the editor selection is where the match is in the file as written.

import { foldCase, MIN_QUERY_LENGTH, MAX_QUERY_LENGTH } from './search';

/** What a file inside the open file is, for result heads. */
export interface RawFileInfo {
  /** "objects/25.x.xml", "toolkits/a.zip!/objects/1.y.xml", "order.bpmn". */
  path: string;
  /** Name of the object the file holds (package.xml), e.g. "Approve Order". */
  title?: string;
  /** What it is, e.g. "Service flow", "Managed file". */
  kind?: string;
  /** The packed toolkit it is in (its name, else its zip); undefined for the opened file itself. */
  toolkit?: string;
}

/** One text file of the open file. */
export interface RawEntry extends RawFileInfo {
  text: string;
}

/** Any file of the open file (text or binary), for the file name search. */
export interface RawName extends RawFileInfo {
  /** A text file: it can be opened. */
  text: boolean;
}

/**
 * A file's text with its entities decoded, and where each decoded entity
 * is: for entity k, at 3k its offset in `text`, at 3k+1 its offset in the
 * file, at 3k+2 its length in the file (sparse: memory grows with the
 * entities, not with the text).
 */
export interface DecodedText {
  text: string;
  entities: Int32Array;
}

/** Where a decoded offset is in the file as written (an offset inside a decoded entity: the entity's start). */
export function rawOffset(decoded: DecodedText, offset: number): number {
  const e = decoded.entities;
  let lo = 0;
  let hi = e.length / 3 - 1;
  // The last entity that starts at or before `offset`.
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (e[3 * mid] <= offset) {
      k = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (k < 0) return offset;
  const decStart = e[3 * k];
  const rawStart = e[3 * k + 1];
  const rawEnd = rawStart + e[3 * k + 2];
  const decEnd = (k + 1 < e.length / 3 ? e[3 * k + 3] : Infinity) - decStart;
  // Units the entity decoded to: up to the next entity's start, at most 2 (a surrogate pair).
  const decLength = Math.min(decEnd, decodedLength(decoded.text, decStart));
  return offset < decStart + decLength ? rawStart : rawEnd + (offset - decStart - decLength);
}

/** Units of the character at `at` (2 for a surrogate pair). */
function decodedLength(text: string, at: number): number {
  const c = text.charCodeAt(at);
  return c >= 0xd800 && c <= 0xdbff && at + 1 < text.length ? 2 : 1;
}

/** What the search keeps per entry between queries (built on first use). */
interface EntryCache {
  folded?: string;
  /** Offsets where each line starts. */
  lineStarts?: number[];
  /** null: the file has no entity to decode. */
  decoded?: DecodedText | null;
  decodedFolded?: string;
  decodedLineStarts?: number[];
}

/** Counts of what was read, for notes and measurements. */
export interface RawCorpusStats {
  /** Nested zips read (TWX toolkits). */
  nestedZips: number;
  /** Files left out (binary, too deep, unreadable). */
  skipped: number;
  /** Bytes of the text files, as read. */
  totalBytes: number;
}

/** What a RawCorpus keeps between queries. */
export interface RawCorpusOptions {
  /**
   * Keep each file's text with its entities decoded (default true). False
   * keeps only its case-folded copy and line starts, and decodes the file
   * again when a search needs the text itself (a Match case search, the
   * lines of a hit): less memory, as decoding is fast.
   */
  cacheDecodedText?: boolean;
}

/** The text files of the open file, with what searches keep about them. */
export class RawCorpus {
  private readonly caches: EntryCache[];
  private readonly byPath: Map<string, number>;
  private readonly cacheDecodedText: boolean;
  /** Every file, text or binary, in result order. */
  readonly names: readonly RawName[];

  constructor(
    readonly entries: readonly RawEntry[],
    names?: readonly RawName[],
    readonly stats: RawCorpusStats = { nestedZips: 0, skipped: 0, totalBytes: 0 },
    options: RawCorpusOptions = {},
  ) {
    this.cacheDecodedText = options.cacheDecodedText ?? true;
    this.caches = entries.map(() => ({}));
    this.byPath = new Map(entries.map((e, i) => [e.path, i]));
    this.names = names ?? entries.map((e) => ({ ...fileInfoOf(e), text: true }));
  }

  /** The case-folded text of entry `i` (see foldCase), made on first use. */
  folded(i: number): string {
    const cache = this.caches[i];
    cache.folded ??= foldText(this.entries[i].text);
    return cache.folded;
  }

  /** Line start offsets of entry `i`, made on first use. */
  lineStarts(i: number): number[] {
    const cache = this.caches[i];
    cache.lineStarts ??= lineStartsOf(this.entries[i].text);
    return cache.lineStarts;
  }

  /** Entry `i` with its entities decoded; undefined when it has none. */
  decoded(i: number): DecodedText | undefined {
    const cache = this.caches[i];
    if (cache.decoded === null) return undefined;
    if (cache.decoded !== undefined) return cache.decoded;
    const decoded = decodeEntities(this.entries[i].text);
    // Without cacheDecodedText only "no entity" is kept; the decoded text is made again when needed.
    if (decoded === undefined || this.cacheDecodedText) cache.decoded = decoded ?? null;
    return decoded;
  }

  decodedFolded(i: number): string {
    const cache = this.caches[i];
    cache.decodedFolded ??= foldText(this.decoded(i)!.text);
    return cache.decodedFolded;
  }

  decodedLineStarts(i: number): number[] {
    const cache = this.caches[i];
    cache.decodedLineStarts ??= lineStartsOf(this.decoded(i)!.text);
    return cache.decodedLineStarts;
  }

  /** The entry with this path, or undefined. */
  find(path: string): RawEntry | undefined {
    const i = this.byPath.get(path);
    return i === undefined ? undefined : this.entries[i];
  }
}

export interface RawSearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

/** One line with at least one match. */
export interface RawLineHit {
  /** 1-based line number. */
  line: number;
  /** Character offset (UTF-16) of the first match in the line as written in the file, 0-based: where the editor puts the selection. */
  column: number;
  /** Length of the first match as written in the file (longer than the query when it spans an entity). */
  length: number;
  /**
   * The shown part of the line (entities decoded): text and matches,
   * alternating, starting with text (possibly ""). Cut around the first
   * match; "…" marks a cut.
   */
  parts: string[];
  /** Matches in the line (also those outside the shown part). */
  matches: number;
}

export interface RawFileResult extends RawFileInfo {
  /** Matches listed in this file. */
  hitCount: number;
  lines: RawLineHit[];
}

/** A file whose path or object name holds the query. */
export interface RawNameHit extends RawFileInfo {
  /** Where the query is: the path inside the open file, or the object's name. */
  field: 'path' | 'title';
  /** That text with the matches marked, as RawLineHit.parts. */
  parts: string[];
  /** A text file (it opens); false for a binary one. */
  openable: boolean;
}

export interface RawSearchResult {
  query: string;
  options: RawSearchOptions;
  /** The query is shorter than MIN_QUERY_LENGTH: nothing was searched. */
  tooShort: boolean;
  /** Files whose name or path holds the query (at most MAX_RAW_NAMES). */
  names: RawNameHit[];
  files: RawFileResult[];
  /** Matches listed in the files (at most MAX_RAW_MATCHES). */
  shown: number;
  /** More than MAX_RAW_MATCHES matches: the search stopped at the limit. */
  truncated: boolean;
  /** Files searched. */
  searchedFiles: number;
  /** Why nothing was searched (the file could not be read); no files then. */
  unavailable?: string;
  /** A note to show above the results (e.g. that script text is shown although showScripts is off). */
  note?: string;
}

export const MAX_RAW_MATCHES = 2000;
export const MAX_RAW_NAMES = 200;
/** Characters shown before the first match of a line. */
export const RAW_CONTEXT_BEFORE = 50;
/** Longest part of a line shown. */
export const RAW_LINE_WIDTH = 200;

interface Hit {
  /** Where the match starts and ends in the file as written. */
  raw: number;
  rawEnd: number;
  /** Where it starts in the decoded text, when it was found there. */
  dec?: number;
}

/**
 * Every line of the corpus where `rawQuery` occurs (trimmed; nothing for a
 * query shorter than MIN_QUERY_LENGTH), files in corpus order, lines in
 * order, and every file whose path or object name holds it. Stops at
 * MAX_RAW_MATCHES matches.
 */
export function searchRaw(corpus: RawCorpus, rawQuery: string, options: RawSearchOptions, limit = MAX_RAW_MATCHES): RawSearchResult {
  const query = rawQuery.trim().slice(0, MAX_QUERY_LENGTH);
  const result: RawSearchResult = {
    query,
    options: { ...options },
    tooShort: query.length < MIN_QUERY_LENGTH,
    names: [],
    files: [],
    shown: 0,
    truncated: false,
    searchedFiles: 0,
  };
  if (result.tooShort) return result;
  const needle = options.matchCase ? query : foldText(query);
  const find = (text: string, folded: () => string, from = 0): number[] => {
    const hay = options.matchCase ? text : folded();
    const out: number[] = [];
    for (let at = hay.indexOf(needle, from); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      if (!options.wholeWord || isWholeWord(text, at, needle.length)) out.push(at);
    }
    return out;
  };

  for (const name of corpus.names) {
    if (result.names.length >= MAX_RAW_NAMES) break;
    const inPath = find(name.path, () => foldText(name.path));
    const inTitle = inPath.length === 0 && name.title !== undefined ? find(name.title, () => foldText(name.title!)) : [];
    if (inPath.length === 0 && inTitle.length === 0) continue;
    const field = inPath.length > 0 ? 'path' : 'title';
    const text = field === 'path' ? name.path : name.title!;
    const parts: string[] = [];
    let pos = 0;
    for (const at of field === 'path' ? inPath : inTitle) {
      parts.push(text.slice(pos, at), text.slice(at, at + needle.length));
      pos = at + needle.length;
    }
    parts.push(text.slice(pos));
    const { text: openable, ...info } = name;
    result.names.push({ ...info, field, parts, openable });
  }

  for (let i = 0; i < corpus.entries.length && !result.truncated; i++) {
    result.searchedFiles++;
    const entry = corpus.entries[i];
    const decoded = corpus.decoded(i);
    let hits: Hit[];
    if (!decoded) {
      hits = find(entry.text, () => corpus.folded(i)).map((at) => ({ raw: at, rawEnd: at + needle.length }));
    } else {
      hits = find(decoded.text, () => corpus.decodedFolded(i)).map((at) => ({ raw: rawOffset(decoded, at), rawEnd: rawOffset(decoded, at + needle.length), dec: at }));
      // A query that holds "&" may be an entity as written ("&lt;"): the file as written is searched too.
      if (query.includes('&')) {
        const seen = new Set(hits.map((h) => h.raw));
        const asWritten = find(entry.text, () => corpus.folded(i)).filter((at) => !seen.has(at)).map((at) => ({ raw: at, rawEnd: at + needle.length }));
        if (asWritten.length > 0) hits = [...hits, ...asWritten].sort((a, b) => a.raw - b.raw);
      }
    }
    if (hits.length === 0) continue;
    if (result.shown + hits.length > limit) {
      hits = hits.slice(0, limit - result.shown);
      result.truncated = true;
      if (hits.length === 0) break;
    }
    const file: RawFileResult = { ...fileInfoOf(entry), hitCount: hits.length, lines: [] };
    result.files.push(file);
    result.shown += hits.length;
    const starts = corpus.lineStarts(i);
    for (let k = 0; k < hits.length; ) {
      const line = lineOf(starts, hits[k].raw);
      let end = k;
      while (end < hits.length && lineOf(starts, hits[end].raw) === line) end++;
      const onLine = hits.slice(k, end);
      const first = onLine[0];
      const row = decoded && onLine.every((h) => h.dec !== undefined)
        ? lineParts(decoded.text, corpus.decodedLineStarts(i), line, onLine.map((h) => h.dec!), needle.length)
        : lineParts(entry.text, starts, line, onLine.map((h) => h.raw), needle.length);
      file.lines.push({ line: line + 1, column: first.raw - starts[line], length: first.rawEnd - first.raw, parts: row, matches: onLine.length });
      k = end;
    }
  }
  return result;
}

/** What a result says about a file: everything but its text. */
function fileInfoOf(e: RawFileInfo): RawFileInfo {
  return {
    path: e.path,
    ...(e.title !== undefined ? { title: e.title } : {}),
    ...(e.kind !== undefined ? { kind: e.kind } : {}),
    ...(e.toolkit !== undefined ? { toolkit: e.toolkit } : {}),
  };
}

/**
 * foldCase, fast: the dotted capital İ and dotless ı become "i" (and Σ "σ") first, then
 * the text is lower-cased at once; when that changes the length (a
 * character whose lower case is longer), the text is folded unit by unit.
 */
export function foldText(text: string): string {
  // Σ first too: lower-casing it at once would give the final ς at the end of a word.
  const plain = /[İıΣ]/.test(text) ? text.replace(/[İıΣ]/g, (c) => (c === 'Σ' ? 'σ' : 'i')) : text;
  const lower = plain.toLowerCase();
  return lower.length === text.length ? lower : foldCase(text);
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** Longest entity looked at: "&#x10FFFF;". */
const MAX_ENTITY_LENGTH = 10;

/**
 * The text with its XML entities decoded, one level (so "&amp;lt;" becomes
 * "&lt;"), and where each decoded unit is in the text; undefined when there
 * is nothing to decode. Line breaks written as entities, NUL and invalid
 * code points stay as written.
 */
export function decodeEntities(text: string): DecodedText | undefined {
  let at = text.indexOf('&');
  if (at < 0) return undefined;
  const chunks: string[] = [];
  const entities: number[] = [];
  let pos = 0;
  let length = 0;
  for (; at >= 0; at = text.indexOf('&', at + 1)) {
    const semi = text.indexOf(';', at + 1);
    if (semi < 0 || semi - at > MAX_ENTITY_LENGTH) continue;
    const value = entityValue(text.slice(at + 1, semi));
    if (value === undefined) continue;
    chunks.push(text.slice(pos, at), value);
    length += at - pos;
    entities.push(length, at, semi + 1 - at);
    length += value.length;
    pos = semi + 1;
    at = semi;
  }
  if (entities.length === 0) return undefined;
  chunks.push(text.slice(pos));
  return { text: chunks.join(''), entities: Int32Array.from(entities) };
}

function entityValue(name: string): string | undefined {
  const named = NAMED_ENTITIES[name];
  if (named !== undefined) return named;
  if (name.charCodeAt(0) !== 35 /* # */) return undefined;
  const hex = name[1] === 'x' || name[1] === 'X';
  const digits = name.slice(hex ? 2 : 1);
  if (digits.length === 0 || !(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) return undefined;
  const code = parseInt(digits, hex ? 16 : 10);
  // Line breaks stay entities (line numbers must not move); NUL and what is not a code point stay too.
  if (code === 10 || code === 13 || code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
  return String.fromCodePoint(code);
}

/** Line start offsets; a line ends at "\r\n", "\n" or "\r" (as the editor counts lines). */
export function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) starts.push(i + 1);
    else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    }
  }
  return starts;
}

/** 0-based index of the line holding `offset`. */
function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** End of line `line` (before its line break). */
function lineEnd(text: string, starts: number[], line: number): number {
  let end = line + 1 < starts.length ? starts[line + 1] : text.length;
  while (end > starts[line] && (text.charCodeAt(end - 1) === 10 || text.charCodeAt(end - 1) === 13)) end--;
  return end;
}

/** A letter, a digit or "_" (Unicode-aware); "." and the rest are word boundaries. */
function isWordChar(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}_]/u.test(c);
}

/** The match at `at` is not inside a longer word: no word character just before or after it. */
function isWholeWord(text: string, at: number, length: number): boolean {
  return !isWordChar(text[at - 1]) && !isWordChar(text[at + length]);
}

/** The shown part of a line: cut around the first match, the matches in it marked. */
function lineParts(text: string, starts: number[], line: number, offsets: number[], length: number): string[] {
  const lineStart = starts[line];
  const end = lineEnd(text, starts, line);
  // Leading white space (indentation) is not shown.
  let contentStart = lineStart;
  while (contentStart < end && (text[contentStart] === ' ' || text[contentStart] === '\t')) contentStart++;
  const first = offsets[0];
  const from = Math.max(Math.min(contentStart, first), Math.min(first - RAW_CONTEXT_BEFORE, end - RAW_LINE_WIDTH));
  const to = Math.min(end, Math.max(from + RAW_LINE_WIDTH, first + length));
  const parts: string[] = [];
  let pos = from;
  let piece = from > contentStart ? '…' : '';
  for (const at of offsets) {
    if (at < pos || at + length > to) continue;
    parts.push(piece + text.slice(pos, at), text.slice(at, at + length));
    piece = '';
    pos = at + length;
  }
  parts.push(piece + text.slice(pos, to) + (to < end ? '…' : ''));
  return parts;
}

/** "42 matches in 3 files · 2 file names". */
export function rawMatchesSummary(result: Pick<RawSearchResult, 'shown' | 'files' | 'names'>): string {
  const f = result.files.length;
  const n = result.names.length;
  const parts = [];
  if (f > 0) parts.push(`${result.shown} ${result.shown === 1 ? 'match' : 'matches'} in ${f} ${f === 1 ? 'file' : 'files'}`);
  if (n > 0) parts.push(`${n} ${n === 1 ? 'file name' : 'file names'}`);
  return parts.join(' · ');
}

/** "Showing first 2000 matches" when the search stopped at the limit; undefined otherwise. */
export function rawTruncatedNote(result: Pick<RawSearchResult, 'truncated'>): string | undefined {
  return result.truncated ? `Showing first ${MAX_RAW_MATCHES} matches (results truncated)` : undefined;
}

/** Above Raw XML results while lanescope.showScripts is off. */
export const RAW_SEARCH_SHOWS_SCRIPTS = 'lanescope.showScripts is off, but Raw XML search looks at the files as written: script text is searched and shown.';
