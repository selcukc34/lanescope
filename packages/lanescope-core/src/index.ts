// lanescope-core: the Node-free logic of Lanescope, shared by the VS Code
// extension (packages/lanescope) and the browser extension. Nothing here
// imports vscode, node:* or a Node builtin, or uses Buffer or process; the
// only dependency is twx-kit, through its Node-free entry (twx-kit/core).
// scripts/check-browser-safe.mjs at the repository root checks it.
//
//   const pkg = await readTwxBytes(bytes)              .twx bytes -> ProcessPackage
//   const index = await buildSearchIndex(pkg, {...})   keyword search: search(index, query)
//   const corpus = await readRawArchive(bytes)         Raw XML search: searchRaw(corpus, query, options)
//   const graph = await buildCallGraph(pkg)            calls and callers
//   new ContentsTree(...), new CallsTree(...)          Explorer tree items
//
// Each module also has a subpath of its own (lanescope-core/model,
// lanescope-core/search, ...; see package.json), which Lanescope uses.

export * from './model/model';
export * from './model/callGraph';
export * from './model/labels';
export * from './model/subProcess';
export * from './search/search';
export * from './search/searchIndex';
export * from './search/rawSearch';
export * from './input/rawText';
export * from './twx/twxImport';
export * from './views/treeData';
export * from './views/navigation';
export * from './views/searchText';
