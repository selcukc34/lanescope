// Checks over the scripts of an export. One check so far: strict ES5 (es5.ts).

import { checkEs5, LINE_BREAK, type Es5Finding } from './es5';
import type { ScriptEntry } from './scripts';

export interface CheckOptions {
  /** Check every script against strict ES5 (BAW's Rhino engine). The only check so far; required. */
  es5: boolean;
  /** Also check client-side scripts (they run in the browser, not in Rhino). Default false. */
  includeClientSide?: boolean;
  /** Also check the scripts of the packed toolkits. Default false. */
  includeToolkits?: boolean;
}

/** A finding, with where it is. JSON holds no script text. */
export interface CheckProblem extends Es5Finding {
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
}

const SOURCE_LINE = Symbol('tw-mock.check.sourceLine');

/** The line of the script a problem is on, for a terminal (not part of the JSON). */
export function sourceLineOf(problem: CheckProblem): string | undefined {
  return (problem as { [SOURCE_LINE]?: string })[SOURCE_LINE];
}

/** Checks the given scripts (client-side ones only with includeClientSide). */
export function checkScripts(entries: readonly ScriptEntry[], options: CheckOptions): CheckResult {
  const problems: CheckProblem[] = [];
  let checked = 0;
  let withProblems = 0;
  for (const entry of entries) {
    if (entry.clientSide && !options.includeClientSide) continue;
    checked++;
    let found = false;
    for (const part of entry.parts) {
      for (const finding of checkEs5(part.text, { kind: part.checkKind })) {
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
  return { checked, withProblems, problems };
}
