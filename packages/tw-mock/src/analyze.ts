// Static analysis of one script, on acorn's tree (strict ES5, as the check):
// what it reads and writes, what it builds, which services it calls and which
// BPM errors it throws, and what it uses that tw-mock does not stand in for.
// `tw-mock scaffold` builds its test files on it.
//
//   paths      tw.local.a.b, tw.epv.<epv>.<variable>, tw.env.<name> (and the
//              toolkit forms), each once, classified by its first use in the
//              text: "write" when it is written before it is read (the left
//              side of =, insertIntoList, removeIndex, listLength =), "read"
//              when it is read first (++, --, += read first), "dynamic" for a
//              computed name (tw.local[x]) or tw.local used as a value
//   creates    new tw.object.<Type>() and new tw.object.listOf.<Type>()
//   services   tw.system.executeServiceByName("<literal>", …)
//   errorCodes tw.system.throwError("<literal>", …)
//   system     tw.system paths read (not called)
//   unmocked   Packages.*, java.*, E4X, coach selection methods, tw.system
//              functions a test file cannot stand in for
//
// "First" means first in the text: branches and loops are not followed. A
// script that is not strict ES5, or does not parse, gives no findings and a note.

import { parse, parseExpressionAt, type Node } from 'acorn';
import { EXPRESSION_KINDS } from './es5';

/** What a script does with a path, by its first use. */
export type PathAccess = 'read' | 'write' | 'dynamic';

/** What the uses of a path say about its type (for placeholders). */
export type PathHint = 'number' | 'string' | 'boolean' | 'list' | 'date' | 'object';

/** One path the script uses. */
export interface PathUse {
  /** e.g. "tw.local.order.total"; for dynamic access the part before the computed name ("tw.local"). */
  path: string;
  /** local, epv, env. */
  namespace: 'local' | 'epv' | 'env';
  access: PathAccess;
  /** The path is written somewhere in the script (also after it was read). */
  written: boolean;
  /** Line and column (from 1) of the first use. */
  line: number;
  column: number;
  /** What its uses say about its type. */
  hints: PathHint[];
  /** Literals it is compared with (==, !=, <, >, …), in the order written. */
  literals: Array<string | number | boolean | null>;
}

/** A use of something tw-mock does not stand in for. */
export interface UnmockedUse {
  /** "Packages.*", "java.*", "E4X", "coach selection (listAddSelected)", "tw.system.addCoachValidationError()", … */
  api: string;
  line: number;
  column: number;
}

/** What one script does. */
export interface ScriptAnalysis {
  /** False when the script is not strict ES5 or does not parse: nothing else was found. */
  analysed: boolean;
  paths: PathUse[];
  /** Types built with new tw.object.<Type>() ("listOf.<Type>" for lists), in order, once each. */
  creates: string[];
  /** Services called with tw.system.executeServiceByName and a literal name, in order, once each. */
  services: string[];
  /** A service is called by a name that is not a literal. */
  dynamicServices: boolean;
  /** What the script reads of each service's result (paths below it, e.g. ["customer", "name"]). */
  serviceResults: Record<string, string[][]>;
  /** BPM error codes thrown with tw.system.throwError and a literal code, in order, once each. */
  errorCodes: string[];
  /** An error is thrown with a code that is not a literal. */
  dynamicErrorCodes: boolean;
  /** tw.system paths read (not called), e.g. "tw.system.user.fullName". */
  system: string[];
  unmocked: UnmockedUse[];
  /** Why the analysis is incomplete (not strict ES5, a syntax error). */
  notes: string[];
}

