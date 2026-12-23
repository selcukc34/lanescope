// BAW's TWDate methods on a JavaScript Date: what new tw.object.Date() and a
// Date variable hold on BAW is a TWDate (measured on BAW 23.0.2: format,
// parse and formatDate are functions; getTime and setUTCDate too). tw-mock
// keeps a JavaScript Date (so a test can compare it and a snapshot writes
// it) and adds the three methods to it, not enumerable.
//
//   d.format(pattern)          the date as text, Java SimpleDateFormat letters
//   d.formatDate(pattern)      the same (assumed)
//   d.parse(text, pattern)     sets the date from text read with the pattern
//
// Measured: format('yyyy') gives four digits. Everything else is assumed
// from Java's SimpleDateFormat, in the time zone of the Node process
// (letters: G y M d E u a H k K h m s S z Z X, text in '...').

import { TwMockError } from './errors';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TWDATE = Symbol.for('tw-mock.twdate');

type Token = { letter: string; count: number } | { text: string };

function tokens(pattern: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < pattern.length; ) {
    const c = pattern[i]!;
    if (c === "'") {
      const end = pattern.indexOf("'", i + 1);
      if (end === i + 1) {
        out.push({ text: "'" });
        i += 2;
        continue;
      }
      out.push({ text: pattern.slice(i + 1, end < 0 ? pattern.length : end) });
      i = end < 0 ? pattern.length : end + 1;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let j = i;
      while (pattern[j] === c) j++;
      out.push({ letter: c, count: j - i });
      i = j;
      continue;
    }
    out.push({ text: c });
    i++;
  }
  return out;
}

const pad = (n: number, width: number) => String(Math.abs(n)).padStart(width, '0');

function offsetText(date: Date, letter: string, count: number): string {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes < 0 ? '-' : '+';
  const h = pad(Math.floor(Math.abs(minutes) / 60), 2);
  const m = pad(Math.abs(minutes) % 60, 2);
  if (letter === 'X' && minutes === 0) return 'Z';
  if (letter === 'X') return count === 1 ? `${sign}${h}` : count === 2 ? `${sign}${h}${m}` : `${sign}${h}:${m}`;
  if (letter === 'z') return `GMT${sign}${h}:${m}`;
  return `${sign}${h}${m}`;
}

/** The date as text, read with a Java SimpleDateFormat pattern (the process's time zone). */
export function formatJava(date: Date, pattern: string): string {
  if (Number.isNaN(date.getTime())) throw new TwMockError('TWDate.format: the date is not valid.');
  return tokens(pattern)
    .map((t) => {
      if ('text' in t) return t.text;
      const { letter, count } = t;
      const hours = date.getHours();
      switch (letter) {
        case 'G':
          return date.getFullYear() > 0 ? 'AD' : 'BC';
        case 'y':
        case 'Y':
          return count === 2 ? pad(date.getFullYear() % 100, 2) : pad(date.getFullYear(), count);
        case 'M':
          return count >= 4 ? MONTHS[date.getMonth()]! : count === 3 ? MONTHS[date.getMonth()]!.slice(0, 3) : pad(date.getMonth() + 1, count);
        case 'd':
          return pad(date.getDate(), count);
        case 'E':
          return count >= 4 ? DAYS[date.getDay()]! : DAYS[date.getDay()]!.slice(0, 3);
        case 'u':
          return pad(date.getDay() === 0 ? 7 : date.getDay(), count);
        case 'a':
          return hours < 12 ? 'AM' : 'PM';
        case 'H':
          return pad(hours, count);
        case 'k':
          return pad(hours === 0 ? 24 : hours, count);
        case 'K':
          return pad(hours % 12, count);
        case 'h':
          return pad(hours % 12 === 0 ? 12 : hours % 12, count);
        case 'm':
          return pad(date.getMinutes(), count);
        case 's':
          return pad(date.getSeconds(), count);
        case 'S':
          return pad(date.getMilliseconds(), Math.max(count, 3)).slice(0, Math.max(count, 3));
        case 'z':
        case 'Z':
        case 'X':
          return offsetText(date, letter, count);
        default:
          throw new TwMockError(`TWDate.format: the pattern letter ${JSON.stringify(letter)} is not mocked in tw-mock.`);
      }
    })
    .join('');
}

