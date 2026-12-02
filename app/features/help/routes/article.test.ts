import { describe, expect, it, vi } from 'vitest'
import { Permission } from '~/shared/types/permission'

// The article loader, as the page and the side panel both read it.
const permissionsContext = Symbol('permissionsContext')
const currentAccountContext = Symbol('currentAccountContext')
const congregationContext = Symbol('congregationContext')
vi.mock('~/shared/auth/route-context.server', () => ({
  permissionsContext,
  currentAccountContext,
  congregationContext,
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

vi.mock('~/i18n/paraglide/runtime', async importOriginal => ({
  ...(await importOriginal<typeof import('~/i18n/paraglide/runtime')>()),
  getLocale: () => 'fr',
}))

const { loader } = await import('./article')

function run(slug: string, permissions: ReadonlySet<Permission>, demoExpiresAt: Date | null = null) {
  const values = new Map<symbol, unknown>([
    [permissionsContext, permissions],
    [currentAccountContext, ACCOUNT],
    [congregationContext, { demoExpiresAt }],
  ])
  const context = { get: (key: symbol) => values.get(key) }
  return loader({ params: { slug }, context } as never)
}

describe('the article loader', () => {
  it('answers forbidden, with exactly its slug and nothing else, for a reader without the right', async () => {
    const view = await run('board-versions', new Set([Permission.CanViewBoard]))

    expect(view).toStrictEqual({ kind: 'forbidden', slug: 'board-versions' })
  })

  it('answers missing, with exactly its slug, for an unknown article', async () => {
    const view = await run('nope', new Set())

    expect(view).toStrictEqual({ kind: 'missing', slug: 'nope' })
  })

  it('opens the article for a board manager', async () => {
    const view = await run('board-versions', new Set([Permission.CanReviewBoardDocuments]))

    expect(view).toMatchObject({ kind: 'found', slug: 'board-versions', module: 'board' })
    expect(view).not.toHaveProperty('demoLimit')
  })

  it('says in a demo copy what the copy refuses of the task', async () => {
    vi.stubEnv('UNITAE_DEMO', 'true')
    try {
      const view = await run('board-versions', new Set([Permission.CanReviewBoardDocuments]), new Date())

      expect(view).toMatchObject({ kind: 'found', demoLimit: 'no-upload' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  // The schedules' help opens to whoever answers for a schedule template or a kind (D54), on that alone.
  it.each([
    { schedules: true, kinds: false, kind: 'found' },
    { schedules: false, kinds: true, kind: 'found' },
    { schedules: false, kinds: false, kind: 'forbidden' },
  ])('answers $kind for the schedules’ help to schedules $schedules, kinds $kinds', async ({ kind, ...read }) => {
    Object.assign(answers, read)
    try {
      expect(await run('schedules', new Set())).toMatchObject({ kind, slug: 'schedules' })
    } finally {
      Object.assign(answers, { schedules: false, kinds: false })
    }
  })

  // The repetitions' help follows their page (D56): a kind's own responsible, never a schedule template's alone.
  it.each([
    { schedules: false, kinds: true, kind: 'found' },
    { schedules: true, kinds: false, kind: 'forbidden' },
  ])('answers $kind for the repetitions’ help to schedules $schedules, kinds $kinds', async ({ kind, ...read }) => {
    Object.assign(answers, read)
    try {
      expect(await run('repetitions', new Set())).toMatchObject({ kind, slug: 'repetitions' })
    } finally {
      Object.assign(answers, { schedules: false, kinds: false })
    }
  })
})
