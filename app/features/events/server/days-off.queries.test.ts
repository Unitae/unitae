import { beforeEach, describe, expect, it, vi } from 'vitest'

const { conflicts, itemReads } = vi.hoisted(() => ({
  conflicts: { calls: [] as unknown[][], rows: [] as unknown[] },
  // The item reads, by the schedule kind they answer: the stand-in keys item-mock.ts names (its contract, not the
  // tables; the readers query db.item).
  itemReads: { parts: vi.fn(), services: vi.fn() },
}))

vi.mock('~/features/events/server/list-user-conflicts-in-range.server', () => ({
  listUserConflictsInRange: (...args: unknown[]) => {
    conflicts.calls.push(args)
    return Promise.resolve(conflicts.rows)
  },
}))

vi.mock('~/shared/infra/db.server', async () => {
  const { withItemMock } = await import('~/tests/helpers/item-mock')
  return {
    unscopedDb: withItemMock({
      event: { findMany: vi.fn(), findFirst: vi.fn() },
      absence: { findMany: vi.fn(), findFirst: vi.fn() },
      eventPart: { findMany: itemReads.parts },
      eventServicePart: { findMany: itemReads.services },
    }),
  }
})

const { listCongregationAbsences, listMyAbsences } = await import('./days-off.queries')
const { unscopedDb: db } = await import('~/shared/infra/db.server')

const NOW = new Date('2026-11-11T12:00:00Z')
const current = { id: 1, startDate: new Date('2026-11-09T23:00:00Z'), endDate: new Date('2026-11-13T22:59:59.999Z') }
const later = { id: 2, startDate: new Date('2026-12-20T23:00:00Z'), endDate: new Date('2027-01-03T22:59:59.999Z') }

beforeEach(() => {
  vi.resetAllMocks()
  conflicts.calls = []
  conflicts.rows = []
})

describe('listMyAbsences', () => {
  it('gives each upcoming absence the assignments that fall during it', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([current, later] as never)
    conflicts.rows = [
      {
        eventDate: new Date('2026-11-12T18:00:00Z'),
        assignmentName: 'Lecture de la Bible',
        responsibleName: 'Jean M.',
      },
      { eventDate: new Date('2026-12-27T09:00:00Z'), assignmentName: 'Discours public', responsibleName: null },
    ]

    const result = await listMyAbsences(db, { accountId: 12, memberId: 5, congregationId: 1, now: NOW })

    expect(result.map(a => [a.id, a.conflicts.map(c => c.assignmentName)])).toEqual([
      [1, ['Lecture de la Bible']],
      [2, ['Discours public']],
    ])
  })

  it('asks for the assignments of the whole span at once', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([current, later] as never)

    await listMyAbsences(db, { accountId: 12, memberId: 5, congregationId: 1, now: NOW })

    expect(conflicts.calls).toEqual([[db, 5, current.startDate, later.endDate]])
  })

  it('looks for no assignment for an account without a member, which cannot hold any', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([current] as never)

    const result = await listMyAbsences(db, { accountId: 12, memberId: null, congregationId: 1, now: NOW })

    expect(result[0].conflicts).toEqual([])
    expect(conflicts.calls).toEqual([])
  })
})

