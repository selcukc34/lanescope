// Strict ES5 check of a script or an expression, for BAW's Rhino engine.
//
// 1. Parse with acorn at ecmaVersion 5: it parses, nothing to report.
// 2. Else parse with the latest ecmaVersion and report every feature newer
//    than ES5 found in the tree (let/const, arrow functions, ...), one
//    finding per use. A failure the tree does not explain (e.g. a trailing
//    comma in a call) is reported with the ES5 parser's message.
// 3. Neither parses: one syntax error finding; Rhino's own extensions
//    (E4X XML literals, for each) and XML character references in the
//    text (&#13;: twx-kit decodes them, so one left is written escaped
//    twice, or the text did not come from an export) are named as such.
//
// Lines are counted as acorn and V8 count them: a line ends at LF, CR LF,
// a lone CR, U+2028 or U+2029 (twx-kit gives a CR BAW wrote as &#xD;).
//
// Conditions, default values, loop settings and BPD assignment targets and
// values are single expressions; everything else is a program. Which
// ES2015+ features the Rhino engine of a given BAW version accepts is an
// open question (docs/design.md): the check is strict ES5 by default.

import { parse, parseExpressionAt, type Node, type Options } from 'acorn';

/** Line ends as acorn counts them. */
export const LINE_BREAK = /\r\n?|\n|\u2028|\u2029/;

/** One problem found. Line from 1, column from 1. */
export interface Es5Finding {
  line: number;
  column: number;
  /** A short id: "arrow-function", "let-const", ..., "es5-syntax", "syntax-error". */
  feature: string;
  message: string;
}

/** Script kinds that hold a single expression (twx-kit TwxScriptKind and tw-mock's own). */
export const EXPRESSION_KINDS: ReadonlySet<string> = new Set([
  'flowCondition',
  'activityCondition',
  'loopCondition',
  'completionCondition',
  'loopMaximum',
  'loopInstances',
  'default',
  'assignmentTarget',
  'assignmentValue',
]);

export interface Es5Options {
  /** The script kind; expression kinds (EXPRESSION_KINDS) are parsed as one expression. */
  kind?: string;
  /** Overrides what the kind says. */
  mode?: 'program' | 'expression';
}

const RHINO = "BAW's Rhino engine (strict ES5)";

/** Readable names of the features, by id. */
export const ES5_FEATURES: Readonly<Record<string, string>> = {
  'let-const': 'let and const declarations are',
  'arrow-function': 'arrow functions are',
  'template-literal': 'template literals are',
  'tagged-template': 'tagged templates are',
  class: 'classes are',
  destructuring: 'destructuring is',
  'default-value': 'default parameter and destructuring values are',
  rest: 'rest parameters and elements are',
  spread: 'spread syntax is',
  'for-of': 'for...of loops are',
  'shorthand-property': 'shorthand properties are',
  'shorthand-method': 'shorthand methods are',
  'computed-property': 'computed property names are',
  'optional-chaining': 'optional chaining (?.) is',
  'nullish-coalescing': 'the nullish coalescing operator (??) is',
  'logical-assignment': 'logical assignment operators (&&=, ||=, ??=) are',
  exponent: 'the exponent operator (**) is',
  'async-function': 'async functions are',
  await: 'await is',
  generator: 'generators are',
  'regexp-flags': 'regular expression flags other than g, i and m are',
  bigint: 'BigInt literals are',
  'numeric-literal': 'binary, octal (0o) and separated numeric literals are',
  'new-target': 'new.target is',
  'dynamic-import': 'import() is',
  'optional-catch-binding': 'catch without a binding is',
  'import-meta': 'import.meta is',
};

/**
 * Features beyond ES5 that the Rhino of a BAW version compiles, as the golden
 * tests measured (test/golden/rhinoSyntax.ts). Only a hint in the message: the
 * check stays strict ES5, since other versions are not measured. A
 * `--baw <version>` profile that allows them is a later step (docs/design.md).
 */
export const RHINO_ACCEPTS: Readonly<Record<string, readonly string[]>> = {
  '23.0.2': ['arrow-function', 'template-literal', 'tagged-template', 'shorthand-method', 'array-destructuring', 'const', 'for-each', 'e4x'],
};

/** The measured BAW versions whose Rhino accepts a feature (its id, or array-destructuring / const). */
function acceptedBy(feature: string): string[] {
  return Object.entries(RHINO_ACCEPTS)
    .filter(([, features]) => features.includes(feature))
    .map(([version]) => version);
}