/** tw.system members that call a service or a process on the server. */
const SERVICE_CALLS = new Set(['executeServiceByName', 'executeService', 'executeServiceByNameAsync', 'startProcessByName', 'startProcess', 'invokeUCA']);
/** BAW's coach selection methods on lists (not mocked). */
const COACH_SELECTION = new Set([
  'listAddSelected',
  'listAllSelected',
  'listAllSelectedIndices',
  'listClearAllSelected',
  'listIsSelected',
  'listRemoveSelected',
  'listSelected',
  'listSelectedIndex',
  'listSelectedIndices',
]);
const LIST_WRITES = new Set(['insertIntoList', 'removeIndex']);
const LIST_READS = new Set(['listToNativeArray']);
const STRING_METHODS = new Set([
  'charAt',
  'charCodeAt',
  'concat',
  'indexOf',
  'lastIndexOf',
  'match',
  'replace',
  'search',
  'slice',
  'split',
  'substr',
  'substring',
  'toLowerCase',
  'toUpperCase',
  'trim',
  'localeCompare',
]);
const DATE_METHODS = new Set([
  'getTime',
  'getFullYear',
  'getMonth',
  'getDate',
  'getDay',
  'getHours',
  'getMinutes',
  'getSeconds',
  'getMilliseconds',
  'getTimezoneOffset',
  'toISOString',
  'setFullYear',
  'setMonth',
  'setDate',
  'setHours',
  'setMinutes',
  'setSeconds',
  'setTime',
  'format',
]);
const ARITHMETIC = new Set(['-', '*', '/', '%']);
const RELATIONAL = new Set(['<', '<=', '>', '>=']);
const EQUALITY = new Set(['==', '===', '!=', '!==']);

type AnyNode = Node & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- ESTree nodes, read by their shape

/** A member chain: its root identifier and the names after it (undefined for a computed name that is not a literal). */
interface Chain {
  root: string;
  segments: Array<string | undefined>;
  /** Positions of the segments' nodes, for a computed literal index (list access). */
  indexed: boolean[];
  node: AnyNode;
}

/** Analyses one script or expression; `kind` as for the ES5 check (conditions and defaults are expressions). */
export function analyzeScript(text: string, kind = 'server'): ScriptAnalysis {
  const out: ScriptAnalysis = { analysed: false, paths: [], creates: [], services: [], dynamicServices: false, serviceResults: {}, errorCodes: [], dynamicErrorCodes: false, system: [], unmocked: [], notes: [] };
  if (text.trim() === '') {
    out.analysed = true;
    return out;
  }
  let root: Node;
  const options = { ecmaVersion: 5 as const, sourceType: 'script' as const, locations: true };
  try {
    if (EXPRESSION_KINDS.has(kind)) {
      root = parseOneExpression(text, options, kind === 'default');
    } else {
      root = parse(text, options);
    }
  } catch (err) {
    const e = err as { message?: string };
    out.notes.push(`not analysed: the text is not strict ES5 or does not parse (${(e.message ?? String(err)).replace(/\s*\(\d+:\d+\)$/, '')}); run tw-mock check --es5.`);
    return out;
  }
  new Analyzer(out).run(root as AnyNode);
  out.analysed = true;
  return out;
}

class Analyzer {
  private readonly uses = new Map<string, PathUse>();
  private readonly written = new Set<string>();
  /** Identifiers that hold a service's result: name -> service. */
  private readonly results = new Map<string, string>();

  constructor(private readonly out: ScriptAnalysis) {}

  run(root: AnyNode): void {
    this.visit(root, undefined);
    this.out.paths = [...this.uses.values()].sort((a, b) => a.line - b.line || a.column - b.column);
  }

  // --- recording ------------------------------------------------------------

  private use(path: string, namespace: PathUse['namespace'], access: 'read' | 'write' | 'dynamic', node: AnyNode): PathUse | undefined {
    const at = { line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1 };
    if (access === 'write') {
      this.written.add(path);
      const existing = this.uses.get(path);
      if (existing) {
        existing.written = true;
        return existing;
      }
      const u: PathUse = { path, namespace, access: 'write', written: true, ...at, hints: [], literals: [] };
      this.uses.set(path, u);
      return u;
    }
    const existing = this.uses.get(path);
    if (existing) return existing;
    // A read of what the script wrote before (the path or a part of it) is not a read of its input.
    if (access === 'read' && this.coveredByWrite(path)) return undefined;
    const u: PathUse = { path, namespace, access, written: false, ...at, hints: [], literals: [] };
    this.uses.set(path, u);
    return u;
  }

  private coveredByWrite(path: string): boolean {
    const parts = path.split('.');
    for (let n = parts.length; n >= 3; n--) if (this.written.has(parts.slice(0, n).join('.'))) return true;
    return false;
  }

  private hint(path: string | undefined, hint: PathHint): void {
    if (path === undefined) return;
    const u = this.uses.get(path);
    if (u && !u.hints.includes(hint)) u.hints.push(hint);
  }

  private literal(path: string | undefined, value: string | number | boolean | null): void {
    if (path === undefined) return;
    const u = this.uses.get(path);
    if (u && !u.literals.some((l) => l === value)) u.literals.push(value);
  }

