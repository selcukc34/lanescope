// Checks over the scripts of an export: strict ES5 (es5.ts) and lint
// (lint.ts: mistakes that run but do not do what the script means). Empty
// server scripts are listed apart: a note, not a problem.

import { checkEs5, LINE_BREAK, type Es5Finding } from './es5';
import { isGeneratedDefault } from './generated';
import { analyzeScript } from './analyze';
import { lintScript, type LintTypes } from './lint';
import type { EmptyScript, ScriptEntry } from './scripts';

export interface CheckOptions {
  /** Check every script against strict ES5 (BAW's Rhino engine). */
  es5?: boolean;
  /** Lint every script (a TWList member on a JavaScript array, ...). */
  lint?: boolean;
  /** Also check client-side scripts (they run in the browser, not in Rhino). Default false. */
  includeClientSide?: boolean;
  /** Also check the scripts of the packed toolkits. Default false. */
  includeToolkits?: boolean;
}

/**
 * The tw.local names an object declares (inputs, outputs, private
 * variables), by scope and object id; undefined for an object whose
 * variables twx-kit does not read (no undeclared-local check there).
 */
export type DeclaredNames = (scope: string, objectId: string) => ReadonlySet<string> | undefined;

/** The types lint looks up for an object (its tw.local variables, business objects); undefined: not known. */
export type LintTypesOf = (scope: string, objectId: string) => LintTypes | undefined;

/** A script entry checked only for undeclared names (a call's input or output mapping): not counted as a script. */
export interface MappingEntry extends ScriptEntry {
  mappingOnly: true;
}

/** The lint rule for a tw.local name the object does not declare. */
export const UNDECLARED_LOCAL = 'undeclared-local';

/** Findings of undeclared-local in one script part: each name once, at its first use. */
export function undeclaredFindings(text: string, checkKind: string, declared: ReadonlySet<string>, what: string): Es5Finding[] {
  const out: Es5Finding[] = [];
  const seen = new Set<string>();
  for (const p of analyzeScript(text, checkKind).paths) {
    if (p.namespace !== 'local') continue;
    const name = p.path.split('.')[2];
    if (name === undefined || declared.has(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({
      line: p.line,
      column: p.column,
      feature: UNDECLARED_LOCAL,
      message: `tw.local.${name} is ${p.written && p.access === 'write' ? 'written' : 'read'} but not declared in ${what}: on BAW this stops the script (UndeclaredVariableRuntimeException)`,
    });
  }
  return out;
}

/** A finding, with where it is. JSON holds no script text. */
export interface CheckProblem extends Es5Finding {
  /** The check that found it. */
  check: 'es5' | 'lint';
  scope: string;
  objectKind: 'service' | 'bpd';
  objectName: string;
  objectId: string;
  holder: string;
  holderId: string;
  holderKind: ScriptEntry['holderKind'];
  kind: string;
  /** The part of an assignment list ("[2] value"). */
  part?: string;
  clientSide: boolean;
}

export interface CheckResult {
  /** Scripts checked (an assignment list counts once). */
  checked: number;
  /** Scripts with at least one problem. */
  withProblems: number;
  problems: CheckProblem[];
  /** Server script tasks with no script: not checked, not a problem. */
  empty: EmptyScript[];
  /** Objects with scripts whose signature twx-kit does not read (no input, output or private variable): tw-mock test does not check their tw.local names. A note. */
  unsigned: Array<{ scope: string; objectKind: 'service' | 'bpd'; objectName: string; objectId: string }>;
}

const SOURCE_LINE = Symbol('tw-mock.check.sourceLine');

/** The line of the script a problem is on, for a terminal (not part of the JSON). */
export function sourceLineOf(problem: CheckProblem): string | undefined {
  return (problem as { [SOURCE_LINE]?: string })[SOURCE_LINE];
}

/**
 * Checks the given scripts (client-side ones only with includeClientSide);
 * `empty`: the empty script tasks, listed in the result; `typesOf`: the types
 * lint looks up (an array given to a typed list is a list on BAW).
 */
export function checkScripts(entries: readonly ScriptEntry[], options: CheckOptions, empty: readonly EmptyScript[] = [], declaredOf?: DeclaredNames, typesOf?: LintTypesOf): CheckResult {
  const problems: CheckProblem[] = [];
  let checked = 0;
  let withProblems = 0;
  for (const entry of entries) {
    if (entry.clientSide && !options.includeClientSide) continue;
    // BAW's generated autoObject default (generated.ts) is not a person's script: run, not checked.
    if (entry.kind === 'default' && entry.parts.every((p) => isGeneratedDefault(p.text))) continue;
    const mappingOnly = (entry as Partial<MappingEntry>).mappingOnly === true;
    if (!mappingOnly) checked++;
    const declared = options.lint ? declaredOf?.(entry.scope, entry.objectId) : undefined;
    const types = options.lint ? typesOf?.(entry.scope, entry.objectId) : undefined;
    const what = `${entry.objectKind === 'bpd' ? 'process' : 'service'} ${JSON.stringify(entry.objectName)}`;
    let found = false;
    for (const part of entry.parts) {
      const findings = [
        ...(options.es5 && !mappingOnly ? checkEs5(part.text, { kind: part.checkKind }).map((f) => ({ ...f, check: 'es5' as const })) : []),
        ...(options.lint && !mappingOnly ? lintScript(part.text, { kind: part.checkKind, types }).map((f) => ({ ...f, check: 'lint' as const })) : []),
        ...(declared ? undeclaredFindings(part.text, part.checkKind, declared, what).map((f) => ({ ...f, check: 'lint' as const })) : []),
      ].sort((a, b) => a.line - b.line || a.column - b.column);
      for (const finding of findings) {
        found = true;
        const problem: CheckProblem = {
          scope: entry.scope,
          objectKind: entry.objectKind,
          objectName: entry.objectName,
          objectId: entry.objectId,
          holder: entry.holder,
          holderId: entry.holderId,
          holderKind: entry.holderKind,
          kind: entry.kind,
          ...(part.label !== undefined ? { part: part.label } : {}),
          clientSide: entry.clientSide,
          ...finding,
        };
        Object.defineProperty(problem, SOURCE_LINE, { value: part.text.split(LINE_BREAK)[finding.line - 1] ?? '', enumerable: false });
        problems.push(problem);
      }
    }
    if (found) withProblems++;
  }
  return { checked, withProblems, problems, empty: [...empty], unsigned: [] };
}
