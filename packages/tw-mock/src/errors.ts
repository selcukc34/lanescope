// The errors tw-mock throws. Every one is a TwMockError; the message names
// the object, the node and what to do about it.

/** Base class of every error tw-mock throws. */
export class TwMockError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TwMockError';
  }
}

/** Something a script used that tw-mock does not stand in for (a tw.system path not passed, a list method, Java, E4X). */
export class TwMockNotMockedError extends TwMockError {
  constructor(message: string) {
    super(message);
    this.name = 'TwMockNotMockedError';
  }
}

/** One object or node a name and id could stand for. */
export interface TwMockCandidate {
  id: string;
  name: string;
}

/** An object or node that cannot be found, or that a name alone does not single out. */
export class TwMockLookupError extends TwMockError {
  /** The objects or nodes that share the name (ambiguous), or the closest names (not found). */
  readonly candidates: readonly TwMockCandidate[];

  constructor(message: string, candidates: readonly TwMockCandidate[] = []) {
    super(message);
    this.name = 'TwMockLookupError';
    this.candidates = candidates;
  }
}

/** Where a piece of JavaScript comes from: the vm file name is "<object>/<node>/<kind>". */
export interface TwMockScriptSource {
  /** The service or BPD (or the name given to runScript). */
  object: string;
  /** The node, the variable whose default it is, or the gateway. */
  node: string;
  /** server, preAssignment, postAssignment, preAssignment[2], default, flowCondition(<flow>), ... */
  kind: string;
  /** A flow condition: its text, named in errors. */
  condition?: string;
}

/**
 * The BPM error a script raised with tw.system.throwError(code, message):
 * what a test expects for an input ("this input throws error code X"). It
 * is not a TwMockError (nothing went wrong in tw-mock) and not a
 * TwMockScriptError (the script did what it was written to do). Routing it
 * to an error end event or an error boundary is for flow runs (v2).
 */
export class TwMockBpmError extends Error {
  /** The error code passed to throwError. */
  readonly code: string;
  /** The message passed to throwError, if any. */
  readonly errorMessage: string | undefined;
  /** Where it was thrown: set when it leaves a script, a default value or a condition. */
  object: string | undefined;
  node: string | undefined;
  kind: string | undefined;

  constructor(code: string, errorMessage?: string) {
    super(`BPM error ${code}${errorMessage !== undefined ? `: ${errorMessage}` : ''}`);
    this.name = 'TwMockBpmError';
    this.code = code;
    this.errorMessage = errorMessage;
    this.object = undefined;
    this.node = undefined;
    this.kind = undefined;
  }
}

/** A script, a default value or a condition that did not compile, threw or timed out. */
export class TwMockScriptError extends TwMockError {
  readonly object: string;
  readonly node: string;
  readonly kind: string;
  /** "<object>/<node>/<kind>", the file name the script ran under. */
  readonly filename: string;
  /** Line in the script text (from 1), when the error names one. */
  readonly line: number | undefined;
  /** The message of the error the script raised. */
  readonly originalMessage: string;
  /** A flow condition: its text as written. */
  readonly condition: string | undefined;

  constructor(source: TwMockScriptSource, filename: string, line: number | undefined, originalMessage: string, cause: unknown, condition?: string) {
    super(`${filename}${line !== undefined ? `:${line}` : ''}: ${originalMessage}${condition !== undefined ? ` (condition: ${JSON.stringify(condition)})` : ''}`, { cause });
    this.condition = condition;
    this.name = 'TwMockScriptError';
    this.object = source.object;
    this.node = source.node;
    this.kind = source.kind;
    this.filename = filename;
    this.line = line;
    this.originalMessage = originalMessage;
  }
}
