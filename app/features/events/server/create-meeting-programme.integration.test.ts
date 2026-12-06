import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// What a mocked client cannot vouch for: the empty-meeting filters (no part, no service, no attendance) as Prisma and
// RLS read them under the runtime role, a meeting moved by hand, and creating a meeting's programme once.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { createMeetingProgramme } = await import('./create-meeting-programme.server')
const { listProgrammes } = await import('./programme-list.queries')
const { ProgrammeExistsError } = await import('./programme-creation.server')
const { updateEvent } = await import('./event-parts.server')

const PARIS = 'Europe/Paris'
// Monday 16 November 2026, 10:00 in Paris.
const NOW = new Date('2026-11-16T09:00:00Z')
const ts = Date.now()
let congregationId: number
let templateId: number
let actorId: number
const ids: Record<string, number> = {}

// The seeded Tuesday at 19:00 Paris.
const tuesday = (day: string) => ({ startDate: new Date(`${day}T18:00:00Z`), endDate: new Date(`${day}T19:45:00Z`) })

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Empty ${ts}`, slug: `empty-${ts}`, active: true } })
  ).id
  await withScope(congregationId, async tx => {
    actorId = (
      await tx.userAccount.create({ data: { email: `empty-${ts}@test.invalid`, password: 'x', congregationId } })
    ).id
    templateId = (
      await tx.eventTemplate.create({ data: { name: 'Réunion de semaine', key: `midweek-${ts}`, congregationId } })
    ).id
    // The type's programme: its one part is a template item of the programme template it links (D2).
    const programme = await tx.scheduleTemplate.create({
      data: { name: 'Réunion de semaine', kind: 'programme', congregationId },
    })
    await tx.templateItem.create({
      data: { name: 'Joyaux', section: '', track: '', order: 1, scheduleTemplateId: programme.id, congregationId },
    })
    await tx.eventKindScheduleTemplate.create({
      data: { eventKindId: templateId, scheduleTemplateId: programme.id, order: 0, congregationId },
    })
    // The job's meetings: no author, nothing on them.
    const meeting = (day: string, extra: object = {}) =>
      tx.event.create({
        data: {
          name: 'Réunion de semaine',
          templateId,
          origin: 'job',
          congregationId,
          ...tuesday(day),
          ...extra,
        },
      })
    ids.week1 = (await meeting('2026-11-17')).id
    // Counted already.
    ids.counted = (await meeting('2026-12-08')).id
    await tx.attendance.create({ data: { eventId: ids.counted, inPerson: 80, congregationId } })
    // One with its programme.
    // One with its programme: its part written with its schedule.
    ids.prepared = (
      await writeFixtureEvent(
        tx as never,
        congregationId,
        {
          name: 'Réunion de semaine',
          templateId,
          createdById: actorId,
          startDate: new Date('2026-12-03T18:00:00Z'),
          endDate: new Date('2026-12-03T19:45:00Z'),
        },
        { schedules: [{ kind: 'programme' }], items: [{ name: 'Joyaux', kind: 'programme' }] },
      )
    ).eventId
  })
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.auditLog.deleteMany({})
      await tx.item.deleteMany({})
      await tx.schedule.deleteMany({})
      await tx.event.deleteMany({})
      await tx.eventKindScheduleTemplate.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

describe('meetings created ahead, against the database', () => {
  // Made by hand, its author's account since deleted: « Créer le programme » names whoever prepares it, keeps its day.
  it('names whoever gives a hand-made meeting without an author its programme, leaving it where it is', async () => {
    const day = tuesday('2027-01-12')
    const id = await withScope(congregationId, async tx => {
      const meeting = await tx.event.create({
        data: { name: 'Réunion déplacée', templateId, origin: 'manual', congregationId, ...day },
      })
      await createMeetingProgramme(tx, meeting.id, { congregationId, timezone: PARIS, actorId })
      return meeting.id
    })

    const prepared = await withScope(congregationId, tx =>
      tx.event.findFirst({ where: { id }, select: { name: true, startDate: true, createdById: true, origin: true } }),
    )
    expect(prepared).toEqual({
      name: 'Réunion déplacée',
      startDate: day.startDate,
      createdById: actorId,
      origin: 'manual',
    })
    await withScope(congregationId, tx => tx.event.delete({ where: { id } }))
  })

  it('makes a meeting the job created someone’s once they move it by hand', async () => {
    const id = await withScope(congregationId, async tx => {
      const meeting = await tx.event.create({
        data: { name: 'Réunion', templateId, origin: 'job', congregationId, ...tuesday('2027-01-05') },
      })
      await updateEvent(tx, meeting.id, congregationId, tuesday('2027-01-06'), actorId)
      return meeting.id
    })

    const moved = await withScope(congregationId, tx =>
      tx.event.findFirst({ where: { id }, select: { origin: true, createdById: true } }),
    )
    expect(moved).toEqual({ origin: 'manual', createdById: actorId })
    await withScope(congregationId, tx => tx.event.delete({ where: { id } }))
  })

  it('lists the empty meetings as waiting for their programme, and not the prepared or counted ones', async () => {
    const rows = await withScope(congregationId, tx =>
      listProgrammes(tx, {
        viewer: { prepares: true },
        congregationId,
        from: NOW,
        to: new Date('2026-12-31T00:00:00Z'),
      }),
    )
    const awaiting = Object.fromEntries(rows.map(row => [row.id, row.awaitingProgramme]))

    expect(awaiting).toMatchObject({ [ids.week1]: true, [ids.prepared]: false })
  })

  it('creates a meeting’s programme once, recording who prepared it', async () => {
    const created = await withScope(congregationId, tx =>
      createMeetingProgramme(tx, ids.week1, { congregationId, timezone: PARIS, actorId }),
    )
    expect(created).toEqual({ id: ids.week1, templateId, day: '2026-11-17' })

    const event = await withScope(congregationId, tx =>
      tx.event.findFirst({
        where: { id: ids.week1 },
        select: { createdById: true, origin: true, _count: { select: { items: true } } },
      }),
    )
    // Prepared by someone: theirs from now on, even emptied again or once their account goes.
    expect(event).toEqual({ createdById: actorId, origin: 'manual', _count: { items: 1 } })

    await expect(
      withScope(congregationId, tx =>
        createMeetingProgramme(tx, ids.week1, { congregationId, timezone: PARIS, actorId }),
      ),
    ).rejects.toBeInstanceOf(ProgrammeExistsError)
  })
})