  private unmocked(api: string, node: AnyNode): void {
    if (this.out.unmocked.some((u) => u.api === api)) return;
    this.out.unmocked.push({ api, line: node.loc?.start.line ?? 1, column: (node.loc?.start.column ?? 0) + 1 });
  }

  private once(list: string[], value: string): void {
    if (!list.includes(value)) list.push(value);
  }

  // --- the tree ---------------------------------------------------------------

  /** Visits a node; returns the tw path it stands for when it is a tw.local/epv/env chain (for hints). */
  private visit(node: AnyNode | null | undefined, parent: AnyNode | undefined): string | undefined {
    if (!node || typeof node.type !== 'string') return undefined;
    switch (node.type) {
      case 'MemberExpression':
      case 'Identifier':
        return this.chain(node, 'read');
      case 'AssignmentExpression': {
        const left = node.left as AnyNode;
        if (left.type === 'MemberExpression' || left.type === 'Identifier') {
          const compound = node.operator !== '=';
          if (compound) {
            const p = this.chain(left, 'read');
            this.arithmeticHint(node.operator.slice(0, -1), p, node.right);
          } else {
            this.chain(left, 'prefix');
          }
          const right = this.visit(node.right, node);
          if (left.type === 'Identifier' && node.operator === '=') this.trackResult(left.name, node.right);
          this.chain(left, 'write');
          void right;
        } else {
          this.visit(left, node);
          this.visit(node.right, node);
        }
        return undefined;
      }
      case 'UpdateExpression': {
        const p = this.chain(node.argument, 'read');
        this.hint(p, 'number');
        this.chain(node.argument, 'write');
        return undefined;
      }
      case 'VariableDeclarator': {
        this.visit(node.init, node);
        if (node.id?.type === 'Identifier' && node.init) this.trackResult(node.id.name, node.init);
        return undefined;
      }
      case 'CallExpression':
        return this.call(node);
      case 'NewExpression':
        return this.newExpression(node);
      case 'BinaryExpression': {
        const left = this.visit(node.left, node);
        const right = this.visit(node.right, node);
        this.binaryHints(node, left, right);
        return undefined;
      }
      case 'LogicalExpression': {
        this.hint(this.visit(node.left, node), 'boolean');
        this.hint(this.visit(node.right, node), 'boolean');
        return undefined;
      }
      case 'UnaryExpression': {
        const p = this.visit(node.argument, node);
        if (node.operator === '!') this.hint(p, 'boolean');
        if (node.operator === '-' || node.operator === '+') this.hint(p, 'number');
        return undefined;
      }
      case 'IfStatement':
      case 'WhileStatement':
      case 'DoWhileStatement':
      case 'ConditionalExpression': {
        // The test first (evaluation order), then the rest.
        this.hint(this.visit(node.test, node), 'boolean');
        for (const key of ['consequent', 'alternate', 'body']) this.visitAny(node[key], node);
        return undefined;
      }
      case 'ForStatement': {
        this.visitAny(node.init, node);
        this.hint(this.visit(node.test, node), 'boolean');
        this.visitAny(node.body, node);
        this.visitAny(node.update, node);
        return undefined;
      }
      case 'ForInStatement': {
        this.visit(node.right, node);
        this.visitAny(node.left, node);
        this.visitAny(node.body, node);
        return undefined;
      }
      case 'Property':
        // Keys of object literals are names, not variables.
        if (node.computed) this.visit(node.key, node);
        this.visit(node.value, node);
        return undefined;
      default:
        for (const [key, child] of Object.entries(node)) {
          if (key === 'loc' || key === 'type' || key === 'start' || key === 'end') continue;
          this.visitAny(child, node);
        }
        void parent;
        return undefined;
    }
  }

  private visitAny(value: unknown, parent: AnyNode): void {
    if (Array.isArray(value)) for (const v of value) this.visitAny(v, parent);
    else if (value && typeof value === 'object' && typeof (value as AnyNode).type === 'string') this.visit(value as AnyNode, parent);
  }

