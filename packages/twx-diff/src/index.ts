// Public, Node-free entry of twx-diff: compares two IBM BAW .twx exports of
// the same app (bytes or opened TwxFiles) into a plain JSON result, and
// renders it as text or markdown. Reading files and the command line are in
// twx-diff/node. See docs/design.md.

export * from './types';
export { diffApps, diffExportSets, diffTwx, resultOf, type DiffBytesOptions } from './diff';
export { appKey, pairExports, TwxDiffError, type ExportInfo, type ExportPairing } from './identity';
export type { NamedTwx } from './side';
export { renderText } from './render/text';
export { renderMarkdown, type MarkdownOptions } from './render/markdown';
export { diffText, splitLines, type LineDiff } from './lineDiff';
