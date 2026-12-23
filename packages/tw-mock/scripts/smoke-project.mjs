// Writes a small tw-mock project for a smoke test of a built tw-mock (the
// Docker image in .github/workflows/docker-tw-mock.yml):
//
//   node packages/tw-mock/scripts/smoke-project.mjs <folder>
//
//   <folder>/exports/synthetic.twx       twx-kit's synthetic export (hand-written
//                                        test data, no real export)
//   <folder>/tests/price-order.tw.yaml   two cases that pass on it
//
// `tw-mock check` and `tw-mock test` in that folder then exit 0. The export is
// made by twx-kit/testing (TypeScript), bundled here with esbuild first.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const PACKAGE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** The scenario file: Price Order's script gives total = amount * 1.2. */
export const PRICE_ORDER_TEST = [
  'twx: ../exports/synthetic.twx',
  'service: Price Order',
  'cases:',
  '  - name: amount 100 gives total 120',
  '    local: { amount: 100 }',
  '    script: Compute Total',
  '    expect:',
  '      local: { total: 120 }',
  '  - name: each amount gives a positive total',
  '    each: { amount: [1, 10] }',
  '    script: Compute Total',
  '    expect: { local: { total: { $gt: 0 } } }',
  '',
].join('\n');

/** Writes the project into `dir` (created when missing). */
export async function writeSmokeProject(dir) {
  const work = mkdtempSync(path.join(tmpdir(), 'tw-mock-smoke-'));
  try {
    const bundle = path.join(work, 'synthetic.mjs');
    await esbuild.build({
      stdin: { contents: "export { syntheticTwxBytes } from 'twx-kit/testing';", resolveDir: PACKAGE, loader: 'js' },
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'warning',
    });
    const { syntheticTwxBytes } = await import(pathToFileURL(bundle).href);
    mkdirSync(path.join(dir, 'exports'), { recursive: true });
    mkdirSync(path.join(dir, 'tests'), { recursive: true });
    writeFileSync(path.join(dir, 'exports', 'synthetic.twx'), await syntheticTwxBytes({ scripting: true }));
    writeFileSync(path.join(dir, 'tests', 'price-order.tw.yaml'), PRICE_ORDER_TEST);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node packages/tw-mock/scripts/smoke-project.mjs <folder>');
    process.exit(2);
  }
  await writeSmokeProject(path.resolve(dir));
  console.log(`tw-mock smoke project: ${dir}/exports/synthetic.twx, ${dir}/tests/price-order.tw.yaml`);
}
