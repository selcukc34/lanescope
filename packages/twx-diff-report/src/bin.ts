// The twx-diff-report executable (built into dist/twx-diff-report.cjs by esbuild.mjs).

import { runCli } from './cli';

void runCli(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
}).then((code) => {
  process.exitCode = code;
});
