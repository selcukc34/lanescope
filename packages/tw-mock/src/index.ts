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
  TwMockCall,
  type CallRunResult,
  type LoadOptions,
  type AppTwOptions,
  type TwMockAssignment,
  type AssignmentResult,
  type AssignmentsRunResult,
} from './app';
export { createTw, twWarnings, fixedDate, DEFAULT_TIMEOUT_MS, type Tw, type TwOptions } from './tw';
export { runScript, evaluate, type LogEntry, type RunResult, type RunOptions } from './vm';
export type { GatewayDecision, FlowTest } from './gateway';
export { createList, isTwList, type TwList } from './list';
export { TwMap, SYSTEM_TYPE_NAMES, typeOfObject } from './objects';
export { DEFAULT_SYSTEM } from './system';
export type { TwMockRef } from './identity';
export { TwMockError, TwMockNotMockedError, TwMockLookupError, TwMockScriptError, TwMockBpmError, TwMockFatalError, TwMockTypeMismatchError, BAW_ERRORS, type TwMockCandidate, type TwMockScriptSource } from './errors';
export { TwEpvVariable, isEpvVariable } from './epv';
export { asTwDate, isTwDate } from './twdate';
export { checkEs5, EXPRESSION_KINDS, ES5_FEATURES, RHINO_ACCEPTS, type Es5Finding, type Es5Options } from './es5';
export { sourceLineOf, type CheckOptions, type CheckProblem, type CheckResult } from './check';
export type { EmptyScript, ScriptEntry, ScriptPart } from './scripts';
export { lintScript, nativeListMessage, type LintFinding, type LintType, type LintTypes } from './lint';
export { isGeneratedDefault } from './generated';
export { NATIVE_LIST_LENGTH_WARNING } from './vm';
export { extractScripts, type ExtractedFile, type ExtractOptions, type ExtractResult } from './extract';
export { initProject, type InitOptions } from './init';
export { analyzeScript, type ScriptAnalysis, type PathUse, type PathAccess, type PathHint, type UnmockedUse } from './analyze';
export {
  summarizeObject,
  stepScriptsOf,
  type ObjectSummary,
  type AnalysedScript,
  type VariableSummary,
  type NeedsValue,
  type GatewaySummary,
  type GatewayFlowSummary,
  type StepScript,
} from './summary';
export {
  planScaffold,
  writeScaffold,
  readExistingTests,
  existingFileFinder,
  appendCases,
  scaffoldMetaFileOf,
  SCAFFOLD_CLOCK,
  DEFAULT_MAX_CHAINS,
  CHAIN_SECTION,
  PLACEHOLDER_NOTE,
  type ExistingTestFile,
  type ScaffoldOptions,
  type ScaffoldPlan,
  type ScaffoldFile,
  type ScaffoldSkip,
  type WriteScaffoldOptions,
  type WriteScaffoldResult,
} from './scaffold';
export { kebabName, safeSegment, shortId } from './paths';
export { dataFlow, pathsOverlap, chainWay, type DataFlow, type DataFlowStep, type DataFlowLink, type DataFlowOptions } from './dataFlow';
export { callMappingsOf, literalText, type CallInput, type CallOutput, type CallNode } from './callMappings';
export { impactOf, impactSentences, impactBlocks, changedPaths, type CaseImpact, type ImpactReader, type IndexedCase, type ImpactBlock } from './impact';
export { inputsFingerprint, hasMadeUpValues, renderScaffoldMeta, parseScaffoldMeta, SCAFFOLD_META_VERSION, type ScaffoldMetaCase } from './scaffoldMeta';
export { runCli, renderScaffold, type CliIo, type CliOptions } from './cli';
export {
  runScenario,
  snapshotKindOf,
  expandCases,
  checkScenario,
  stepsOf,
  STEP_KINDS,
  TwMockStubError,
  type Scenario,
  type ScenarioCase,
  type ScenarioInputs,
  type ScenarioExpect,
  type ScenarioStep,
  type ServiceStub,
  type StepKind,
  type RunScenarioOptions,
  type ScenarioResult,
  type CaseResult,
  type CaseStatus,
  type RanStep,
  type ServiceCall,
  type ScriptFailure,
  type SnapshotStatus,
} from './scenario';
export { match, matches, checkExpectation, describe as describeValue, MATCHERS, DEFAULT_TOLERANCE, type Mismatch, type MatcherName, type ExpectationProblem } from './match';
export { toSnapshotValue, diffSnapshots, snapshotChanges, snapshotKind, renderSnapshotFile, parseSnapshotFile, SNAPSHOT_VERSION, type CaseSnapshot, type SnapshotChange, type SnapshotKind } from './snapshot';
export { shapeOf, shapeWords, type Shape } from './shape';
export { parseScenarioYaml, TwMockScenarioFileError, type ScenarioFile, type ScenarioFileProblem } from './yamlScenario';
export { runTests, snapshotPathOf, DEFAULT_RESULTS, type TestOptions } from './testCommand';
export {
  RESULTS_SCHEMA,
  coverageLine,
  percent as coveragePercent,
  type TestResults,
  type ResultsSummary,
  type ResultsExport,
  type ResultsFile,
  type ResultsCase,
  type Coverage,
  type CoverageCount,
  type ObjectCoverage,
  type UncoveredScript,
  type UncoveredFlow,
  type ResultsImpact,
} from './results';
export { coverageOf, coverableFlowsOf, totalCoverage } from './coverage';
export { renderReport, reportContentSecurityPolicy, type ReportOptions } from './report';
export { VERSION } from './version';
