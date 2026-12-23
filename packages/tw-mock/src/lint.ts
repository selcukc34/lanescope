// Lint checks of a script: mistakes that run without an error but do not do
// what the script means. Two rules:
//
//   twlist-on-native   a TWList member (listLength, insertIntoList,
//                      removeIndex, listToNativeArray) used on a JavaScript
//                      array or object literal: `var a = []; ... a.listLength`
//                      is undefined (a loop over it never runs), and a method
//                      call fails. An array given to a typed list (a list
//                      variable of tw.local, a list field of a business
//                      object) becomes a list on BAW (measured on BAW 23.0.2):
//                      not a finding. Where the type of the target is not
//                      known (no types given, an undeclared name, a value of
//                      unknown type), the finding says so.
//
//   epv-value          an EPV value (tw.epv.<epv>.<name>, also under
//                      tw.epv.toolkit.<acronym>) used in arithmetic, a
//                      comparison or as a condition without Number(),
//                      String() …: on BAW it is a TWEpvVariable object
//                      (measured on BAW 23.0.2), so `+ 1` concatenates, `=== 7`
//                      and `== true` are false and it is always truthy. Only
//                      the path written out is followed, not a variable that
//                      holds it.
//
// The data flow is simple and on purpose: within one script, the value a
// variable or a property path (`a`, `x.users`, `tw.local.users`) was last
// given before the use, in the order of the text, is `[]` or `{}`. Branches,
// loops, functions and calls are not followed; assigning anything else to
// the path (or to a part of it, `x = …` for `x.users`) ends it. The type of
// a target is found from the object's tw.local variables, the fields of
// business objects, and a variable last given `new tw.object.<Type>()` or a
// typed path (`var b = tw.local.order`). Parsed with
// the latest ecmaVersion, so a script that is not ES5 is linted too; a
// script that does not parse gives nothing (the ES5 check reports it).

import { parse, parseExpressionAt, type Node } from 'acorn';
import { EXPRESSION_KINDS, LINE_BREAK } from './es5';

