import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /programs/workbook: whoever may edit a midweek programme's schedules keeps the workbook the browser read; anyone
// else is refused and nothing is kept; a body that is not JSON, or not a workbook, is refused as malformed. The store
// is a fake that records what it keeps, and the rule is switched per case: nothing here reaches a database.

const { kept, state } = vi.hoisted(() => ({
  kept: [] as { issue: string; weeks: number; unreadWeeks: string[] }[],
  state: { mayEdit: true },
}))

vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, run: (db: unknown, congregationId: number) => unknown) => run({}, 1),
}))
vi.mock('~/features/events/server/schedule-rights.server', () => ({
  canEditProgrammeSchedules: vi.fn(() => Promise.resolve(state.mayEdit)),
}))
vi.mock('~/features/workbook/server/save-workbook.server', () => ({
  saveWorkbook: vi.fn((_db: unknown, workbook: { issue: string; weeks: unknown[]; unreadWeeks: string[] }) => {
    kept.push({ issue: workbook.issue, weeks: workbook.weeks.length, unreadWeeks: workbook.unreadWeeks })
    return Promise.resolve({ issue: workbook.issue, weeks: workbook.weeks.length })
  }),
}))

const { Permission } = await import('~/shared/types/permission')
const { routeContext } = await import('~/tests/helpers/route-action')
const { action } = await import('./workbook')

const URL = 'https://unitae.example.test/programs/workbook'

/** An invented workbook: one week, one part, the Monday checked by the schema. */
const VALID = {
  issue: '2099-03',
  language: 'fr',
  weeks: [
    {
      start: '2099-03-02',
      reading: 'LIVRE IMAGINAIRE 1-2',
      parts: [{ number: 1, section: 'treasures', title: 'Sujet imaginaire', minutes: 10, kind: 'talk' }],
    },
  ],
}

function post(body: BodyInit) {
  return new Request(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
}

/** The status an action answered with: a refusal is `data(…, { status })`, a success a plain object. */
async function run(request: Request, permissions: Parameters<typeof routeContext>[0] = [Permission.CanManagePrograms]) {
  const result = (await action({ request, params: {}, context: routeContext(permissions) } as never)) as unknown
  const status = (result as { init?: { status?: number } | null } | null)?.init?.status ?? 200
  return { status, result }
}

beforeEach(() => {
  kept.length = 0
  state.mayEdit = true
})

describe('POST /programs/workbook', () => {
  it('keeps an accepted workbook for a reader who may edit the programme', async () => {
    const { status, result } = await run(post(JSON.stringify(VALID)))
    expect(status).toBe(200)
    expect(result).toEqual({ ok: true, issue: '2099-03', weeks: 1 })
    expect(kept).toEqual([{ issue: '2099-03', weeks: 1, unreadWeeks: [] }])
  })

  it('keeps the weeks the read could not make out with the workbook, so their meetings can say so', async () => {
    const { status } = await run(post(JSON.stringify({ ...VALID, unreadWeeks: ['2099-03-09'] })))
    expect(status).toBe(200)
    expect(kept).toEqual([{ issue: '2099-03', weeks: 1, unreadWeeks: ['2099-03-09'] }])
  })

  it('refuses a reader who may not edit the program, and keeps nothing', async () => {
    state.mayEdit = false
    const { status } = await run(post(JSON.stringify(VALID)), [Permission.CanViewPrograms])
    expect(status).toBe(403)
    expect(kept).toEqual([])
  })

  it('refuses a body that is not JSON as malformed, and keeps nothing', async () => {
    const { status } = await run(post('issue=2099-03&language=fr'))
    expect(status).toBe(400)
    expect(kept).toEqual([])
  })

  it('refuses a workbook the schema rejects as malformed, and keeps nothing', async () => {
    const { status } = await run(post(JSON.stringify({ ...VALID, issue: 'March 2099' })))
    expect(status).toBe(400)
    expect(kept).toEqual([])
  })
})
