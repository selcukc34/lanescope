// Global setup of the tests: builds the report page once into
// <repo root>/local/output/twx-diff-report/ui and names that folder in
// TWX_DIFF_REPORT_UI_DIR, where loadReportAssets() finds it.

import * as path from 'node:path';
// @ts-expect-error: a JavaScript build script without type declarations.
import { buildUi } from '../esbuild.mjs';
import { LOCAL_OUTPUT_DIR } from './paths';

export default async function setup(): Promise<void> {
  const outdir = path.join(LOCAL_OUTPUT_DIR, 'ui');
  await buildUi({ outdir });
  process.env.TWX_DIFF_REPORT_UI_DIR = outdir;
}
