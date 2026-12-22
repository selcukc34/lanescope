// Writes the golden harness (harness.ts over probes.ts) to
// <repository>/local/golden/harness.js, the text to paste into the script
// task of the "TW Mock Golden" service flow. local/ is never committed.
//
//   npm run golden:harness -w tw-mock
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const out = path.join(root, 'local', 'golden', 'harness.js');

const bundle = await esbuild.build({
  stdin: {
    contents: "import { buildHarness } from './harness';\nimport { bawProbes, PROBES } from './probes';\nexport const text = buildHarness(PROBES);\nexport const count = bawProbes().length;\nexport const left = PROBES.length - bawProbes().length;\n",
    resolveDir: here,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  logLevel: 'warning',
});
const { text, count, left } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, text);
console.log(`golden harness: ${count} probes (${left} left out: notOnBaw), ${text.split('\n').length} lines -> ${path.relative(root, out)}`);
