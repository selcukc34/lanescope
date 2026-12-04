// twx-kit/core: the Node-free entry point, for browsers and other runtimes
// without Node. The same API as the package root, except that openTwx takes
// the bytes of a .twx only (no file path), plus the helpers a consumer needs
// to read an archive in memory. Nothing reachable from here imports node:*,
// uses Buffer or process: Uint8Array, TextDecoder and standard JavaScript
// only (scripts/check-browser-safe.mjs checks it through lanescope-core).

export type * from './model';
export { openTwx, TwxFile, TwxToolkit, type OpenTwxOptions, type TwxLocation } from './twxFile';
export { DEFAULT_TWX_LIMITS, readTwxArchive, TwxReadError, type TwxArchiveContent, type TwxLimits, type TwxToolkitContent } from './twxReader';
export { isGeneratedServiceName, localRef, parseRef, SYSTEM_DATA_TYPES, TwxResolver, type TwxCallee, type TwxResolverSource } from './resolver';
export { isLiteralMapping, withNotMapped } from './activities';
export { objectKindOf, readPackageXml } from './packageXml';
export { docText, htmlToPlainText } from './text';
export { assertNoDoctype, DOCTYPE_MESSAGE, DoctypeError, hasDoctype } from './xmlGuard';
export { baseName, decodeText, ZipLimitError } from './zip';
export {
  DEFAULT_TEXT_ENTRY_LIMITS,
  listTextEntries,
  looksBinary,
  NESTED_PATH_SEPARATOR,
  readTextEntries,
  type TextEntry,
  type TextEntryLimits,
  type TextEntryOptions,
  type TextEntrySkip,
  type TextEntrySkipReason,
} from './textEntries';
