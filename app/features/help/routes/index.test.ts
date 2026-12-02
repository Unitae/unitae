import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// The index of /help, run as the loader runs it: only the articles the reader may see, in the reader's language.
const permissionsContext = Symbol('permissionsContext')
const currentAccountContext = Symbol('currentAccountContext')
vi.mock('~/shared/auth/route-context.server', () => ({
  permissionsContext,
  currentAccountContext,
  withScopeFromContext: (_context: unknown, fn: (db: unknown, congregationId: number) => unknown) => fn({}, 1),
}))
// What the reader answers for (a schedule template, a kind), read by the events feature's own helper over a faked
// read: none unless a case says so.
const answers = vi.hoisted(() => ({ schedules: false, kinds: false }))
vi.mock('~/features/events/server/programme-responsibilities.server', () => ({
  programmeResponsibilities: () => Promise.resolve({ ...answers }),
}))
vi.mock('~/features/events/index.server', async () => {
  const responsibilities = await import('~/features/events/server/programme-responsibilities-of.server')
  return {
    answersForProgrammesOf: responsibilities.answersForProgrammesOf,
    responsibilitiesOf: responsibilities.responsibilitiesOf,
  }
})

// An account whose record leads no group.
const ACCOUNT = { member: null }

let currentLocale = 'fr'
vi.mock('~/i18n/paraglide/runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('~/i18n/paraglide/runtime')>()),
  getLocale: () => currentLocale,
}))

const { loader } = await import('./index')

function run(search: string, permissions: ReadonlySet<Permission>) {
  const values = new Map<symbol, unknown>([
    [permissionsContext, permissions],
    [currentAccountContext, ACCOUNT],
  ])
  const context = { get: (key: symbol) => values.get(key) }
  return loader({ request: new Request(`http://localhost/help${search}`), context } as never)
}

function groupedSlugs(groups: { articles: { slug: string }[] }[]) {
  return groups.flatMap(group => group.articles.map(({ slug }) => slug))
}

describe('the /help index loader', () => {
  it('lists and searches no gated article for a reader without permissions', async () => {
    currentLocale = 'fr'
    const result = await run('?q=bano', new Set())

    expect(result.results).toEqual([])
    expect(groupedSlugs(result.groups)).toEqual([
      'my-territories',
      'absences',
      'my-parts',
      'password',
      'two-step-verification',
      'calendar-feed',
      'notifications',
      'language',
      'my-data',
    ])
  })

  it('finds a gated article once the reader holds its permission', async () => {
    currentLocale = 'fr'
    const result = await run('?q=bano', new Set([Permission.CanConfigureTerritorySettings]))

    expect(result.results.map(({ slug }) => slug)).toContain('bano')
  })

  it('lists only the articles of the reader’s language', async () => {
    currentLocale = 'en'
    const result = await run('?q=bano', new Set([Permission.CanConfigureTerritorySettings]))

    expect(result.results.find(({ slug }) => slug === 'bano')?.title).toBe('How do I set the address source (BANO)?')
    expect(groupedSlugs(result.groups).length).toBeGreaterThan(0)
    for (const group of result.groups) {
      for (const article of group.articles) {
        expect(article.title.startsWith('Comment ')).toBe(false)
      }
    }
  })

  // The schedules' help opens to whoever answers for a schedule template or a kind (D54), on that alone.
  it.each([
    { schedules: true, kinds: false },
    { schedules: false, kinds: true },
  ])('lists the schedules’ help to a reader answering for schedules $schedules, kinds $kinds', async read => {
    currentLocale = 'fr'
    Object.assign(answers, read)
    try {
      expect(groupedSlugs((await run('', new Set())).groups)).toContain('schedules')
    } finally {
      Object.assign(answers, { schedules: false, kinds: false })
    }
  })
})
