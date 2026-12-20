// tw-mock: runs the server-side JavaScript of a BAW export in Node with a
// mock `tw`. See README.md and docs/design.md.
//
// node:vm is not a security boundary: run only exports you trust.

export {
  loadTwx,
  ENVIRONMENT_TYPES,
  TwMockApp,
  TwMockService,
  TwMockProcess,
  TwMockScript,
  TwMockAssignments,
  TwMockGateway,
  type LoadOptions,
  type AppTwOptions,
  type TwMockAssignment,
  type AssignmentResult,
  type AssignmentsRunResult,
} from './app';
export { createTw, twWarnings, DEFAULT_TIMEOUT_MS, type Tw, type TwOptions } from './tw';
export { runScript, evaluate, type LogEntry, type RunResult, type RunOptions } from './vm';
export type { GatewayDecision, FlowTest } from './gateway';
export { createList, isTwList, type TwList } from './list';
export { TwMap, SYSTEM_TYPE_NAMES, typeOfObject } from './objects';
export { DEFAULT_SYSTEM } from './system';
export type { TwMockRef } from './identity';
export { TwMockError, TwMockNotMockedError, TwMockLookupError, TwMockScriptError, TwMockBpmError, type TwMockCandidate, type TwMockScriptSource } from './errors';
