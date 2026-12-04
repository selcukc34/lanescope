import { builtinModules } from 'node:module';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// One config for the whole repository; run `npm run lint` from the root.
const LANESCOPE = 'packages/lanescope';

// Node's builtin modules, by name and with the node: prefix (fs, node:fs, fs/promises, ...).
const NODE_BUILTINS = [...new Set(builtinModules.flatMap((m) => (m.startsWith('_') ? [] : [m, `node:${m}`])))];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', '**/*.vsix', 'local/**'] },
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
    // lanescope-core runs in a browser too (the planned browser extension): no vscode, no Node API
    // (builtins, node:*, Buffer, process), no Lanescope or diagram code, and twx-kit only through
    // its Node-free entry twx-kit/core. Its tests run in Node and may read files.
    // scripts/check-browser-safe.mjs checks the bundle as well.
    files: ['packages/lanescope-core/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'vscode', message: 'lanescope-core is UI-independent.' },
            { name: 'lanescope', message: 'lanescope-core must not depend on Lanescope; Lanescope depends on lanescope-core.' },
            { name: 'bpmn-js', message: 'lanescope-core has no diagram or layout code.' },
            { name: 'bpmn-moddle', message: 'lanescope-core has no diagram or layout code.' },
            { name: 'elkjs', message: 'lanescope-core has no diagram or layout code.' },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            ...NODE_BUILTINS.map((name) => ({ name, message: 'lanescope-core is Node-free (it runs in a browser).' })),
          ],
          patterns: [
            { group: ['node:*'], message: 'lanescope-core is Node-free (it runs in a browser).' },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { group: ['bpmn-js/*', 'elkjs/*', 'lanescope/*'], message: 'lanescope-core has no diagram, layout or Lanescope code.' },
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
            { name: 'bpmn-js', message: 'lanescope-browser draws no diagrams (yet).' },
            { name: 'bpmn-moddle', message: 'lanescope-browser draws no diagrams (yet).' },
            { name: 'elkjs', message: 'lanescope-browser draws no diagrams (yet).' },
            { name: 'twx-kit', message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            ...NODE_BUILTINS.map((name) => ({ name, message: 'lanescope-browser runs in a browser.' })),
          ],
          patterns: [
            { group: ['node:*'], message: 'lanescope-browser runs in a browser.' },
            { group: ['twx-kit/*', '!twx-kit/core'], message: "Import twx-kit's Node-free entry: 'twx-kit/core'." },
            { group: ['bpmn-js/*', 'elkjs/*', 'lanescope/*'], message: 'lanescope-browser has no diagram, layout or Lanescope code.' },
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
);
