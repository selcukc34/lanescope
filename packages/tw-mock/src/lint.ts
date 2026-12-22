// Lint checks of a script: mistakes that run without an error but do not do
// what the script means. One rule so far:
//
//   twlist-on-native   a TWList member (listLength, insertIntoList,
//                      removeIndex, listToNativeArray) used on a JavaScript
//                      array or object literal: `var a = []; ... a.listLength`
//                      is undefined (a loop over it never runs), and a method
//                      call fails.
//
// The data flow is simple and on purpose: within one script, the value a
// variable or a property path (`a`, `x.users`, `tw.local.users`) was last
// given before the use, in the order of the text, is `[]` or `{}`. Branches,
// loops, functions and calls are not followed; assigning anything else to
// the path (or to a part of it, `x = …` for `x.users`) ends it. Parsed with
// the latest ecmaVersion, so a script that is not ES5 is linted too; a
// script that does not parse gives nothing (the ES5 check reports it).

import { parse, parseExpressionAt, type Node } from 'acorn';
import { EXPRESSION_KINDS, LINE_BREAK } from './es5';

/** One lint finding. Line and column from 1. */
export interface LintFinding {
  line: number;
  column: number;
  /** The rule: "twlist-on-native". */
  feature: string;
  message: string;
}

/** The TWList members a JavaScript array does not have, and what to use instead. */
const LIST_MEMBERS: Readonly<Record<string, { array: string; object: string }>> = {
  listLength: { array: 'use .length', object: 'use a list' },
  insertIntoList: { array: 'use .splice(index, 0, value)', object: 'use a list' },
  removeIndex: { array: 'use .splice(index, 1)', object: 'use a list' },
  listToNativeArray: { array: 'it is already an array', object: 'use a list' },
};

const LIST_HINT = 'create the list with new tw.object.listOf.<Type>()';

/** The message of a finding: what the member gives on a JavaScript array or object, and what to write instead. */
export function nativeListMessage(member: string, literal: 'array' | 'object'): string {
  const what = literal === 'array' ? 'a JavaScript array' : 'a JavaScript object';
  const alt = LIST_MEMBERS[member]?.[literal] ?? 'use a list';
  if (member === 'listLength') return `listLength is undefined on ${what} (the loop never runs); ${alt}, or ${LIST_HINT}`;
  return `${member} is not a function on ${what} (the script fails); ${alt}, or ${LIST_HINT}`;
}

type AnyNode = Node & Record<string, unknown>;

/** The lint findings of a script (or of an expression, for EXPRESSION_KINDS), in text order. */
export function lintScript(text: string, options: { kind?: string } = {}): LintFinding[] {
  if (text.trim() === '') return [];
  let root: Node;
  try {
    root = EXPRESSION_KINDS.has(options.kind ?? 'server') ? parseExpressionAt(text.replace(/[\s;]+$/, ''), 0, { ecmaVersion: 'latest' }) : parse(text, { ecmaVersion: 'latest', allowReturnOutsideFunction: true });
    // A default of statements (see vm.ts CompileMode) is linted as a program.
    if (options.kind === 'default' && text.slice(root.end).replace(/(\s+|;|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/)/g, '') !== '') throw new SyntaxError('statements');
  } catch {
    if (options.kind !== 'default') return [];
    try {
      root = parse(text, { ecmaVersion: 'latest' });
    } catch {
      return [];
    }
  }
  // Events in text order: an assignment ends at its node's end (the right side is read first), a use at the member.
  const events: Array<{ at: number; kind: 'set'; path: string; literal?: 'array' | 'object' } | { at: number; kind: 'use'; path: string; member: string; start: number }> = [];
  walk(root as AnyNode, (node) => {
    if (node.type === 'VariableDeclarator') {
      const id = node.id as AnyNode;
      if (id.type === 'Identifier') events.push({ at: node.end, kind: 'set', path: id.name as string, ...literalOf(node.init as AnyNode | null) });
    } else if (node.type === 'AssignmentExpression') {
      const p = pathOf(node.left as AnyNode);
      if (p !== undefined) events.push({ at: node.end, kind: 'set', path: p, ...(node.operator === '=' ? literalOf(node.right as AnyNode) : {}) });
    } else if (node.type === 'MemberExpression' && !node.computed) {
      const prop = node.property as AnyNode;
      const member = prop.type === 'Identifier' ? (prop.name as string) : undefined;
      if (member !== undefined && Object.hasOwn(LIST_MEMBERS, member)) {
        const p = pathOf(node.object as AnyNode);
        if (p !== undefined) events.push({ at: prop.start, kind: 'use', path: p, member, start: prop.start });
      }
    }
  });
  events.sort((a, b) => a.at - b.at);
  const literals = new Map<string, 'array' | 'object'>();
  const out: LintFinding[] = [];
  for (const e of events) {
    if (e.kind === 'set') {
      for (const key of [...literals.keys()]) if (key === e.path || key.startsWith(`${e.path}.`)) literals.delete(key);
      if (e.literal) literals.set(e.path, e.literal);
      continue;
    }
    const literal = literals.get(e.path);
    if (literal) out.push({ ...position(text, e.start), feature: 'twlist-on-native', message: nativeListMessage(e.member, literal) });
  }
  return out;
}

function literalOf(node: AnyNode | null | undefined): { literal?: 'array' | 'object' } {
  if (node?.type === 'ArrayExpression') return { literal: 'array' };
  if (node?.type === 'ObjectExpression') return { literal: 'object' };
  return {};
}

/** `a`, `a.b.c` (names only, no computed member); undefined for anything else. */
function pathOf(node: AnyNode): string | undefined {
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'MemberExpression' && !node.computed) {
    const base = pathOf(node.object as AnyNode);
    const prop = node.property as AnyNode;
    return base !== undefined && prop.type === 'Identifier' ? `${base}.${prop.name as string}` : undefined;
  }
  return undefined;
}

function walk(node: AnyNode, visit: (node: AnyNode) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item === 'object' && typeof (item as AnyNode).type === 'string') walk(item as AnyNode, visit);
    } else if (value && typeof value === 'object' && typeof (value as AnyNode).type === 'string') walk(value as AnyNode, visit);
  }
}

function position(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split(LINE_BREAK);
  return { line: before.length, column: before[before.length - 1].length + 1 };
}
