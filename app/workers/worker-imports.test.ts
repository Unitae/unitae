import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = resolve(import.meta.dirname, '..')
const ENTRY = join(APP, 'workers/worker.server.ts')
// Static imports and re-exports, on one line or several. `import type` and `export type` are erased, so not followed.
const STATIC_IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm
const SOURCE_FILE = /\.tsx?$/
const BROWSER_ONLY = ['maplibre-gl', 'terra-draw', 'terra-draw-maplibre-gl-adapter']

function fileOf(specifier: string, from: string): string | null {
  const base = specifier.startsWith('~/')
    ? join(APP, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : null
  if (!base) return null
  return (
    [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
      path => SOURCE_FILE.test(path) && existsSync(path),
    ) ?? null
  )
}

/** Every file the worker loads when it starts, with the file that brought it, and every package they import. */
function loadedByWorker() {
  const broughtBy = new Map<string, string | null>([[ENTRY, null]])
  const packages = new Map<string, string>()
  for (const file of broughtBy.keys()) {
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      const next = fileOf(specifier, file)
      if (next && !broughtBy.has(next)) broughtBy.set(next, file)
      if (!next && !packages.has(specifier)) packages.set(specifier, file)
    }
  }
  return { broughtBy, packages }
}

function trail(file: string | undefined, broughtBy: Map<string, string | null>): string {
  const files: string[] = []
  for (let at: string | null | undefined = file; at; at = broughtBy.get(at)) files.unshift(at.slice(APP.length + 1))
  return files.join(' > ')
}

describe('what the worker loads when it starts', () => {
  const { broughtBy, packages } = loadedByWorker()

  it('follows the imports down to the jobs and the packages', () => {
    expect([...broughtBy.keys()]).toContain(join(APP, 'features/settings/server/import-territories.server.ts'))
    expect([...packages.keys()]).toContain('bullmq')
  })

  // They read `self` or `window` while loading, and the worker stops before its first job.
  it.each(BROWSER_ONLY)('never loads %s, which only runs in a browser', name => {
    const found = [...packages.keys()].filter(specifier => specifier === name || specifier.startsWith(`${name}/`))
    expect(found.map(specifier => trail(packages.get(specifier), broughtBy))).toEqual([])
  })
})
