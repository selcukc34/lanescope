// Public, Node-free entry of twx-diff: compares two IBM BAW .twx exports of
// the same app (bytes or opened TwxFiles) into a plain JSON result, and
// renders it as text or markdown (the labels those renderers use are
// exported too). Reading files and the command line are in twx-diff/node.
// See docs/design.md.

export * from './types';
export { diffApps, diffExportSets, diffTwx, resultOf, type DiffBytesOptions } from './diff';
export { appKey, pairExports, TwxDiffError, type ExportInfo, type ExportPairing } from './identity';
export type { NamedTwx } from './side';
export { renderText } from './render/text';
export { md as escapeMarkdown, renderMarkdown, type LinkContext, type MarkdownOptions } from './render/markdown';
export { diffText, splitLines, type LineDiff } from './lineDiff';
// The labels the renderers use, for other views of the result (the HTML report).
export {
  COUNTS_NOTE,
  elementChangesText,
  elementTitle,
  fieldText,
  generatedLabels,
  itemText,
  kindLabel,
  layoutText,
  listedObjects,
  locationText,
  mappingTitle,
  objectLabel,
  placeMappings,
  placeScripts,
  regeneratedText,
  snapshotText,
  summaryRows,
  toolkitText,
  totalCounts,
  wholeMappingsNote,
  wholeScriptsNote,
  type Placed,
} from './render/common';
export { linesNote, scriptKindLabel } from './labels';
export { VERSION } from './version';
