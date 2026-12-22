// Which syntax BAW's Rhino accepts, by BAW version, as the syntax probes
// measured it (compiled with new Function inside a server script).
// golden.test.ts checks this table against every golden file, and that
// tw-mock's strict ES5 check flags every feature beyond ES5, accepted or not.
// docs/design.md ("Strict ES5") shows the same table.

/** Syntax probe id -> compiles on that BAW version. */
export const RHINO_SYNTAX: Readonly<Record<string, Readonly<Record<string, boolean>>>> = {
  '23.0.2': {
    'es-let-const': false,
    'es-const-assign': true,
    'es-let-loop-closure': false,
    'es-arrow-function': true,
    'es-template-literal': true,
    'es-tagged-template': true,
    'es-class': false,
    'es-destructuring-object': false,
    'es-destructuring-array': true,
    'es-default-value': false,
    'es-rest': false,
    'es-spread-call': false,
    'es-spread-array': false,
    'es-for-of': false,
    'es-shorthand-property': false,
    'es-shorthand-method': true,
    'es-computed-property': false,
    'es-optional-chaining': false,
    'es-nullish-coalescing': false,
    'es-logical-assignment': false,
    'es-exponent': false,
    'es-generator': false,
    'es-async-function': false,
    'es-regexp-sticky': false,
    'es-regexp-unicode': false,
    'es-numeric-literal': false,
    'es-bigint': false,
    'es-optional-catch-binding': false,
    'es-trailing-comma-call': true,
    'es-new-target': false,
    'es5-trailing-comma-literal': true,
    'es5-getter': true,
    'es5-reserved-property': true,
    'rhino-for-each': true,
    'rhino-e4x': true,
    'rhino-expression-closure': false,
  },
};

/** Measured semantics that differ although both compile (not a syntax question). */
export const RHINO_SYNTAX_NOTES: Readonly<Record<string, string>> = {
  'es-const-assign': 'const compiles on Rhino, but assigning to it is silently ignored (V8: TypeError).',
};

/** A syntax probe id. */
export function isSyntaxProbe(id: string): boolean {
  return /^(es|es5|rhino)-/.test(id);
}