function message(feature: string, accepted = feature): string {
  const versions = acceptedBy(accepted);
  if (versions.length === 0) return `${ES5_FEATURES[feature]} not supported by ${RHINO}.`;
  const extra = accepted === 'const' ? '; assigning to a const is silently ignored there' : '';
  const what = accepted === 'const' ? 'const declarations are' : accepted === 'array-destructuring' ? 'array destructuring is' : ES5_FEATURES[feature];
  return `${what} not ES5: accepted by the Rhino of BAW ${versions.join(', ')} (measured${extra}), but not portable to other BAW versions (strict ES5).`;
}

type AnyNode = Node & Record<string, unknown> & { loc?: { start: { line: number; column: number } } };

/** Problems of `text` under strict ES5; empty when it is plain ES5. */
export function checkEs5(text: string, options: Es5Options = {}): Es5Finding[] {
  if (options.mode === undefined && options.kind === 'default') {
    // A default is one expression, or statements whose last value is the default (see vm.ts CompileMode).
    const expression = checkEs5(text, { mode: 'expression' });
    if (expression.length === 0) return expression;
    const program = checkEs5(text, { mode: 'program' });
    if (program.length === 0) return program;
    return program.every((f) => f.feature === 'syntax-error') ? expression : program;
  }
  const mode = options.mode ?? (options.kind !== undefined && EXPRESSION_KINDS.has(options.kind) ? 'expression' : 'program');
  const es5 = tryParse(text, mode, 5);
  if (es5.ok) return [];
  const latest = tryParse(text, mode, 'latest');
  if (!latest.ok) return [classify(text, latest.finding)];
  const found = features(latest.node);
  return found.length > 0 ? found : [{ ...es5.finding, feature: 'es5-syntax', message: `${es5.finding.message} (not valid ES5; ${RHINO}).` }];
}

/** ", accepted by the Rhino of BAW …" when measured. */
function rhinoHint(feature: string): string {
  const versions = acceptedBy(feature);
  return versions.length === 0 ? '' : ` (accepted by the Rhino of BAW ${versions.join(', ')}, but not portable)`;
}