describe('listCongregationAbsences', () => {
  const FROM = new Date('2026-11-08T23:00:00Z')
  const TO = new Date('2026-12-31T22:59:59.999Z')
  const declared = new Date('2026-11-02T10:00:00Z')
  // The person away: their record when they have one, and the account that declared the absence.
  const owner = (memberId: number | null, firstname: string, lastname: string) => ({
    member: memberId == null ? null : { id: memberId, firstname, lastname },
    account: { firstname: `${firstname} (compte)`, lastname: `${lastname} (compte)` },
  })
  const meeting = (id: number, startDate: string, templateId: number | null = 4, status = 'released') => ({
    id,
    startDate: new Date(startDate),
    endDate: new Date(new Date(startDate).getTime() + 2 * 60 * 60 * 1000),
    templateId,
    status,
  })
  // Élodie (member 5) is away 10–13 Nov; Paul (member 7) 21 Dec – 3 Jan.
  const elodie = { ...current, createdAt: declared, ...owner(5, 'Élodie', 'Martin') }
  const paul = { ...later, createdAt: declared, ...owner(7, 'Paul', 'Roux') }

  // Regression: the page offered people by member id and filtered absences by the account that declared them, so
  // picking someone matched nobody. An absence now names its person by their member record.
  it('names the person away by their member record, not by the account that declared the absence', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([elodie] as never)
    vi.mocked(itemReads.parts).mockResolvedValue([])
    vi.mocked(itemReads.services).mockResolvedValue([])

    const [absence] = await listCongregationAbsences(db, {
      viewer: { prepares: true },
      congregationId: 1,
      from: FROM,
      to: TO,
    })

    expect(absence).toMatchObject({ id: 1, memberId: 5, firstname: 'Élodie', lastname: 'Martin', declaredAt: declared })
  })

  // Whether its schedule is published already: red once people rely on it, orange while it is a draft.
  it('gives each absence the flagged assignments of its own person that fall during it', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([elodie, paul] as never)
    vi.mocked(itemReads.parts).mockResolvedValue([
      {
        id: 12,
        name: 'Lecture de la Bible',
        assigneeId: 5,
        assistantId: null,
        hasConflict: true,
        event: meeting(31, '2026-11-12T18:00:00Z'),
        schedule: { status: 'published', scheduleTemplate: { responsibleRoleId: 4 } },
      },
      // Élodie's part the week after her absence: not during it.
      {
        id: 13,
        name: 'Prière',
        assigneeId: 5,
        assistantId: null,
        hasConflict: true,
        event: meeting(32, '2026-11-19T18:00:00Z'),
        schedule: { status: 'published', scheduleTemplate: { responsibleRoleId: 4 } },
      },
      // Paul as the assistant of someone else's part.
      {
        id: 14,
        name: 'Démonstration',
        assigneeId: 9,
        assistantId: 7,
        hasConflict: true,
        event: meeting(40, '2026-12-27T09:00:00Z', null, 'draft'),
        schedule: { status: 'draft', scheduleTemplate: null },
      },
    ] as never)
    vi.mocked(itemReads.services).mockResolvedValue([
      {
        id: 7,
        name: 'Sonorisation',
        assigneeId: 7,
        event: meeting(39, '2026-12-24T18:00:00Z'),
        schedule: { status: 'published', scheduleTemplate: { responsibleRoleId: 6 } },
      },
    ] as never)

    const result = await listCongregationAbsences(db, {
      viewer: { prepares: true },
      congregationId: 1,
      from: FROM,
      to: TO,
    })

    expect(result.map(a => [a.id, a.conflicts])).toEqual([
      [
        1,
        [
          {
            kind: 'part',
            id: 12,
            name: 'Lecture de la Bible',
            eventId: 31,
            eventDate: new Date('2026-11-12T18:00:00Z'),
            responsibleRoleId: 4,
            published: true,
          },
        ],
      ],
      [
        2,
        [
          {
            kind: 'service',
            id: 7,
            name: 'Sonorisation',
            eventId: 39,
            eventDate: new Date('2026-12-24T18:00:00Z'),
            responsibleRoleId: 6,
            published: true,
          },
          {
            kind: 'part',
            id: 14,
            name: 'Démonstration',
            eventId: 40,
            eventDate: new Date('2026-12-27T09:00:00Z'),
            responsibleRoleId: null,
            published: false,
          },
        ],
      ],
    ])
  })

  // The old page ran two queries per absence.
  // The flag follows the item's own schedule, not its event's status: a part in a draft schedule of a released event,
  // or a part in no schedule, is not published.
  // A part held in two rooms (parallel rooms): its conflict is the flagged room's, never the other room's people.
  it('gives a conflict to the person of a flagged room only, not to someone away in another room of the part', async () => {
    const both = { ...elodie, endDate: paul.endDate }
    vi.mocked(db.absence.findMany).mockResolvedValue([both, { ...paul, startDate: elodie.startDate }] as never)
    vi.mocked(itemReads.parts).mockResolvedValue([
      {
        id: 12,
        name: 'Lecture',
        event: meeting(31, '2026-11-12T18:00:00Z'),
        schedule: { status: 'published' },
        rooms: [
          { assigneeId: 5, assistantId: null, hasConflict: true },
          { assigneeId: 7, assistantId: null, hasConflict: false },
        ],
      },
    ] as never)
    vi.mocked(itemReads.services).mockResolvedValue([])

    const result = await listCongregationAbsences(db, {
      viewer: { prepares: true },
      congregationId: 1,
      from: FROM,
      to: TO,
    })

    expect(result.map(absence => [absence.memberId, absence.conflicts.map(each => each.id)])).toEqual([
      [5, [12]],
      [7, []],
    ])
  })

  it("takes « published » from the assignment's own schedule", async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([elodie] as never)
    vi.mocked(itemReads.parts).mockResolvedValue([
      {
        id: 12,
        name: 'Lecture',
        assigneeId: 5,
        assistantId: null,
        hasConflict: true,
        event: meeting(31, '2026-11-12T18:00:00Z'),
        schedule: { status: 'draft' },
      },
      {
        id: 15,
        name: 'Prière',
        assigneeId: 5,
        assistantId: null,
        hasConflict: true,
        event: meeting(33, '2026-11-12T19:00:00Z'),
        schedule: null,
      },
    ] as never)
    vi.mocked(itemReads.services).mockResolvedValue([])

    const [absence] = await listCongregationAbsences(db, {
      viewer: { prepares: true },
      congregationId: 1,
      from: FROM,
      to: TO,
    })

    expect(absence?.conflicts.map(conflict => [conflict.id, conflict.published])).toEqual([
      [12, false],
      [15, false],
    ])
  })

  it('reads the flagged assignments of everyone away in one query per kind', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([elodie, paul] as never)
    vi.mocked(itemReads.parts).mockResolvedValue([])
    vi.mocked(itemReads.services).mockResolvedValue([])

    await listCongregationAbsences(db, { viewer: { prepares: true }, congregationId: 1, from: FROM, to: TO })

    expect(vi.mocked(itemReads.parts).mock.calls).toHaveLength(1)
    expect(vi.mocked(itemReads.services).mock.calls).toHaveLength(1)
  })

  it('looks for no assignment when nobody away has a member, which alone can hold one', async () => {
    vi.mocked(db.absence.findMany).mockResolvedValue([{ ...elodie, ...owner(null, 'Admin', 'Compte') }] as never)

    const [absence] = await listCongregationAbsences(db, {
      viewer: { prepares: true },
      congregationId: 1,
      from: FROM,
      to: TO,
    })

    expect(absence).toMatchObject({ memberId: null, firstname: 'Admin (compte)', conflicts: [] })
    expect(vi.mocked(itemReads.parts).mock.calls).toHaveLength(0)
  })
})
