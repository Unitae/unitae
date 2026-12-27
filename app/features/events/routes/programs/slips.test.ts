import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudentSlip } from '~/features/events/model/student-slip'

const currentAccountContext = Symbol('currentAccountContext')
const permissionsContext = Symbol('permissionsContext')
const congregationContext = Symbol('congregationContext')
vi.mock('~/shared/auth/route-context.server', () => ({
  currentAccountContext,
  permissionsContext,
  congregationContext,
  requirePermission: (permissions: Set<string>, permission: string) => {
    if (!permissions.has(permission)) throw new Response(null, { status: 302, headers: { Location: '/' } })
  },
  withScopeFromContext: (_context: unknown, fn: (db: unknown) => unknown) => fn({}),
}))
vi.mock('~/features/events/server/event-visibility.server', () => ({ eventViewerOf: vi.fn(async () => ({})) }))
const listStudentSlips = vi.fn()
vi.mock('~/features/events/server/student-slips.server', () => ({ listStudentSlips }))
const renderPdfResponse = vi.fn()
vi.mock('~/shared/infra/pdf.server', () => ({ renderPdfResponse }))
vi.mock('~/shared/domain/demo-mode.server', () => ({ isDemoCongregation: () => false }))

const { Permission } = await import('~/shared/types/permission')
const m = await import('~/i18n/paraglide/messages')
const { loader: ofSelection } = await import('./slips')
const { loader: ofMeeting } = await import('./events/slips')

const student = { ...{ id: 4, name: 'Lecture', section: 'Joyaux', order: 1, track: '', trackOrder: null } }
const meeting = (day: string) => ({
  startDate: new Date(`${day}T18:00:00Z`),
  // The slip is numbered among every part, not among the slips.
  eventParts: [{ ...student, id: 3, order: 0 }, student],
  slips: [{ ...student, assignee: { firstname: 'Marc', lastname: 'Dupont' }, assistant: null }],
})

const context = (permissions = new Set([Permission.CanViewPrograms])) => ({
  get: (key: symbol) => {
    if (key === permissionsContext) return permissions
    if (key === congregationContext) return { timezone: 'Europe/Paris' }
    return { id: 1, congregationId: 10 }
  },
})
const select = async (events: string, permissions?: Set<never>) =>
  ofSelection({
    request: new Request(`https://lyon.unitae.app/programs/slips?events=${events}`),
    context: context(permissions),
  } as never)
const open = async () => ofMeeting({ params: { eventId: '12' }, context: context() } as never)
const printed = () => {
  const [document, filename] = renderPdfResponse.mock.calls[0] ?? []
  const slips = document.props.slips.map((slip: StudentSlip) => [slip.name, slip.partNumber, slip.date.includes('24')])
  return { slips, filename }
}

/** What the service was asked, and with which rights: the reader's own, no more. */
const asked = () => {
  const { can, viewer: _viewer, ...rest } = listStudentSlips.mock.calls[0]?.[1] ?? {}
  return { ...rest, rights: [Permission.CanViewPrograms, Permission.CanAssignProgramParts].map(can) }
}

beforeEach(() => {
  vi.clearAllMocks()
  renderPdfResponse.mockResolvedValue(new Response('%PDF'))
})

describe('the S-89 slips of a selection', () => {
  it('prints every meeting’s slips in one PDF, named after the days it covers', async () => {
    listStudentSlips.mockResolvedValue([meeting('2026-11-03'), meeting('2026-11-24')])

    expect((await select('12,15')).status).toBe(200)
    expect(asked()).toEqual({ userId: 1, congregationId: 10, eventIds: [12, 15], rights: [true, false] })
    expect(renderPdfResponse).toHaveBeenCalledTimes(1)
    expect(printed()).toEqual({
      slips: [
        ['Marc Dupont', 2, false],
        ['Marc Dupont', 2, true],
      ],
      filename: `${m.slip_pdf_filename()}-2026-11-03_2026-11-24.pdf`,
    })
  })

  it('says why there is no file: nothing to print, too many meetings, a broken address', async () => {
    listStudentSlips.mockResolvedValue([])
    expect((await select('12')).status).toBe(404)
    listStudentSlips.mockResolvedValue('too-many')
    expect((await select('12')).status).toBe(422)
    expect((await select('x')).status).toBe(400)
    expect(renderPdfResponse).not.toHaveBeenCalled()
  })

  it('refuses a reader without the programmes', async () => {
    await expect(select('12', new Set())).rejects.toMatchObject({ status: 302 })
    expect(listStudentSlips).not.toHaveBeenCalled()
  })
})

describe('the S-89 slips of one meeting', () => {
  it('prints them, named after its day', async () => {
    listStudentSlips.mockResolvedValue([meeting('2026-11-03')])
    await open()
    expect(asked()).toEqual({ userId: 1, congregationId: 10, eventIds: [12], rights: [true, false] })
    expect(printed().filename).toBe(`${m.slip_pdf_filename()}-2026-11-03.pdf`)
  })

  it('goes back to the meeting when there is none', async () => {
    listStudentSlips.mockResolvedValue([])
    const refused = await open().catch((response: Response) => response)
    expect(refused.headers.get('Location')).toBe('/programs/events/12')
  })
})