/** A syntax error named after what causes it, when the line shows it. */
function classify(text: string, finding: Es5Finding): Es5Finding {
  const line = text.split(LINE_BREAK)[finding.line - 1] ?? '';
  if (/&#(\d+|x[0-9a-f]+);/i.test(line)) {
    return { ...finding, feature: 'xml-character-reference', message: `${finding.message.replace(/\.$/, '')}: the text holds an XML character reference (such as &#13;) as text: escaped twice in the export, or not read from one.` };
  }
  if (/\bfor\s+each\s*\(/.test(line)) {
    return { ...finding, feature: 'for-each', message: `for each (...) is a Rhino extension, not ES5; tw-mock cannot run it${rhinoHint('for-each')}.` };
  }
  if (/(^|[=(,:?]|return)\s*<[A-Za-z_][\w.:-]*[\s/>]/.test(line)) {
    return { ...finding, feature: 'e4x', message: `E4X XML literals are a Rhino extension, not ES5; tw-mock cannot run them${rhinoHint('e4x')}.` };
  }
  return finding;
}

type Parsed = { ok: true; node: Node } | { ok: false; finding: Es5Finding };

function tryParse(text: string, mode: 'program' | 'expression', ecmaVersion: Options['ecmaVersion']): Parsed {
  const options: Options = { ecmaVersion, sourceType: 'script', locations: true, allowHashBang: false };
  try {
    if (mode === 'program') return { ok: true, node: parse(text, options) };
    const node = parseExpressionAt(text, 0, options);
    const rest = afterExpression(text, node.end);
    if (rest !== undefined) return { ok: false, finding: { ...position(text, rest), feature: 'syntax-error', message: 'Unexpected text after the expression.' } };
    return { ok: true, node };
  } catch (err) {
    const e = err as { message?: string; loc?: { line: number; column: number } };
    const raw = (e.message ?? String(err)).replace(/\s*\(\d+:\d+\)$/, '');
    return { ok: false, finding: { line: e.loc?.line ?? 1, column: (e.loc?.column ?? 0) + 1, feature: 'syntax-error', message: `${raw}.` } };
  }
}

/** Where non-blank text starts after an expression (whitespace, semicolons and comments skipped); undefined when there is none. */
function afterExpression(text: string, from: number): number | undefined {
  let i = from;
  while (i < text.length) {
    const rest = text.slice(i);
    const skip = /^(\s+|;|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/)/.exec(rest);
    if (!skip) return i;
    i += skip[0].length;
  }
  return undefined;
}

function position(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split(LINE_BREAK);
  return { line: before.length, column: before[before.length - 1].length + 1 };
}

/** Every post-ES5 feature in the tree, in source order. */
function features(root: Node): Es5Finding[] {
  const out: Es5Finding[] = [];
  const add = (node: AnyNode, feature: string, accepted?: string) => {
    const at = node.loc?.start ?? { line: 1, column: 0 };
    out.push({ line: at.line, column: at.column + 1, feature, message: message(feature, accepted) });
  };
  const visit = (value: unknown, parent: AnyNode | undefined): void => {
    if (Array.isArray(value)) {
      for (const v of value) visit(v, parent);
      return;
    }
    if (!value || typeof value !== 'object' || typeof (value as { type?: unknown }).type !== 'string') return;
    const node = value as AnyNode;
    inspect(node, parent, add);
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc' || key === 'type' || key === 'start' || key === 'end') continue;
      visit(child, node);
    }
  };
  visit(root, undefined);
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

function inspect(node: AnyNode, parent: AnyNode | undefined, add: (node: AnyNode, feature: string, accepted?: string) => void): void {
  switch (node.type) {
    case 'VariableDeclaration':
      if (node.kind === 'let' || node.kind === 'const') add(node, 'let-const', node.kind === 'const' ? 'const' : 'let');
      break;
    case 'ArrowFunctionExpression':
      add(node, 'arrow-function');
      if (node.async) add(node, 'async-function');
      break;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
      // A method's FunctionExpression is reported on its Property.
      if (node.async && !(parent?.type === 'Property' && parent.method)) add(node, 'async-function');
      if (node.generator && !(parent?.type === 'Property' && parent.method)) add(node, 'generator');
      break;
    case 'TemplateLiteral':
      if (parent?.type !== 'TaggedTemplateExpression') add(node, 'template-literal');
      break;
    case 'TaggedTemplateExpression':
      add(node, 'tagged-template');
      break;
    case 'ClassDeclaration':
    case 'ClassExpression':
      add(node, 'class');
      break;
    case 'ObjectPattern':
    case 'ArrayPattern':
      add(node, 'destructuring', node.type === 'ArrayPattern' ? 'array-destructuring' : 'object-destructuring');
      break;
    case 'AssignmentPattern':
      add(node, 'default-value');
      break;
    case 'RestElement':
      add(node, 'rest');
      break;
    case 'SpreadElement':
      add(node, 'spread');
      break;
    case 'ForOfStatement':
      add(node, 'for-of');
      if (node.await) add(node, 'await');
      break;
    case 'Property':
      if (parent?.type === 'ObjectExpression') {
        if (node.shorthand) add(node, 'shorthand-property');
        if (node.method) {
          add(node, 'shorthand-method');
          const fn = node.value as AnyNode;
          if (fn.async) add(node, 'async-function');
          if (fn.generator) add(node, 'generator');
        }
        if (node.computed) add(node, 'computed-property');
      }
      break;
    case 'ChainExpression':
      add(node, 'optional-chaining');
      break;
    case 'LogicalExpression':
      if (node.operator === '??') add(node, 'nullish-coalescing');
      break;
    case 'AssignmentExpression':
      if (node.operator === '&&=' || node.operator === '||=' || node.operator === '??=') add(node, 'logical-assignment');
      if (node.operator === '**=') add(node, 'exponent');
      break;
    case 'BinaryExpression':
      if (node.operator === '**') add(node, 'exponent');
      break;
    case 'AwaitExpression':
      add(node, 'await');
      break;
    case 'Literal': {
      if (typeof node.bigint === 'string') add(node, 'bigint');
      const regex = node.regex as { flags: string } | undefined;
      if (regex && /[^gim]/.test(regex.flags)) add(node, 'regexp-flags');
      if (typeof node.value === 'number' && typeof node.raw === 'string' && /^0[bBoO]|_/.test(node.raw)) add(node, 'numeric-literal');
      break;
    }
    case 'MetaProperty': {
      const meta = node.meta as { name: string };
      add(node, meta.name === 'new' ? 'new-target' : 'import-meta');
      break;
    }
    case 'ImportExpression':
      add(node, 'dynamic-import');
      break;
    case 'CatchClause':
      if (node.param === null) add(node, 'optional-catch-binding');
      break;
    default:
      break;
  }
}
