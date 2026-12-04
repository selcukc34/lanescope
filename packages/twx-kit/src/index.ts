// Public entry point of twx-kit: openTwx and the raw model types, plus the
// helpers over the raw model. The archive infrastructure has subpath exports
// of its own (twx-kit/archive, twx-kit/package-xml, twx-kit/zip,
// twx-kit/xml-guard, twx-kit/xml, twx-kit/text, twx-kit/text-entries);
// twx-kit/readers holds the element-level readers; twx-kit/testing the
// synthetic export for tests.

export type * from './model';
export { openTwx, TwxFile, TwxToolkit, type OpenTwxOptions, type TwxLocation } from './twxFile';
export { DEFAULT_TWX_LIMITS, TwxReadError, type TwxLimits } from './twxReader';
export { isGeneratedServiceName, localRef, parseRef, SYSTEM_DATA_TYPES, TwxResolver, type TwxCallee, type TwxResolverSource } from './resolver';
export { isLiteralMapping, withNotMapped } from './activities';
export { objectKindOf } from './packageXml';
