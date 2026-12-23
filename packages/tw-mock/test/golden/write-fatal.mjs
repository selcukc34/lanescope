// Writes the scripts of the golden loop flows to <repository>/local/golden/
// (never committed), one file per script task:
//
//   npm run golden:fatal -w tw-mock                 "TW Mock Golden Fatal", calibration (3 probes): fatal-<step>.js
//   npm run golden:fatal -w tw-mock -- --all        "TW Mock Golden Fatal", every probe marked notOnBaw
//   npm run golden:gateways -w tw-mock              "TW Mock Golden Gateways" (gatewayHarness.ts): gateway-<step>.js
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const outDir = path.join(root, 'local', 'golden');
const args = process.argv.slice(2);
const gateways = args.includes('--gateways');
const all = args.includes('--all');

const entry = gateways
  ? "import { buildGatewayScripts, CASES } from './gatewayHarness';\n" +
    'const s = buildGatewayScripts();\n' +
    "export const files = { 'gateway-set-case': s.setCase, 'gateway-record-gateway': s.recordGateway, 'gateway-record-fatal': s.record, 'gateway-next': s.next, 'gateway-finish': s.finish };\n" +
    'export const ids = CASES.map((c) => c.id);\n'
  : "import { buildFatalScripts, CALIBRATION_PROBES, fatalProbes } from './fatalHarness';\n" +
    `const probes = ${all ? 'fatalProbes()' : 'CALIBRATION_PROBES'};\n` +
    'const s = buildFatalScripts(probes);\n' +
    "export const files = { 'fatal-probe': s.probe, 'fatal-record': s.record, 'fatal-next': s.next, 'fatal-finish': s.finish };\n" +
    'export const ids = probes.map((p) => p.id);\n';

const bundle = await esbuild.build({
  stdin: { contents: entry, resolveDir: here, loader: 'ts' },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  logLevel: 'warning',
});
const { files, ids } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

mkdirSync(outDir, { recursive: true });
for (const [name, text] of Object.entries(files)) {
  const out = path.join(outDir, `${name}.js`);
  writeFileSync(out, text);
  console.log(`  ${path.relative(root, out)} (${text.split('\n').length} lines)`);
}
const what = gateways ? 'gateways' : all ? 'fatal flow, every notOnBaw probe' : 'fatal flow, calibration';
console.log(`golden ${what}: ${ids.length}: ${ids.join(', ')}`);
