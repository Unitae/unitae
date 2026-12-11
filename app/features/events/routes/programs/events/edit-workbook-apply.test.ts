import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Validate the changes » through the editor's action: the bar reads its outcome from the action data. A refusal (a
// stale proposal, or a programme that changed under the apply) answers `error` on the bar and flashes nothing; a
// success answers `message`. The apply itself is faked here (its own cases run against the database).

const { state, flashed } = vi.hoisted(() => ({
  state: { outcome: null as null | 'applied' | 'stale' | 'changed' },
  flashed: [] as [string, string][],
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, run: (db: unknown) => unknown) => run({}),
}))
vi.mock('~/features/authentication/index.server', () => ({
  getSession: () => Promise.resolve({ flash: (key: string, value: string) => flashed.push([key, value]) }),
  commitSession: () => Promise.resolve(''),
}))
vi.mock('~/features/events/server/programme-event.queries', () => ({
  findProgrammeEvent: () =>
    Promise.resolve({ id: 40, templateId: 3, name: 'Réunion', startDate: new Date(), allDay: false }),
  eventKindCounts: () => Promise.resolve(false),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canChangeEvent: () => Promise.resolve(true),
}))
vi.mock('./_edit-event-rights.server', () => ({
  writesItems: () => Promise.resolve(true),
}))
vi.mock('~/features/events/server/apply-workbook-proposal.server', async importOriginal => {
  const actual = await importOriginal<typeof import('~/features/events/server/apply-workbook-proposal.server')>()
  return {
    ...actual,
    applyWorkbookProposal: () => {
      if (state.outcome === 'changed') throw new actual.WorkbookProposalChangedError()
      if (state.outcome === 'stale') return Promise.resolve({ outcome: 'stale' })
      return Promise.resolve({
        outcome: 'applied',
        counts: { fill: 1, retype: 0, add: 0, remove: 0, placed: 0, templateTyped: 0 },
      })
    },
  }
})

const m = await import('~/i18n/paraglide/messages')
const { Permission } = await import('~/shared/types/permission')
const { formRequest, routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./edit')

const URL = 'https://unitae.example.test/programs/events/40/edit'
const DECISIONS = JSON.stringify({ fingerprint: 'invented-fingerprint', keep: [], place: {} })

async function validate() {
  const request = formRequest(URL, { intent: 'apply-workbook', decisions: DECISIONS })
  return (await action({
    request,
    params: { eventId: '40' },
    context: routeContext([Permission.CanManagePrograms]),
  } as never)) as {
    data: unknown
  }
}

beforeEach(() => {
  flashed.length = 0
  state.outcome = null
})

describe('the workbook apply through the editor action', () => {
  it('answers a proposal the programme changed under the apply with the stale message, on the bar', async () => {
    state.outcome = 'changed'
    const result = await validate()
    expect(result.data).toEqual({ error: m.programs_edit_workbook_stale() })
    expect(flashed).toEqual([])
  })

  it('answers a stale proposal the same way', async () => {
    state.outcome = 'stale'
    const result = await validate()
    expect(result.data).toEqual({ error: m.programs_edit_workbook_stale() })
    expect(flashed).toEqual([])
  })

  it('answers a validated proposal with its success message, and closes the bar', async () => {
    state.outcome = 'applied'
    const result = await validate()
    expect(result.data).toEqual({ ok: true, message: m.programs_edit_workbook_applied() })
  })
})
