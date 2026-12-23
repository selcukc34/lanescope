import { builtinModules } from 'node:module';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// One config for the whole repository; run `npm run lint` from the root.
const LANESCOPE = 'packages/lanescope';

// Node's builtin modules, by name and with the node: prefix (fs, node:fs, fs/promises, ...).
const NODE_BUILTINS = [...new Set(builtinModules.flatMap((m) => (m.startsWith('_') ? [] : [m, `node:${m}`])))];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', '**/*.vsix', 'local/**', '.github/modernize/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly' } },
  },
  {
    // Parsing, layout, validation, comparison and trace code must stay free of the vscode module so
    // it can be unit-tested in plain Node (the model, search and tree data are in lanescope-core).
    // The pure parts of src/views and the webview UI follow the same rule.
    files: [
      'src/input/**',
      'src/bpmn/**',
      'src/xsd/**',
      'src/twx/**',
      'src/validate/**',
      'src/diff/**',
      'src/trace/**',
      'src/views/descriptionFiles.ts',
      'src/views/exportFiles.ts',
      'src/views/protocol.ts',
      'src/views/viewModel.ts',
      'src/views/viewerSession.ts',
      'src/views/webviewHtml.ts',
      'src/views/watchPattern.ts',
      'webview/**',
    ].map((p) => `${LANESCOPE}/${p}`),
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'vscode', message: 'Keep this layer vscode-free (unit-testable in plain Node).' }] }],
    },
  },
  {
    // twx-kit is the UI-independent TWX model shared by Lanescope and tw-mock:
    // no editor, no diagram libraries, no Lanescope code.
    files: ['packages/twx-kit/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'twx-kit is UI-independent.' },
            { name: 'lanescope', message: 'twx-kit must not depend on Lanescope; Lanescope depends on twx-kit.' },
            { name: 'bpmn-js', message: 'twx-kit has no diagram or layout code.' },
            { name: 'bpmn-moddle', message: 'twx-kit has no diagram or layout code.' },
            { name: 'elkjs', message: 'twx-kit has no diagram or layout code.' },
          ],
          patterns: [{ group: ['bpmn-js/*', 'elkjs/*', 'lanescope/*'], message: 'twx-kit has no diagram, layout or Lanescope code.' }],
        },
      ],
    },
  },
  {
    // lanescope-core runs in a browser too (lanescope-browser, the twx-diff report): no vscode, no
    // Node API (builtins, node:*, Buffer, process), no Lanescope or viewer code, and twx-kit only
    // through its Node-free entry twx-kit/core. The diagram XML and layout (src/diagram) use
    // bpmn-moddle and elkjs; drawing (bpmn-js) stays with the UIs. Its tests run in Node and may
    // read files. scripts/check-browser-safe.mjs checks the bundle as well.
    files: ['packages/lanescope-core/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'lanescope-core is UI-independent.' },
            { name: 'lanescope', message: 'lanescope-core must not depend on Lanescope; Lanescope depends on lanescope-core.' },
            { name: 'bpmn-js', message: 'lanescope-core writes diagram XML; drawing it (bpmn-js) is up to the UIs.' },
            { name: 'elkjs', message: "Import ELK's types from 'elkjs/lib/elk-api' and run it through an ElkRunner (src/diagram/elk.ts)." },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            ...NODE_BUILTINS.map((name) => ({ name, message: 'lanescope-core is Node-free (it runs in a browser).' })),
          ],
          patterns: [
            { group: ['node:*'], message: 'lanescope-core is Node-free (it runs in a browser).' },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { group: ['bpmn-js/*', 'lanescope/*'], message: 'lanescope-core has no viewer or Lanescope code.' },
            { group: ['elkjs/*', '!elkjs/lib', 'elkjs/lib/*', '!elkjs/lib/elk-api', '!elkjs/lib/elk.bundled.js'], message: "Only ELK's types (elkjs/lib/elk-api) and, in src/diagram/elkInThread.ts, its bundled build." },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'process', 'global', 'require', '__dirname', '__filename', 'setImmediate', 'clearImmediate'].map((name) => ({
          name,
          message: 'lanescope-core is Node-free (it runs in a browser): use Uint8Array, TextDecoder and standard JavaScript.',
        })),
      ],
    },
  },
  {
    // The whole of twx-diff (its Node part and tests too): no Lanescope code. The block below narrows
    // src/ further.
    files: ['packages/twx-diff/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lanescope', message: 'twx-diff depends on twx-kit only.' },
            { name: 'lanescope-core', message: 'twx-diff depends on twx-kit only (it is to be published; lanescope-core is private).' },
          ],
          patterns: [{ group: ['lanescope/*', 'lanescope-core/*'], message: 'twx-diff depends on twx-kit only.' }],
        },
      ],
    },
  },
  {
    // twx-diff's root entry runs in a browser too (the browser extension): no vscode, no Node API,
    // no Lanescope code, and twx-kit only through twx-kit/core. It depends on twx-kit only (it is to
    // be published; lanescope-core is private). Its Node part is src/node.ts, src/cli.ts and src/bin.ts.
    files: ['packages/twx-diff/src/**'],
    ignores: ['packages/twx-diff/src/node.ts', 'packages/twx-diff/src/cli.ts', 'packages/twx-diff/src/bin.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'twx-diff is UI-independent.' },
            { name: 'lanescope', message: 'twx-diff depends on twx-kit only.' },
            { name: 'lanescope-core', message: 'twx-diff depends on twx-kit only (it is to be published; lanescope-core is private).' },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            ...NODE_BUILTINS.map((name) => ({ name, message: "twx-diff's root entry is Node-free (it runs in a browser); Node code goes to src/node.ts." })),
          ],
          patterns: [
            { group: ['node:*'], message: "twx-diff's root entry is Node-free (it runs in a browser); Node code goes to src/node.ts." },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { group: ['lanescope/*', 'lanescope-core/*'], message: 'twx-diff depends on twx-kit only.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'process', 'global', 'require', '__dirname', '__filename', 'setImmediate', 'clearImmediate'].map((name) => ({
          name,
          message: "twx-diff's root entry is Node-free (it runs in a browser): use Uint8Array, TextDecoder and standard JavaScript.",
        })),
      ],
    },
  },
  {
    // twx-diff-report: its root entry and its page (src/ui) run in a browser (the report is opened from a
    // file; the browser extension will show it too): Node-free like lanescope-core, twx-kit only through
    // twx-kit/core, and text from an export only ever goes into text nodes. Its Node part (src/node.ts,
    // the CLI) reads and writes files.
    files: ['packages/twx-diff-report/src/**'],
    ignores: ['packages/twx-diff-report/src/node.ts', 'packages/twx-diff-report/src/cli.ts', 'packages/twx-diff-report/src/bin.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'twx-diff-report is UI-independent of VS Code.' },
            { name: 'lanescope', message: 'twx-diff-report uses lanescope-core, not Lanescope.' },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { name: 'twx-diff/node', message: "twx-diff's Node part is for src/node.ts only." },
            ...NODE_BUILTINS.map((name) => ({ name, message: "twx-diff-report's root entry and page are Node-free; Node code goes to src/node.ts." })),
          ],
          patterns: [
            { group: ['node:*'], message: "twx-diff-report's root entry and page are Node-free; Node code goes to src/node.ts." },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { group: ['lanescope/*'], message: 'twx-diff-report uses lanescope-core, not Lanescope.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'process', 'global', 'require', '__dirname', '__filename', 'setImmediate', 'clearImmediate'].map((name) => ({
          name,
          message: "twx-diff-report's root entry and page are Node-free: use Uint8Array, TextDecoder and standard JavaScript.",
        })),
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "AssignmentExpression > MemberExpression.left[property.name=/^(innerHTML|outerHTML)$/]",
          message: 'Text from an export goes into text nodes only (textContent, ./ui/dom h()).',
        },
        {
          selector: "CallExpression[callee.property.name=/^(insertAdjacentHTML|write|writeln|createContextualFragment)$/]",
          message: 'Text from an export goes into text nodes only (textContent, ./ui/dom h()).',
        },
        {
          selector: "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^on/]",
          message: 'No inline event handlers; use addEventListener.',
        },
      ],
    },
  },
  {
    // lanescope-browser runs in Chrome and Edge: the same Node-free rules as lanescope-core, and
    // untrusted text (XML, names from an export or a server) only ever goes into text nodes.
    files: ['packages/lanescope-browser/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'lanescope-browser is a browser extension.' },
            { name: 'lanescope', message: 'lanescope-browser uses lanescope-core, not Lanescope.' },
            { name: 'bpmn-js', message: "lanescope-browser draws diagrams only in twx-diff-report's page (report.html, twx-diff-report/ui)." },
            { name: 'bpmn-moddle', message: "lanescope-browser draws diagrams only in twx-diff-report's page (report.html, twx-diff-report/ui)." },
            { name: 'elkjs', message: "lanescope-browser draws diagrams only in twx-diff-report's page (report.html, twx-diff-report/ui)." },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            ...NODE_BUILTINS.map((name) => ({ name, message: 'lanescope-browser runs in a browser.' })),
          ],
          patterns: [
            { group: ['node:*'], message: 'lanescope-browser runs in a browser.' },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            // The report page imports bpmn-js's styles only (twx-diff-report/ui draws).
            { regex: '^(bpmn-js/(?!dist/assets/[\\w-]+\\.css$)|elkjs/|lanescope/)', message: 'lanescope-browser has no diagram, layout or Lanescope code of its own.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'process', 'global', 'require', '__dirname', '__filename', 'setImmediate', 'clearImmediate'].map((name) => ({
          name,
          message: 'lanescope-browser runs in a browser: use Uint8Array, TextDecoder and standard JavaScript.',
        })),
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "AssignmentExpression > MemberExpression.left[property.name=/^(innerHTML|outerHTML)$/]",
          message: 'Untrusted text goes into text nodes only (textContent, ./panel/dom h()).',
        },
        {
          selector: "CallExpression[callee.property.name=/^(insertAdjacentHTML|write|writeln|createContextualFragment)$/]",
          message: 'Untrusted text goes into text nodes only (textContent, ./panel/dom h()).',
        },
        {
          selector: "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^on/]",
          message: 'No inline event handlers; use addEventListener.',
        },
      ],
    },
  },
  {
    // tw-mock runs export scripts in Node (node:vm): any twx-kit entry, no UI, viewer, comparison or
    // Lanescope code. Nothing imports tw-mock (scripts/check-package-boundaries.mjs).
    files: ['packages/tw-mock/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'tw-mock is UI-independent.' },
            { name: 'lanescope', message: 'tw-mock depends on twx-kit only.' },
            { name: 'lanescope-core', message: 'tw-mock depends on twx-kit only.' },
            { name: 'twx-diff', message: 'tw-mock depends on twx-kit only.' },
            { name: 'twx-diff-report', message: 'tw-mock depends on twx-kit only.' },
          ],
          patterns: [{ group: ['lanescope/*', 'lanescope-core/*', 'twx-diff/*', 'twx-diff-report/*'], message: 'tw-mock depends on twx-kit only.' }],
        },
      ],
    },
  },
  {
    // lanescope-action: the core compares and writes the comment for any platform; the platform's
    // API, event and runner files stay in an adapter (src/github, later src/bitbucket).
    files: ['packages/lanescope-action/src/core/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['../github/*', '../github', '../bitbucket/*', '../main'], message: 'src/core is platform-independent: adapters depend on the core, not the other way round.' }],
        },
      ],
    },
  },
);
