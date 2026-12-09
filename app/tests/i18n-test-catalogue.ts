import { resolve } from 'node:path'
import { compile } from '@inlang/paraglide-js'

// Tests import `~/i18n/paraglide/*`, and the catalogue the app ships is compiled one module per
// message. Evaluating those 5,000+ modules for every test file dominated the suite's run time.
// Tests get a second compile of the same messages, one module per language, which is aliased in
// by the vitest configs. Production, dev and build keep the per-message layout untouched.
//
// The output lives under `.cache/` (gitignored) rather than under `app/`: several source scanners
// walk `app/` and skip Paraglide's output by directory name, which this folder would not match.
// Must match the alias target in vitest.config.ts and app/tests/vitest.config.integration.ts.
const TEST_CATALOGUE_DIR = resolve(import.meta.dirname, '../../.cache/paraglide-test')

// Vitest runs this once per invocation, before any test file is collected, so the test catalogue
// always matches the current messages, whichever command or config started the run.
export default async function setup(): Promise<void> {
  await compile({
    project: resolve(import.meta.dirname, '../i18n/project.inlang'),
    outdir: TEST_CATALOGUE_DIR,
    outputStructure: 'locale-modules',
  })
}