/** The time a text gives when read with a Java SimpleDateFormat pattern (the process's time zone); NaN when it does not fit. */
export function parseJava(text: string, pattern: string): number {
  const parts = { y: 1970, M: 0, d: 1, H: 0, m: 0, s: 0, S: 0, pm: undefined as boolean | undefined, h12: false, offset: undefined as number | undefined };
  let at = 0;
  const list = tokens(pattern);
  for (const [i, t] of list.entries()) {
    if ('text' in t) {
      if (text.slice(at, at + t.text.length) !== t.text) return NaN;
      at += t.text.length;
      continue;
    }
    const next = list[i + 1];
    // A number field followed by another number field reads exactly its width (yyyyMMdd).
    const fixed = next !== undefined && 'letter' in next && t.count > 1 ? t.count : undefined;
    const readNumber = (): number | undefined => {
      const m = (fixed !== undefined ? new RegExp(`^[+-]?\\d{${fixed}}`) : /^[+-]?\d+/).exec(text.slice(at));
      if (!m) return undefined;
      at += m[0].length;
      return Number(m[0]);
    };
    const readName = (names: readonly string[]): number | undefined => {
      const rest = text.slice(at).toLowerCase();
      for (const [k, name] of names.entries()) {
        for (const form of [name, name.slice(0, 3)]) {
          if (rest.startsWith(form.toLowerCase())) {
            at += form.length;
            return k;
          }
        }
      }
      return undefined;
    };
    const { letter, count } = t;
    let n: number | undefined;
    switch (letter) {
      case 'y':
      case 'Y':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.y = count === 2 && n < 100 ? 2000 + n : n;
        break;
      case 'M':
        n = count >= 3 ? readName(MONTHS) : (readNumber() ?? NaN) - 1;
        if (n === undefined || Number.isNaN(n)) return NaN;
        parts.M = n;
        break;
      case 'd':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.d = n;
        break;
      case 'E':
        if (readName(DAYS) === undefined) return NaN;
        break;
      case 'H':
      case 'k':
      case 'K':
      case 'h':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.H = letter === 'k' && n === 24 ? 0 : n;
        parts.h12 = letter === 'h' || letter === 'K';
        break;
      case 'm':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.m = n;
        break;
      case 's':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.s = n;
        break;
      case 'S':
        n = readNumber();
        if (n === undefined) return NaN;
        parts.S = n;
        break;
      case 'a': {
        const rest = text.slice(at, at + 2).toUpperCase();
        if (rest !== 'AM' && rest !== 'PM') return NaN;
        parts.pm = rest === 'PM';
        at += 2;
        break;
      }
      case 'z':
      case 'Z':
      case 'X': {
        const m = /^(Z|GMT)?(?:([+-])(\d{2}):?(\d{2})?)?/.exec(text.slice(at));
        if (!m || m[0] === '') return NaN;
        at += m[0].length;
        parts.offset = m[2] === undefined ? 0 : (m[2] === '-' ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4] ?? 0));
        break;
      }
      default:
        throw new TwMockError(`TWDate.parse: the pattern letter ${JSON.stringify(letter)} is not mocked in tw-mock.`);
    }
  }
  if (at !== text.length) return NaN;
  let hours = parts.H;
  if (parts.h12 && parts.pm !== undefined) hours = (hours % 12) + (parts.pm ? 12 : 0);
  if (parts.offset !== undefined) return Date.UTC(parts.y, parts.M, parts.d, hours, parts.m, parts.s, parts.S) - parts.offset * 60000;
  return new Date(parts.y, parts.M, parts.d, hours, parts.m, parts.s, parts.S).getTime();
}

/** True for a Date tw-mock gave TWDate's methods. */
export function isTwDate(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { [TWDATE]?: boolean })[TWDATE] === true;
}

/** Gives a Date TWDate's methods (format, formatDate, parse), not enumerable; the same Date. */
export function asTwDate<T extends Date>(date: T): T {
  if (isTwDate(date) || !Object.isExtensible(date)) return date;
  const define = (name: string | symbol, value: unknown) => Object.defineProperty(date, name, { value, writable: true, configurable: true, enumerable: false });
  define(TWDATE, true);
  define('format', function format(this: Date, pattern: unknown) {
    return formatJava(this, String(pattern));
  });
  define('formatDate', function formatDate(this: Date, pattern: unknown) {
    return formatJava(this, String(pattern));
  });
  define('parse', function parse(this: Date, text: unknown, pattern: unknown) {
    const ms = parseJava(String(text), String(pattern));
    if (Number.isNaN(ms)) throw new TwMockError(`TWDate.parse(${JSON.stringify(String(text))}, ${JSON.stringify(String(pattern))}): the text does not fit the pattern.`);
    this.setTime(ms);
  });
  return date;
}