  /** The chain of member accesses a node stands for (undefined when it is not one). */
  private chainOf(node: AnyNode): Chain | undefined {
    const segments: Array<string | undefined> = [];
    const indexed: boolean[] = [];
    let at = node;
    while (at.type === 'MemberExpression') {
      if (!at.computed) {
        segments.unshift(at.property.name as string);
        indexed.unshift(false);
      } else if (at.property.type === 'Literal' && (typeof at.property.value === 'string' || typeof at.property.value === 'number')) {
        segments.unshift(String(at.property.value));
        indexed.unshift(typeof at.property.value === 'number');
      } else {
        // A computed name: visit it, it is an expression of its own.
        this.visit(at.property, at);
        segments.unshift(undefined);
        indexed.unshift(false);
      }
      at = at.object;
    }
    if (at.type !== 'Identifier') {
      // e.g. a call's result: f().x — visit the object; a service's result is noted.
      this.visit(at, node);
      const service = this.serviceCallName(at);
      if (service !== undefined) this.resultRead(service, segments);
      return undefined;
    }
    return { root: at.name as string, segments, indexed, node };
  }

  /**
   * A member chain or an identifier: records the tw path it uses.
   * mode read: a read; prefix: the left side of = (the parts before the last
   * name are read); write: the left side's write. Returns the path.
   */
  private chain(node: AnyNode, mode: 'read' | 'prefix' | 'write'): string | undefined {
    const c = this.chainOf(node);
    if (!c) return undefined;
    if (c.root === 'tw') return this.twChain(c, mode);
    if (c.root === 'Packages' || c.root === 'java') {
      if (mode !== 'write') this.unmocked(`${c.root}.*`, node);
      return undefined;
    }
    if (c.root === 'XML' || c.root === 'XMLList') {
      if (mode !== 'write') this.unmocked('E4X', node);
      return undefined;
    }
    const service = this.results.get(c.root);
    if (service !== undefined && mode === 'read') this.resultRead(service, c.segments);
    return undefined;
  }