/** One lint finding. Line and column from 1. */
export interface LintFinding {
  line: number;
  column: number;
  /** The rule: "twlist-on-native" or "epv-value". */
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

/** A type as lint sees it: its name (undefined: unknown) and whether it is a list. */
export interface LintType {
  type: string | undefined;
  isList: boolean;
}

/** The types lint looks up: the object's tw.local variables and the fields of business objects. */
export interface LintTypes {
  /** A tw.local variable the object declares; undefined for a name it does not declare. */
  local(name: string): LintType | undefined;
  /** A field of the business object of this name; undefined for an unknown type or field. */
  field(typeName: string, field: string): LintType | undefined;
}

/**
 * The message of a finding: what the member gives on a JavaScript array or
 * object, and what to write instead. unknown: the type of the target is not
 * known, so the value may be a list on BAW.
 */
export function nativeListMessage(member: string, literal: 'array' | 'object', unknown = false): string {
  const what = literal === 'array' ? 'a JavaScript array' : 'a JavaScript object';
  const alt = LIST_MEMBERS[member]?.[literal] ?? 'use a list';
  if (unknown) {
    const then = member === 'listLength' ? 'listLength is then undefined (the loop never runs)' : `${member} is then not a function (the script fails)`;
    return `the value may be ${what} here (type unknown); ${then}; ${alt}, or ${LIST_HINT}`;
  }
  if (member === 'listLength') return `listLength is undefined on ${what} (the loop never runs); ${alt}, or ${LIST_HINT}`;
  return `${member} is not a function on ${what} (the script fails); ${alt}, or ${LIST_HINT}`;
}

type AnyNode = Node & Record<string, unknown>;

/** The lint findings of a script (or of an expression, for EXPRESSION_KINDS), in text order. */
export function lintScript(text: string, options: { kind?: string; types?: LintTypes } = {}): LintFinding[] {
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
  const events: Array<{ at: number; kind: 'set'; path: string; value: Value } | { at: number; kind: 'use'; path: string; member: string; start: number }> = [];
  walk(root as AnyNode, (node) => {
    if (node.type === 'VariableDeclarator') {
      const id = node.id as AnyNode;
      if (id.type === 'Identifier') events.push({ at: node.end, kind: 'set', path: id.name as string, value: valueOf(node.init as AnyNode | null) });
    } else if (node.type === 'AssignmentExpression') {
      const p = pathOf(node.left as AnyNode);
      if (p !== undefined) events.push({ at: node.end, kind: 'set', path: p, value: node.operator === '=' ? valueOf(node.right as AnyNode) : {} });
    } else if (node.type === 'MemberExpression' && !node.computed) {
      const prop = node.property as AnyNode;
      const member = prop.type === 'Identifier' ? (prop.name as string) : undefined;
      if (member !== undefined && Object.hasOwn(LIST_MEMBERS, member)) {
        const p = pathOf(node.object as AnyNode);
        if (p !== undefined) events.push({ at: prop.start, kind: 'use', path: p, member, start: prop.start });
      }
    }
  });
  const epv = epvFindings(root as AnyNode, text);
  events.sort((a, b) => a.at - b.at);
  // What each path was last given: a literal, or a value of a known type.
  const bound = new Map<string, Binding>();
  const out: LintFinding[] = [];
  for (const e of events) {
    if (e.kind === 'set') {
      // The right side is read before the path is set.
      const binding: Binding | undefined = e.value.literal ? { literal: e.value.literal } : e.value.typed ? { typed: e.value.typed } : e.value.alias !== undefined ? typedOf(e.value.alias, bound, options.types) : undefined;
      for (const key of [...bound.keys()]) if (key === e.path || key.startsWith(`${e.path}.`)) bound.delete(key);
      if (binding && (binding.literal || binding.typed)) bound.set(e.path, binding);
      continue;
    }
    const literal = bound.get(e.path)?.literal;
    if (!literal) continue;
    // The target the literal was given to: a typed list makes it a list (measured on BAW 23.0.2).
    const target = targetOf(e.path, bound, options.types);
    const typedList = typeof target === 'object' && target.isList;
    if (typedList && literal === 'array') continue;
    // An object given to a typed list: not measured, so the type is not known either.
    out.push({ ...position(text, e.start), feature: 'twlist-on-native', message: nativeListMessage(e.member, literal, target === 'unknown' || typedList) });
  }
  return [...out, ...epv].sort((x, y) => x.line - y.line || x.column - y.column);
}

/** The message of an epv-value finding: how the value was used, and what to write. */
export function epvValueMessage(path: string, use: string): string {
  return `EPV values are objects on BAW; wrap with Number()/String(): ${path} ${use}`;
}

const ARITHMETIC = new Set(['+', '-', '*', '/', '%']);
const COMPARISON = new Set(['<', '>', '<=', '>=', '==', '===', '!=', '!==']);

/** tw.epv.<epv>.<name> or tw.epv.toolkit.<acronym>.<epv>.<name>, written out (names or literal keys). */
function epvPath(node: AnyNode | null | undefined): string | undefined {
  const names: string[] = [];
  let n: AnyNode | null | undefined = node;
  while (n?.type === 'MemberExpression') {
    const prop = n.property as AnyNode;
    if (!n.computed && prop.type === 'Identifier') names.unshift(prop.name as string);
    else if (n.computed && prop.type === 'Literal' && typeof prop.value === 'string') names.unshift(prop.value);
    else return undefined;
    n = n.object as AnyNode;
  }
  if (n?.type !== 'Identifier' || n.name !== 'tw' || names[0] !== 'epv') return undefined;
  const depth = names[1] === 'toolkit' ? 5 : 3;
  return names.length === depth ? `tw.${names.join('.')}` : undefined;
}

function epvFindings(root: AnyNode, text: string): LintFinding[] {
  const out: LintFinding[] = [];
  const flag = (node: AnyNode | null | undefined, use: string) => {
    const path = epvPath(node);
    if (path !== undefined && node) out.push({ ...position(text, node.start), feature: 'epv-value', message: epvValueMessage(path, use) });
  };
  walk(root, (node) => {
    if (node.type === 'BinaryExpression') {
      const op = node.operator as string;
      const use = ARITHMETIC.has(op)
        ? op === '+'
          ? 'is text: + concatenates ("7" + 1 is "71")'
          : 'is converted from its text here; wrap it to say so'
        : COMPARISON.has(op)
          ? op === '===' || op === '!=='
            ? `is never ${op === '===' ? '===' : '!=='} a value (${op === '===' ? 'always false' : 'always true'})`
            : op === '==' || op === '!='
              ? 'is compared as its text (== true is false for "true", == null is false)'
              : 'is converted from its text here; wrap it to say so'
          : undefined;
      if (use !== undefined) {
        flag(node.left as AnyNode, use);
        flag(node.right as AnyNode, use);
      }
    } else if (node.type === 'UnaryExpression' && (node.operator === '!' || node.operator === '-' || node.operator === '+')) {
      flag(node.argument as AnyNode, node.operator === '!' ? 'is an object: !value is always false' : 'is converted from its text here; wrap it to say so');
    } else if (node.type === 'IfStatement' || node.type === 'ConditionalExpression' || node.type === 'WhileStatement' || node.type === 'DoWhileStatement' || node.type === 'ForStatement') {
      flag(node.test as AnyNode, 'is an object: as a condition it is always true, even for false');
    } else if (node.type === 'LogicalExpression') {
      flag(node.left as AnyNode, 'is an object: as a condition it is always true, even for false or no value');
    } else if (node.type === 'AssignmentExpression' && ARITHMETIC.has(String(node.operator).slice(0, -1))) {
      flag(node.right as AnyNode, String(node.operator) === '+=' ? 'is text: += concatenates' : 'is converted from its text here; wrap it to say so');
    }
  });
  return out;
}

/** What an assignment gives: a literal, a new business object or list, or a path (whose type may be known). */
interface Value {
  literal?: 'array' | 'object';
  typed?: LintType;
  alias?: string;
}

/** What a path holds: a literal, or a value of a known type. */
interface Binding {
  literal?: 'array' | 'object';
  typed?: LintType;
}

function valueOf(node: AnyNode | null | undefined): Value {
  if (node?.type === 'ArrayExpression') return { literal: 'array' };
  if (node?.type === 'ObjectExpression') return { literal: 'object' };
  if (node?.type === 'NewExpression') {
    // new tw.object.<T>(), tw.object.listOf.<T>(), tw.object.toolkit.<ACR>.<T>(), tw.object.listOf.toolkit.<ACR>.<T>()
    const names = pathOf(node.callee as AnyNode)?.split('.');
    if (names?.[0] !== 'tw' || names[1] !== 'object') return {};
    const rest = names.slice(2);
    const isList = rest[0] === 'listOf';
    if (isList) rest.shift();
    if (rest[0] === 'toolkit') rest.splice(0, 2);
    return rest.length === 1 ? { typed: { type: rest[0], isList } } : {};
  }
  const p = node ? pathOf(node) : undefined;
  return p !== undefined && p.includes('.') ? { alias: p } : {};
}

/**
 * What a path holds, from the longest of its parts that was given something
 * (below `end`): 'plain' under a literal, a type from a typed value or from
 * tw.local, else undefined (not known).
 */
function resolve(names: readonly string[], end: number, bound: ReadonlyMap<string, Binding>, types: LintTypes | undefined): LintType | 'plain' | undefined {
  for (let n = end; n >= 1; n--) {
    const b = bound.get(names.slice(0, n).join('.'));
    if (b?.literal) return 'plain';
    if (b?.typed) return fieldsOf(b.typed, names.slice(n), types);
  }
  if (names[0] === 'tw' && names[1] === 'local' && names.length >= 3 && types) {
    const v = types.local(names[2]);
    return v ? fieldsOf(v, names.slice(3), types) : undefined;
  }
  return undefined;
}

/** The type of the given fields of a value of type `start`; undefined where one is not known. */
function fieldsOf(start: LintType, fields: readonly string[], types: LintTypes | undefined): LintType | undefined {
  let t: LintType | undefined = start;
  for (const f of fields) {
    if (!types || t.isList || t.type === undefined) return undefined;
    t = types.field(t.type, f);
    if (!t) return undefined;
  }
  return t;
}

/** The type of a path (an alias: `var b = tw.local.order`), or undefined. */
function typedOf(path: string, bound: ReadonlyMap<string, Binding>, types: LintTypes | undefined): Binding | undefined {
  const names = path.split('.');
  const t = resolve(names, names.length, bound, types);
  return t && t !== 'plain' ? { typed: t } : undefined;
}

/**
 * The target a literal was given to: 'plain' (a variable of the script, or a
 * field of a JavaScript object or array), its type, or 'unknown'.
 */
function targetOf(path: string, bound: ReadonlyMap<string, Binding>, types: LintTypes | undefined): LintType | 'plain' | 'unknown' {
  const names = path.split('.');
  if (names.length === 1) return 'plain';
  return resolve(names, names.length - 1, bound, types) ?? 'unknown';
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
