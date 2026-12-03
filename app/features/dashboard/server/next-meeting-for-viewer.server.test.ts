import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Permission } from '~/shared/types/permission'

vi.mock('./dashboard.server', () => ({ getNextMeeting: vi.fn() }))
vi.mock('./programme-board-visibility.server', () => ({ isProgrammeOnBoardFor: vi.fn() }))
vi.mock('~/features/events/server/schedule-rights.server', () => ({ canFillSchedule: vi.fn() }))
// Who they are, told apart: the meeting is read as them.
vi.mock('~/features/events/server/event-visibility.server', () => ({
  eventViewer: (_db: unknown, { account }: { account: { id: number; memberId: number | null } }) =>
    Promise.resolve({ prepares: false, memberId: account.memberId, groupIds: [], roleIds: [account.id] }),
}))

const { nextMeetingForViewer } = await import('./next-meeting-for-viewer.server')
const { getNextMeeting } = await import('./dashboard.server')
const { isProgrammeOnBoardFor } = await import('./programme-board-visibility.server')
const { canFillSchedule } = await import('~/features/events/server/schedule-rights.server')

const db = {} as never
const meeting = {
  id: 55,
  templateId: 9,
  name: 'Réunion de semaine',
  link: '/board/dynamic/3/viewer?eventId=55',
  eventParts: [
    { id: 10, name: 'Discours', hasConflict: false },
    { id: 11, name: 'Étude', hasConflict: true },
  ],
  eventServiceParts: [],
  userPartIds: [10],
  userServicePartIds: [],
}

function viewer(permissions: Permission[], audience: 'programmes' | 'board' | null) {
  return { accountId: 3, memberId: 42, congregationId: 1, permissions: new Set(permissions), audience }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getNextMeeting).mockResolvedValue(meeting as never)
  vi.mocked(canFillSchedule).mockResolvedValue(false)
  vi.mocked(isProgrammeOnBoardFor).mockResolvedValue(false)
})

// Fills this meeting's parts, what assign-part asks: a viewer who fills only its duties does not act here.
function fillsThisMeetingsParts() {
  vi.mocked(canFillSchedule).mockImplementation((async (...args: unknown[]) => {
    const [, , , event, kind] = args as [unknown, unknown, unknown, { id: number }, string]
    return event.id === meeting.id && kind === 'part'
  }) as never)
}

describe('nextMeetingForViewer', () => {
  it('reads the meeting as the viewer: one that is not for them is not their next (D35)', async () => {
    vi.mocked(getNextMeeting).mockImplementation((async (...args: unknown[]) => {
      const reader = args[3] as { memberId: number | null; roleIds: number[] }
      return reader.memberId === 42 && reader.roleIds.includes(3) ? meeting : null
    }) as never)
    expect(await nextMeetingForViewer(db, viewer([Permission.CanViewBoard], 'board'))).not.toBeNull()
    const another = { ...viewer([Permission.CanViewBoard], 'board'), memberId: 43 }
    expect(await nextMeetingForViewer(db, another)).toBeNull()
  })

  it('shows a board reader the schedule they can read on the board, without absence flags', async () => {
    vi.mocked(isProgrammeOnBoardFor).mockResolvedValue(true)
    const result = await nextMeetingForViewer(db, viewer([Permission.CanViewBoard], 'board'))
    expect(result?.showCard).toBe(true)
    expect(result?.canAct).toBe(false)
    expect(result?.link).toBe('/board/dynamic/3/viewer?eventId=55')
    expect(result?.meeting.eventParts.map(p => [p.id, p.hasConflict])).toEqual([
      [10, false],
      [11, false],
    ])
  })

  it('keeps the schedule from a board reader whose board does not show this programme', async () => {
    const result = await nextMeetingForViewer(db, viewer([Permission.CanViewBoard], 'board'))
    expect(result?.showCard).toBe(false)
    expect(result?.meeting.eventParts.map(p => p.id)).toEqual([10])
  })

  it('shows a programme reader the schedule, linked to the programme page, without absence flags', async () => {
    const result = await nextMeetingForViewer(db, viewer([Permission.CanViewPrograms], 'programmes'))
    expect(result?.showCard).toBe(true)
    expect(result?.link).toBe('/programs/events/55')
    expect(result?.meeting.eventParts.some(p => p.hasConflict)).toBe(false)
  })

  it('gives whoever may fill this meeting its absence flags and the way to act', async () => {
    fillsThisMeetingsParts()
    const result = await nextMeetingForViewer(
      db,
      viewer([Permission.CanViewPrograms, Permission.CanAssignProgramParts], 'programmes'),
    )
    expect(result?.canAct).toBe(true)
    expect(result?.meeting.eventParts.find(p => p.id === 11)?.hasConflict).toBe(true)
  })

  it('never lets someone act on a meeting whose programmes they cannot open', async () => {
    vi.mocked(isProgrammeOnBoardFor).mockResolvedValue(true)
    fillsThisMeetingsParts()
    const result = await nextMeetingForViewer(db, viewer([Permission.CanViewBoard], 'board'))
    expect(result?.canAct).toBe(false)
  })

  it('still hands the urgent list their own parts when they read no schedule at all', async () => {
    const result = await nextMeetingForViewer(db, viewer([], null))
    expect(result?.showCard).toBe(false)
    expect(result?.meeting.eventParts.map(p => p.id)).toEqual([10])
  })

  it('returns nothing when no meeting is coming', async () => {
    vi.mocked(getNextMeeting).mockResolvedValue(null)
    expect(await nextMeetingForViewer(db, viewer([Permission.CanViewPrograms], 'programmes'))).toBeNull()
  })
})