  private twChain(c: Chain, mode: 'read' | 'prefix' | 'write'): string | undefined {
    const [ns, ...rest] = c.segments;
    if (ns === undefined) {
      if (mode !== 'write') this.use('tw', 'local', 'dynamic', c.node);
      return undefined;
    }
    if (ns === 'local' || ns === 'epv' || ns === 'env') {
      const depth = ns === 'local' ? 1 : ns === 'env' ? (rest[0] === 'toolkit' ? 3 : 1) : rest[0] === 'toolkit' ? 4 : 2;
      // The path: up to the first computed name or list index.
      const names: string[] = [];
      let dynamic = false;
      let indexed = false;
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === undefined) {
          dynamic = names.length < depth;
          indexed = !dynamic;
          break;
        }
        if (c.indexed[i + 1]) {
          indexed = true;
          break;
        }
        names.push(rest[i] as string);
      }
      if (names.length < depth) {
        if (mode !== 'write' || dynamic) this.use(['tw', ns, ...names].join('.'), ns, 'dynamic', c.node);
        return undefined;
      }
      // EPVs and environment variables: the variable, not what is read of its value.
      if (ns !== 'local' && names.length > depth) {
        names.length = depth;
        indexed = false;
      }
      // list.listLength and .length: the list (or the text) is what is used.
      let length: string | undefined;
      if (ns === 'local' && names.length > depth && (names[names.length - 1] === 'listLength' || names[names.length - 1] === 'length') && (names.length === rest.length || indexed)) {
        length = names.pop();
        indexed = false;
      }
      const path = ['tw', ns, ...names].join('.');
      if (length !== undefined) {
        // listLength = n writes the list (the left side's prefix is not a read of it); reading it reads the list.
        if (mode === 'write') this.use(path, ns, 'write', c.node);
        else if (mode === 'read') this.use(path, ns, 'read', c.node);
        this.hint(path, length === 'listLength' ? 'list' : 'string');
        return path;
      }
      const full = names.length === rest.length || ns !== 'local';
      if (mode === 'prefix') {
        // a.b.c = …: a.b is read (to set c on it), unless the whole path is written.
        if (!full) this.use(path, ns, 'read', c.node);
        else if (names.length > depth) this.use(['tw', ns, ...names.slice(0, -1)].join('.'), ns, 'read', c.node);
        return path;
      }
      if (mode === 'write') {
        if (full) this.use(path, ns, 'write', c.node);
        else if (indexed) {
          // list[i] = …: the list is written.
          this.use(path, ns, 'write', c.node);
          this.hint(path, 'list');
        }
        return path;
      }
      this.use(path, ns, 'read', c.node);
      if (indexed) this.hint(path, 'list');
      return path;
    }
    if (ns === 'system') {
      const names: string[] = [];
      for (const s of rest) {
        if (s === undefined) break;
        names.push(s);
      }
      if (mode === 'read' && names.length > 0 && !SERVICE_CALLS.has(names[0]) && names[0] !== 'throwError') this.once(this.out.system, ['tw', 'system', ...names].join('.'));
      return undefined;
    }
    return undefined;
  }

  /** A path below a service's result (methods dropped). */
  private resultRead(service: string, segments: Array<string | undefined>): void {
    const names: string[] = [];
    for (const s of segments) {
      if (s === undefined) break;
      names.push(s);
    }
    if (names.length === 0) return;
    const list = (this.out.serviceResults[service] ??= []);
    // Keep the longest paths only: ["a", "b"] covers ["a"].
    if (list.some((p) => p.length >= names.length && names.every((n, i) => p[i] === n))) return;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].length < names.length && list[i].every((n, j) => names[j] === n)) list.splice(i, 1);
    list.push(names);
  }

  /** `name = <executeServiceByName("X", …)>`: the identifier holds X's result from here on. */
  private trackResult(name: string, init: AnyNode): void {
    const service = this.serviceCallName(init);
    if (service !== undefined) this.results.set(name, service);
    else this.results.delete(name);
  }

  /** The literal service name of tw.system.executeServiceByName("X", …), if init is one. */
  private serviceCallName(node: AnyNode): string | undefined {
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return undefined;
    const callee = node.callee as AnyNode;
    if (callee.computed || callee.property.name !== 'executeServiceByName') return undefined;
    const obj = callee.object as AnyNode;
    if (obj.type !== 'MemberExpression' || obj.computed || obj.property.name !== 'system' || obj.object.type !== 'Identifier' || obj.object.name !== 'tw') return undefined;
    const first = node.arguments[0] as AnyNode | undefined;
    return first?.type === 'Literal' && typeof first.value === 'string' ? first.value : undefined;
  }

  private call(node: AnyNode): string | undefined {
    const callee = node.callee as AnyNode;
    if (callee.type === 'MemberExpression' && !callee.computed) {
      const method = callee.property.name as string;
      const objectChain = this.peekChain(callee.object);
      // tw.system.<function>(…)
      if (objectChain?.root === 'tw' && objectChain.segments.length === 1 && objectChain.segments[0] === 'system') {
        this.systemCall(method, node);
        for (const a of node.arguments) this.visit(a, node);
        return undefined;
      }
      if (objectChain?.root === 'tw' && objectChain.segments[0] === 'system') {
        // tw.system.<x>.<method>(): a function a test file cannot give.
        this.unmocked(`tw.system.${objectChain.segments.slice(1).join('.')}.${method}()`, node);
        for (const a of node.arguments) this.visit(a, node);
        return undefined;
      }
      // A method on a tw path: the object is read (a list method writes it).
      if (COACH_SELECTION.has(method)) this.unmocked(`coach selection (${method})`, callee.property);
      if (LIST_WRITES.has(method)) {
        // The arguments are evaluated before the list changes, but the list must exist first: it is read, then written.
        const p = this.chain(callee.object, 'read');
        this.hint(p, 'list');
        for (const a of node.arguments) this.visit(a, node);
        if (p !== undefined) this.chain(callee.object, 'write');
        return undefined;
      }
      const p = this.chain(callee.object, 'read');
      if (LIST_READS.has(method) || COACH_SELECTION.has(method)) this.hint(p, 'list');
      else if (STRING_METHODS.has(method)) this.hint(p, 'string');
      else if (DATE_METHODS.has(method)) this.hint(p, 'date');
      for (const a of node.arguments) this.visit(a, node);
      // f().x on a service call: tw.system.executeServiceByName("X", …).customer
      return undefined;
    }
    if (callee.type === 'Identifier' && (callee.name === 'XML' || callee.name === 'XMLList')) this.unmocked('E4X', callee);
    else this.visit(callee, node);
    for (const a of node.arguments) this.visit(a, node);
    return undefined;
  }

  /** The chain of a node without visiting anything (for a callee's object). */
  private peekChain(node: AnyNode): { root: string; segments: string[] } | undefined {
    const segments: string[] = [];
    let at = node;
    while (at.type === 'MemberExpression') {
      if (at.computed) return undefined;
      segments.unshift(at.property.name as string);
      at = at.object;
    }
    return at.type === 'Identifier' ? { root: at.name as string, segments } : undefined;
  }

  private systemCall(method: string, node: AnyNode): void {
    const first = node.arguments[0] as AnyNode | undefined;
    const literal = first?.type === 'Literal' && (typeof first.value === 'string' || typeof first.value === 'number') ? String(first.value) : undefined;
    if (method === 'executeServiceByName') {
      if (literal !== undefined && typeof first?.value === 'string') this.once(this.out.services, literal);
      else this.out.dynamicServices = true;
      return;
    }
    if (method === 'throwError') {
      if (literal !== undefined) this.once(this.out.errorCodes, literal);
      else this.out.dynamicErrorCodes = true;
      return;
    }
    if (SERVICE_CALLS.has(method)) {
      this.unmocked(`tw.system.${method}() (a test file stubs executeServiceByName only)`, node);
      return;
    }
    this.unmocked(`tw.system.${method}()`, node);
  }

  private newExpression(node: AnyNode): string | undefined {
    const callee = node.callee as AnyNode;
    const c = this.peekChain(callee);
    if (c?.root === 'tw' && c.segments[0] === 'object' && c.segments.length >= 2) {
      this.once(this.out.creates, c.segments.slice(1).join('.'));
    } else if (c && (c.root === 'XML' || c.root === 'XMLList')) {
      this.unmocked('E4X', callee);
    } else if (c && (c.root === 'Packages' || c.root === 'java')) {
      this.unmocked(`${c.root}.*`, callee);
    } else {
      this.visit(callee, node);
    }
    for (const a of node.arguments) this.visit(a, node);
    return undefined;
  }

  private arithmeticHint(operator: string, path: string | undefined, other: AnyNode): void {
    if (ARITHMETIC.has(operator)) this.hint(path, 'number');
    if (operator === '+' && other.type === 'Literal') this.hint(path, typeof other.value === 'string' ? 'string' : typeof other.value === 'number' ? 'number' : 'string');
  }

  private binaryHints(node: AnyNode, left: string | undefined, right: string | undefined): void {
    const op = node.operator as string;
    const l = node.left as AnyNode;
    const r = node.right as AnyNode;
    if (ARITHMETIC.has(op)) {
      this.hint(left, 'number');
      this.hint(right, 'number');
    }
    if (op === '+') {
      if (r.type === 'Literal') this.hint(left, typeof r.value === 'number' ? 'number' : 'string');
      if (l.type === 'Literal') this.hint(right, typeof l.value === 'number' ? 'number' : 'string');
    }
    const lit = (n: AnyNode): { ok: boolean; value: string | number | boolean | null } =>
      n.type === 'Literal' && (n.value === null || ['string', 'number', 'boolean'].includes(typeof n.value))
        ? { ok: true, value: n.value as string | number | boolean | null }
        : n.type === 'UnaryExpression' && n.operator === '-' && n.argument.type === 'Literal' && typeof n.argument.value === 'number'
          ? { ok: true, value: -n.argument.value }
          : { ok: false, value: null };
    if (RELATIONAL.has(op) || EQUALITY.has(op)) {
      for (const [path, other] of [
        [left, r],
        [right, l],
      ] as const) {
        const v = lit(other);
        if (!v.ok) continue;
        this.literal(path, v.value);
        if (typeof v.value === 'number') this.hint(path, 'number');
        else if (typeof v.value === 'string') this.hint(path, 'string');
        else if (typeof v.value === 'boolean') this.hint(path, 'boolean');
      }
      if (RELATIONAL.has(op)) {
        if (r.type !== 'Literal') this.hint(left, 'number');
        if (l.type !== 'Literal') this.hint(right, 'number');
      }
    }
  }
}

/** One expression; for a default, statements whose last value is the default are a program (see vm.ts CompileMode). */
function parseOneExpression(text: string, options: { ecmaVersion: 5; sourceType: 'script'; locations: boolean }, isDefault: boolean): Node {
  try {
    const node = parseExpressionAt(text, 0, options);
    const rest = text.slice(node.end).replace(/(\s+|;|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/)/g, '');
    if (rest !== '') throw Object.assign(new SyntaxError('Unexpected text after the expression'), { loc: undefined });
    return node;
  } catch (err) {
    if (!isDefault) throw err;
    return parse(text, options);
  }
}
