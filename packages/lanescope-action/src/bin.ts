// Entry of the bundle (dist/lanescope-action.cjs) that action.yml runs.

import { run } from './main';

void run(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
