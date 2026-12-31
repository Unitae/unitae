import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = resolve(import.meta.dirname, '..')
const ENTRIES = [
  'workers/worker.server.ts',
  // Loaded by a job while it runs, through import(), which the walk doesn't follow.
  'features/notifications/server/handle-notification-email.server.ts',
  'features/events/server/cancelled-notices.server.ts',
].map(path => join(APP, path))
// Static imports and re-exports, on one line or several, in single quotes as Biome writes them. `import type` and
// `export type` are erased, so not followed.
const STATIC_IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm
const SOURCE_FILE = /\.tsx?$/
// The worker runs without Vite. Vite turns `x.mjs?url` into an address, where Node runs x.mjs; it also handles the
// stylesheets and `import.meta.glob`, which Node can't load.
const VITE_ONLY = /\?|\.css$/
const MAP_PACKAGE = /^(?:maplibre-gl|terra-draw)/
const GENERATED = '~/i18n/paraglide/'

function fileOf(specifier: string, from: string): string | null {
  const base = specifier.startsWith('~/')
    ? join(APP, specifier.slice(2))
    : specifier.startsWith('.')
      ? resolve(dirname(from), specifier)
      : null
  if (!base) return null
  return (
    [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find(
      path => SOURCE_FILE.test(path) && existsSync(path),
    ) ?? null
  )
}

/** The app's files the worker loads, each with the file that brought it, and whatever else those files import. */
function loadedByWorker() {
  const broughtBy = new Map<string, string | null>(ENTRIES.map(entry => [entry, null]))
  const others = new Map<string, string>()
  for (const file of broughtBy.keys()) {
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      const next = fileOf(specifier, file)
      if (next && !broughtBy.has(next)) broughtBy.set(next, file)
      if (!next && !others.has(specifier)) others.set(specifier, file)
    }
  }
  return { broughtBy, others }
}

describe('what the worker loads', () => {
  const { broughtBy, others } = loadedByWorker()

  function trail(file: string | undefined): string {
    const files: string[] = []
    for (let at: string | null | undefined = file; at; at = broughtBy.get(at)) files.unshift(at.slice(APP.length + 1))
    return files.join(' > ')
  }

  /** The imports that match, each after the files that lead to it. */
  function leadingTo(matches: (specifier: string) => boolean): string[] {
    return [...others].filter(([specifier]) => matches(specifier)).map(([name, file]) => `${trail(file)} > ${name}`)
  }

  it('follows the imports down to the jobs and the packages', () => {
    expect([...broughtBy.keys()]).toContain(join(APP, 'features/settings/server/import-territories.server.ts'))
    expect([...others.keys()]).toContain('bullmq')
  })

  it('finds every file of the app it is sent to, generated messages aside', () => {
    const isLocal = (specifier: string) => specifier.startsWith('~/') || specifier.startsWith('.')
    expect(leadingTo(specifier => isLocal(specifier) && !specifier.startsWith(GENERATED))).toEqual([])
  })

  it('imports nothing that only Vite understands', () => {
    expect(leadingTo(specifier => VITE_ONLY.test(specifier))).toEqual([])
    const globs = [...broughtBy.keys()].filter(file => readFileSync(file, 'utf8').includes('import.meta.glob'))
    expect(globs.map(trail)).toEqual([])
  })

  it('never brings the maps, which no job draws', () => {
    expect(leadingTo(specifier => MAP_PACKAGE.test(specifier))).toEqual([])
  })
})
