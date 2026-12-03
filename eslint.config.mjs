import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// One config for the whole repository; run `npm run lint` from the root.
const LANESCOPE = 'packages/lanescope';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', '**/*.vsix', 'local/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly' } },
  },
  {
    // Parsing, model, layout, validation, comparison, trace and search code must stay free of the
    // vscode module so it can be unit-tested in plain Node.
    // The pure parts of src/views and the webview UI follow the same rule.
    files: [
      'src/input/**',
      'src/model/**',
      'src/bpmn/**',
      'src/xsd/**',
      'src/twx/**',
      'src/validate/**',
      'src/diff/**',
      'src/trace/**',
      'src/search/**',
      'src/views/descriptionFiles.ts',
      'src/views/exportFiles.ts',
      'src/views/protocol.ts',
      'src/views/treeData.ts',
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
);
