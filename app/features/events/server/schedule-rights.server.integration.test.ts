import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'
import { setScheduleResponsible } from '~/tests/helpers/schedule-responsible'

// The rights per schedule, one `describe` per row of the rights table.
// A schedule's responsible is the role its template names (ScheduleTemplate.responsibleRoleId, the one Réglages writes); the congregation-wide rights reach every schedule. Against the database, in a
// congregation of its own with the default templates, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { createProgrammeOnDay } = await import('./programme-creation.server')
const {
  canChangeEvent,
  canChangeEventsOfKind,
  canDeleteEvent,
  canFillSchedule,
  canFillSomeSchedule,
  canPublishEvent,
  filterEventsByRight,
  responsibleKindIds,
  scheduleRightsFor,
  answersForASchedule,
  mayPublishInBulk,
  canEditKindSettings,
  canEditProgrammeSchedules,
} = await import('./schedule-rights.server')

class Rollback extends Error {}

type Can = (permission: Permission) => boolean
const nothing: Can = () => false
const only =
  (...held: Permission[]): Can =>
  permission =>
    held.includes(permission)

interface Fixture {
  db: TransactionClient
  congregationId: number
  /** Accounts: one per responsible role, and one holding no role. */
  programmeLead: number
  dutyLead: number
  nobody: number
  /** The weekend kind's schedules' only responsible. */
  weekendLead: number
  /** The midweek kind's own responsible, answering for none of its schedules. */
  kindLead: number
  /** The midweek kind, its programme and duty schedule templates carrying the two roles. */
  midweekId: number
  /** The weekend kind, whose responsible the fixture names as the programme role alone. */
  weekendId: number
  actorId: number
  /** A midweek meeting with its programme and duties, made as the app makes it. */
  meeting: { id: number; templateId: number | null }
}

async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rights-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const db = tx as unknown as TransactionClient
        const account = async (name: string, roleId?: number) => {
          const { id } = await tx.userAccount.create({
            data: { email: `${name}-${stamp}@test.com`, password: 'x', congregationId },
          })
          if (roleId != null) await tx.userRoleAssignment.create({ data: { userId: id, roleId, congregationId } })
          return id
        }
        const actorId = await account('admin')
        await seedDefaultTemplates(db, congregationId, 'fr')
        const programmeRole = await tx.role.create({ data: { key: `p-${stamp}`, name: 'p', congregationId } })
        const dutyRole = await tx.role.create({ data: { key: `d-${stamp}`, name: 'd', congregationId } })
        const midweekId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })).id
        // As Réglages names them: a role per scope on the template (the services one on the duties alone; without it the
        // duties have no responsible).
        for (const [roleId, scope] of [
          [programmeRole.id, 'programme'],
          [dutyRole.id, 'service'],
        ] as const) {
          await setScheduleResponsible(db, midweekId, roleId, congregationId, scope as never)
        }
        const weekendId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'weekend-meeting' } })).id
        const weekendRole = await tx.role.create({ data: { key: `w-${stamp}`, name: 'w', congregationId } })
        // The weekend's lead answers for both its schedules.
        for (const scope of ['programme', 'service'] as const) {
          await setScheduleResponsible(db, weekendId, weekendRole.id, congregationId, scope as never)
        }
        // The midweek kind's own responsible: a role of its own, answering for none of its schedules.
        const kindRole = await tx.role.create({ data: { key: `k-${stamp}`, name: 'k', congregationId } })
        await tx.eventTemplate.update({ where: { id: midweekId }, data: { responsibleRoleId: kindRole.id } })
        const meeting = await createProgrammeOnDay(
          db,
          { templateId: midweekId, day: '2027-07-01' },
          { congregationId, timezone: 'Europe/Paris', actorId },
        )
        await fn({
          db,
          congregationId,
          programmeLead: await account('programme', programmeRole.id),
          dutyLead: await account('duty', dutyRole.id),
          nobody: await account('nobody'),
          midweekId,
          weekendId,
          actorId,
          weekendLead: await account('weekend', weekendRole.id),
          kindLead: await account('kind', kindRole.id),
          meeting: { id: meeting.id, templateId: midweekId },
        })
        throw new Rollback()
      },
      { timeout: 20_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('Fill a schedule (items, assignees): « Attribuer », « Gérer », or the responsible of its template', () => {
  // Several duties schedules on one meeting (each from its own template, with its own responsible): an action naming
  // its schedule asks for that one's responsible alone; one naming only the kind still asks for every one.
  it('lets each duties schedule’s responsible fill theirs alone, named by the schedule', async () => {
    await inCongregation(async ({ db, congregationId, dutyLead, programmeLead, meeting }) => {
      const visioRole = await db.role.create({ data: { key: `visio-${congregationId}`, name: 'v', congregationId } })
      const visio = await db.scheduleTemplate.create({
        data: { name: 'Visioconférence', kind: 'duty', responsibleRoleId: visioRole.id, congregationId },
      })
      const visioLead = (
        await db.userAccount.create({
          data: { email: `visio-${congregationId}@test.com`, password: 'x', congregationId },
        })
      ).id
      await db.userRoleAssignment.create({ data: { userId: visioLead, roleId: visioRole.id, congregationId } })
      const services = await db.schedule.findFirstOrThrow({ where: { eventId: meeting.id, kind: 'duty' } })
      const second = await db.schedule.create({
        data: {
          eventId: meeting.id,
          kind: 'duty',
          order: 2,
          name: 'Visioconférence',
          status: 'draft',
          scheduleTemplateId: visio.id,
          congregationId,
        },
      })
      const fill = (userId: number, scheduleId?: number) =>
        canFillSchedule(db, nothing, userId, meeting, 'service', congregationId, scheduleId)

      expect([await fill(dutyLead, services.id), await fill(dutyLead, second.id)]).toEqual([true, false])
      expect([await fill(visioLead, second.id), await fill(visioLead, services.id)]).toEqual([true, false])
      expect([await fill(dutyLead), await fill(visioLead)]).toEqual([false, false])
      // A schedule of another event, or of the other kind, is not this one's.
      const programme = await db.schedule.findFirstOrThrow({ where: { eventId: meeting.id, kind: 'programme' } })
      expect(await fill(dutyLead, programme.id)).toBe(false)
      // Opening the meeting (and seeing it listed) takes filling some duties schedule, not every one.
      expect([
        await canFillSomeSchedule(db, nothing, visioLead, meeting, 'service', congregationId),
        await canFillSomeSchedule(db, nothing, dutyLead, meeting, 'service', congregationId),
      ]).toEqual([true, true])
      // Listed, they open it, the draft duties schedule shown being theirs alone; not every duties schedule is theirs.
      const listed = (await scheduleRightsFor(db, nothing, visioLead, [meeting], congregationId)).rightsOf.get(
        meeting.id,
      )
      expect(listed).toMatchObject({ opensForDuties: true, canAssignServices: false, fillsDuties: [second.id] })
      // Named with the other kind's schedule, by that schedule's own responsible: still not a service's.
      expect(await fill(programmeLead, programme.id)).toBe(false)
      expect(await canFillSchedule(db, nothing, dutyLead, meeting, 'part', congregationId, services.id)).toBe(false)
    })
  })

  it('lets « Attribuer » and « Gérer » fill both schedules, holding no role', async () => {
    await inCongregation(async ({ db, congregationId, nobody, meeting }) => {
      for (const can of [only(Permission.CanAssignProgramParts), only(Permission.CanManagePrograms)]) {
        expect(await canFillSchedule(db, can, nobody, meeting, 'part', congregationId)).toBe(true)
        expect(await canFillSchedule(db, can, nobody, meeting, 'service', congregationId)).toBe(true)
      }
    })
  })

  it('lets each responsible fill the schedule of their template only', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, dutyLead, meeting }) => {
      expect(await canFillSchedule(db, nothing, programmeLead, meeting, 'part', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, programmeLead, meeting, 'service', congregationId)).toBe(false)
      expect(await canFillSchedule(db, nothing, dutyLead, meeting, 'service', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, dutyLead, meeting, 'part', congregationId)).toBe(false)
    })
  })

  it('refuses whoever holds neither a right nor the role, and « Publier » alone', async () => {
    await inCongregation(async ({ db, congregationId, nobody, meeting }) => {
      for (const can of [nothing, only(Permission.CanPublishPrograms)]) {
        expect(await canFillSchedule(db, can, nobody, meeting, 'part', congregationId)).toBe(false)
        expect(await canFillSchedule(db, can, nobody, meeting, 'service', congregationId)).toBe(false)
      }
    })
  })

  it('refuses a responsible on an event of another kind', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, dutyLead, weekendLead, weekendId, actorId }) => {
      const weekend = await createProgrammeOnDay(
        db,
        { templateId: weekendId, day: '2027-07-04' },
        { congregationId, timezone: 'Europe/Paris', actorId },
      )
      const event = { id: weekend.id, templateId: weekendId }
      for (const lead of [programmeLead, dutyLead]) {
        expect(await canFillSchedule(db, nothing, lead, event, 'part', congregationId)).toBe(false)
        expect(await canFillSchedule(db, nothing, lead, event, 'service', congregationId)).toBe(false)
      }
      // The weekend's lead is named on both scopes: both schedules are theirs.
      expect(await canFillSchedule(db, nothing, weekendLead, event, 'part', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, weekendLead, event, 'service', congregationId)).toBe(true)
    })
  })

  // Decided 2026-11-24: the duties answer to their own responsible only; without one they are the managers'.
  it('leaves the duties of a kind naming a programme responsible alone to the managers', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, weekendLead, weekendId } = fixture
      await setScheduleResponsible(db, weekendId, null, congregationId, 'service' as never)
      const event = await weekendMeeting(fixture)

      expect(await canFillSchedule(db, nothing, weekendLead, event, 'part', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, weekendLead, event, 'service', congregationId)).toBe(false)
      // The whole meeting asks for every schedule's responsible.
      expect(await canDeleteEvent(db, nothing, weekendLead, event, congregationId)).toBe(false)
      expect(await canPublishEvent(db, nothing, weekendLead, event, congregationId)).toBe(false)
    })
  })

  it('goes by the template the event’s schedule uses, not the one its kind suggests', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, weekendLead, weekendId, meeting }) => {
      const weekendProgramme = await db.scheduleTemplate.findFirstOrThrow({
        where: { kind: 'programme', eventKinds: { some: { eventKindId: weekendId } } },
      })
      await db.schedule.updateMany({
        where: { eventId: meeting.id, kind: 'programme' },
        data: { scheduleTemplateId: weekendProgramme.id },
      })
      expect(await canFillSchedule(db, nothing, programmeLead, meeting, 'part', congregationId)).toBe(false)
      expect(await canFillSchedule(db, nothing, weekendLead, meeting, 'part', congregationId)).toBe(true)
    })
  })

  // Every writer makes one schedule of a kind today; once an event can hold two, a responsible of one must not fill
  // both until the routes name the schedule: they must answer for every schedule of the kind.
  it('asks a responsible to answer for every schedule of the kind when the event holds several', async () => {
    await inCongregation(async ({ db, congregationId, dutyLead, weekendId, meeting }) => {
      const weekendDuties = await db.scheduleTemplate.findFirstOrThrow({
        where: { kind: 'duty', eventKinds: { some: { eventKindId: weekendId } } },
      })
      await db.schedule.create({
        data: {
          eventId: meeting.id,
          kind: 'duty',
          name: 'Nettoyage',
          scheduleTemplateId: weekendDuties.id,
          order: 9,
          congregationId,
        },
      })
      expect(await canFillSchedule(db, nothing, dutyLead, meeting, 'service', congregationId)).toBe(false)
      expect(
        await canFillSchedule(db, only(Permission.CanAssignProgramParts), dutyLead, meeting, 'service', congregationId),
      ).toBe(true)
    })
  })

  it('reaches a schedule without a template through the congregation-wide rights only', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, nobody, meeting }) => {
      await db.schedule.updateMany({
        where: { eventId: meeting.id, kind: 'programme' },
        data: { scheduleTemplateId: null },
      })
      expect(await canFillSchedule(db, nothing, programmeLead, meeting, 'part', congregationId)).toBe(false)
      expect(
        await canFillSchedule(db, only(Permission.CanAssignProgramParts), nobody, meeting, 'part', congregationId),
      ).toBe(true)
    })
  })
})

// The row of filling a schedule names « Gérer »; « Attribuer » starts one too, since filling a schedule is what starts it.
describe('Add a schedule: « Attribuer », « Gérer », or the responsible of that schedule template', () => {
  it('lets a responsible start their schedule on an event of a kind suggesting its template', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, dutyLead, midweekId }) => {
      const bare = await db.event.create({
        data: {
          name: 'Réunion',
          startDate: new Date('2027-07-08T17:00:00Z'),
          endDate: new Date('2027-07-08T19:00:00Z'),
          templateId: midweekId,
          congregationId,
        },
      })
      const event = { id: bare.id, templateId: midweekId }
      expect(await canFillSchedule(db, nothing, programmeLead, event, 'part', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, programmeLead, event, 'service', congregationId)).toBe(false)
      expect(await canFillSchedule(db, nothing, dutyLead, event, 'service', congregationId)).toBe(true)
      expect(await canFillSchedule(db, nothing, dutyLead, event, 'part', congregationId)).toBe(false)
    })
  })

  it('leaves an event with no kind to the congregation-wide rights', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead }) => {
      const bare = await db.event.create({
        data: {
          name: 'Import',
          startDate: new Date('2027-07-15T17:00:00Z'),
          endDate: new Date('2027-07-15T19:00:00Z'),
          congregationId,
        },
      })
      const event = { id: bare.id, templateId: null }
      expect(await canFillSchedule(db, nothing, programmeLead, event, 'part', congregationId)).toBe(false)
      expect(
        await canFillSchedule(db, only(Permission.CanManagePrograms), programmeLead, event, 'part', congregationId),
      ).toBe(true)
    })
  })
})

describe('answersForASchedule: what opens bulk publishing', () => {
  it('says so of a schedule template’s responsible, never of a kind’s or someone answering for none', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, kindLead, nobody }) => {
      expect(await answersForASchedule(db, programmeLead, congregationId)).toBe(true)
      expect(await answersForASchedule(db, kindLead, congregationId)).toBe(false)
      expect(await answersForASchedule(db, nobody, congregationId)).toBe(false)
    })
  })
})

describe('canEditProgrammeSchedules: the midweek workbook’s pre-fill', () => {
  it('opens to « Gérer », and to the responsible of a programme-kind schedule template through its role', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, nobody }) => {
      expect(await canEditProgrammeSchedules(db, only(Permission.CanManagePrograms), nobody, congregationId)).toBe(true)
      expect(await canEditProgrammeSchedules(db, nothing, programmeLead, congregationId)).toBe(true)
    })
  })

  it('stays closed to the responsible of a duty-kind schedule template alone, and to someone holding no role', async () => {
    await inCongregation(async ({ db, congregationId, dutyLead, nobody }) => {
      expect(await canEditProgrammeSchedules(db, nothing, dutyLead, congregationId)).toBe(false)
      expect(await canEditProgrammeSchedules(db, nothing, nobody, congregationId)).toBe(false)
    })
  })

  it('stays closed to « Attribuer » alone: filling the programme’s items is not editing its pre-fill', async () => {
    await inCongregation(async ({ db, congregationId, nobody }) => {
      expect(await canEditProgrammeSchedules(db, only(Permission.CanAssignProgramParts), nobody, congregationId)).toBe(
        false,
      )
    })
  })
})

describe('mayPublishInBulk: « Publier », « Gérer », or a schedule template’s responsible', () => {
  it('opens to them, never to a kind’s responsible alone or someone answering for none', async () => {
    await inCongregation(async ({ db, congregationId, programmeLead, kindLead, nobody }) => {
      expect(await mayPublishInBulk(db, only(Permission.CanPublishPrograms), nobody, congregationId)).toBe(true)
      expect(await mayPublishInBulk(db, only(Permission.CanManagePrograms), nobody, congregationId)).toBe(true)
      expect(await mayPublishInBulk(db, nothing, programmeLead, congregationId)).toBe(true)
      expect(await mayPublishInBulk(db, nothing, kindLead, congregationId)).toBe(false)
      expect(await mayPublishInBulk(db, only(Permission.CanAssignProgramParts), nobody, congregationId)).toBe(false)
    })
  })
})

describe('canEditKindSettings: Réglages › Types d’évènement', () => {
  it('opens every kind to the templates’ managers, and a kind to its own responsible alone', async () => {
    await inCongregation(async ({ db, congregationId, kindLead, programmeLead, nobody, midweekId, weekendId }) => {
      const managesTemplates = only(Permission.CanManageProgramTemplates)
      expect(await canEditKindSettings(db, managesTemplates, nobody, weekendId, congregationId)).toBe(true)
      expect(await canEditKindSettings(db, nothing, kindLead, midweekId, congregationId)).toBe(true)
      expect(await canEditKindSettings(db, nothing, kindLead, weekendId, congregationId)).toBe(false)
      expect(await canEditKindSettings(db, nothing, programmeLead, midweekId, congregationId)).toBe(false)
      const managesPrograms = only(Permission.CanManagePrograms)
      expect(await canEditKindSettings(db, managesPrograms, nobody, midweekId, congregationId)).toBe(false)
    })
  })
})

/** A midweek event holding only the schedules named, of the kinds given (`[]`: a bare event). */
async function midweekEventWith(fixture: Fixture, kinds: ('programme' | 'duty')[], day: string) {
  const { db, congregationId, midweekId } = fixture
  const event = await db.event.create({
    data: {
      name: 'Réunion',
      startDate: new Date(`${day}T17:00:00Z`),
      endDate: new Date(`${day}T19:00:00Z`),
      templateId: midweekId,
      congregationId,
    },
  })
  for (const kind of kinds) {
    const template = await db.scheduleTemplate.findFirstOrThrow({
      where: { kind, eventKinds: { some: { eventKindId: midweekId } } },
    })
    await db.schedule.create({
      data: { eventId: event.id, kind, name: kind, scheduleTemplateId: template.id, congregationId },
    })
  }
  return { id: event.id, templateId: midweekId }
}

async function weekendMeeting({ db, congregationId, weekendId, actorId }: Fixture) {
  const weekend = await createProgrammeOnDay(
    db,
    { templateId: weekendId, day: '2027-07-04' },
    { congregationId, timezone: 'Europe/Paris', actorId },
  )
  return { id: weekend.id, templateId: weekendId }
}

describe('Create an event of a kind: « Gérer », or the kind’s own responsible', () => {
  it('names the kinds whose responsible the caller is, and none for a schedule template’s responsible', async () => {
    await inCongregation(
      async ({ db, congregationId, programmeLead, dutyLead, weekendLead, kindLead, nobody, midweekId }) => {
        expect(await responsibleKindIds(db, kindLead, congregationId)).toEqual([midweekId])
        // A schedule's responsible gets no event right from it.
        for (const lead of [programmeLead, dutyLead, weekendLead, nobody]) {
          expect(await responsibleKindIds(db, lead, congregationId)).toEqual([])
        }
      },
    )
  })
})

describe('Change its date, hours, fields, kind: the same', () => {
  it('answers by kind', async () => {
    await inCongregation(async ({ db, congregationId, dutyLead, kindLead, midweekId, weekendId }) => {
      expect(await canChangeEventsOfKind(db, nothing, kindLead, midweekId, congregationId)).toBe(true)
      expect(await canChangeEventsOfKind(db, nothing, kindLead, weekendId, congregationId)).toBe(false)
      expect(await canChangeEventsOfKind(db, nothing, kindLead, null, congregationId)).toBe(false)
      expect(await canChangeEventsOfKind(db, nothing, dutyLead, midweekId, congregationId)).toBe(false)
    })
  })

  it('lets « Gérer » and the kind’s responsible change it, and no schedule’s responsible', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead, dutyLead, weekendLead, kindLead, nobody, meeting } = fixture
      expect(await canChangeEvent(db, only(Permission.CanManagePrograms), nobody, meeting, congregationId)).toBe(true)
      expect(await canChangeEvent(db, nothing, kindLead, meeting, congregationId)).toBe(true)
      for (const lead of [programmeLead, dutyLead, weekendLead]) {
        expect(await canChangeEvent(db, nothing, lead, meeting, congregationId)).toBe(false)
      }
      expect(await canChangeEvent(db, nothing, weekendLead, await weekendMeeting(fixture), congregationId)).toBe(false)
      for (const can of [nothing, only(Permission.CanAssignProgramParts), only(Permission.CanPublishPrograms)]) {
        expect(await canChangeEvent(db, can, nobody, meeting, congregationId)).toBe(false)
      }
    })
  })

  it('leaves an event with no kind to « Gérer »', async () => {
    await inCongregation(async ({ db, congregationId, kindLead }) => {
      expect(await canChangeEvent(db, nothing, kindLead, { templateId: null }, congregationId)).toBe(false)
    })
  })
})

describe('Delete it: « Gérer », or the kind’s responsible', () => {
  it('lets the kind’s responsible delete any event of their kind, whatever it holds, and no schedule’s responsible', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead, dutyLead, weekendLead, kindLead, nobody, meeting } = fixture
      const programmeOnly = await midweekEventWith(fixture, ['programme'], '2027-07-22')
      const bare = await midweekEventWith(fixture, [], '2027-07-29')
      for (const event of [meeting, programmeOnly, bare]) {
        expect(await canDeleteEvent(db, nothing, kindLead, event, congregationId)).toBe(true)
        expect(await canDeleteEvent(db, only(Permission.CanManagePrograms), nobody, event, congregationId)).toBe(true)
        expect(await canDeleteEvent(db, nothing, programmeLead, event, congregationId)).toBe(false)
        expect(await canDeleteEvent(db, nothing, dutyLead, event, congregationId)).toBe(false)
      }
      expect(await canDeleteEvent(db, nothing, weekendLead, await weekendMeeting(fixture), congregationId)).toBe(false)
    })
  })

  // The kind gives no right over its schedules: neither publishing nor filling them.
  it('gives the kind’s responsible neither publishing nor filling', async () => {
    await inCongregation(async ({ db, congregationId, kindLead, meeting }) => {
      expect(await canPublishEvent(db, nothing, kindLead, meeting, congregationId)).toBe(false)
      expect(await filterEventsByRight(db, nothing, [meeting.id], kindLead, congregationId, 'publish')).toEqual([])
      expect(await canFillSchedule(db, nothing, kindLead, meeting, 'part', congregationId)).toBe(false)
      expect(await canFillSchedule(db, nothing, kindLead, meeting, 'service', congregationId)).toBe(false)
    })
  })

  it('asks for the kind: an event of none is the managers’', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, kindLead } = fixture
      const programmeOnly = await midweekEventWith(fixture, ['programme'], '2027-08-05')
      await db.event.update({ where: { id: programmeOnly.id }, data: { templateId: null } })
      expect(
        await canDeleteEvent(db, nothing, kindLead, { id: programmeOnly.id, templateId: null }, congregationId),
      ).toBe(false)
    })
  })

  it('refuses publish on a schedule without a template, which has no responsible', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead } = fixture
      const programmeOnly = await midweekEventWith(fixture, ['programme'], '2027-08-12')
      await db.schedule.updateMany({ where: { eventId: programmeOnly.id }, data: { scheduleTemplateId: null } })
      expect(await canDeleteEvent(db, nothing, programmeLead, programmeOnly, congregationId)).toBe(false)
      expect(await canPublishEvent(db, nothing, programmeLead, programmeOnly, congregationId)).toBe(false)
    })
  })
})

describe('Publish / unpublish, until per-schedule publishing: « Publier », or the responsible of every schedule', () => {
  it('lets a responsible publish an event whose every schedule is theirs, and no one answering for a part of it', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead, dutyLead, weekendLead, nobody, meeting } = fixture
      expect(await canPublishEvent(db, only(Permission.CanPublishPrograms), nobody, meeting, congregationId)).toBe(true)
      // The midweek duties are the services responsible's, so neither publishes the whole event until 5b.
      expect(await canPublishEvent(db, nothing, programmeLead, meeting, congregationId)).toBe(false)
      expect(await canPublishEvent(db, nothing, dutyLead, meeting, congregationId)).toBe(false)
      expect(await canPublishEvent(db, nothing, weekendLead, await weekendMeeting(fixture), congregationId)).toBe(true)
      const programmeOnly = await midweekEventWith(fixture, ['programme'], '2027-07-22')
      expect(await canPublishEvent(db, nothing, programmeLead, programmeOnly, congregationId)).toBe(true)
      for (const can of [only(Permission.CanManagePrograms), only(Permission.CanAssignProgramParts)]) {
        expect(await canPublishEvent(db, can, nobody, meeting, congregationId)).toBe(false)
      }
    })
  })

  it('asks for every schedule template the kind suggests on an event without schedules, and refuses one with no kind', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead } = fixture
      const bare = await midweekEventWith(fixture, [], '2027-07-29')
      expect(await canPublishEvent(db, nothing, programmeLead, bare, congregationId)).toBe(false)
      // The weekend responsible answers for every template its kind suggests: they publish its empty meeting.
      const { weekendLead, weekendId } = fixture
      const bareWeekend = await db.event.create({
        data: {
          name: 'Réunion',
          startDate: new Date('2027-08-01T08:00:00Z'),
          endDate: new Date('2027-08-01T10:00:00Z'),
          templateId: weekendId,
          congregationId,
        },
      })
      expect(
        await canPublishEvent(db, nothing, weekendLead, { id: bareWeekend.id, templateId: weekendId }, congregationId),
      ).toBe(true)
      const noKind = await db.event.create({
        data: {
          name: 'Import',
          startDate: new Date('2027-07-15T17:00:00Z'),
          endDate: new Date('2027-07-15T19:00:00Z'),
          congregationId,
        },
      })
      expect(
        await canPublishEvent(db, nothing, programmeLead, { id: noKind.id, templateId: null }, congregationId),
      ).toBe(false)
    })
  })
})

describe('Bulk publish and delete: per selected event, by the rule above', () => {
  it('keeps the events the caller may act on, within the congregation', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, weekendLead, kindLead, nobody, meeting } = fixture
      const weekend = await weekendMeeting(fixture)
      const ids = [meeting.id, weekend.id, 2_000_000_000]
      expect(await filterEventsByRight(db, nothing, ids, weekendLead, congregationId, 'publish')).toEqual([weekend.id])
      expect(await filterEventsByRight(db, nothing, ids, weekendLead, congregationId, 'delete')).toEqual([])
      expect(await filterEventsByRight(db, nothing, ids, kindLead, congregationId, 'delete')).toEqual([meeting.id])
      expect(
        (
          await filterEventsByRight(db, only(Permission.CanPublishPrograms), ids, nobody, congregationId, 'publish')
        ).sort(),
      ).toEqual([meeting.id, weekend.id].sort())
      expect(
        await filterEventsByRight(db, only(Permission.CanPublishPrograms), ids, nobody, congregationId, 'delete'),
      ).toEqual([])
      expect(await filterEventsByRight(db, nothing, [], weekendLead, congregationId, 'publish')).toEqual([])
      expect(
        (
          await filterEventsByRight(db, only(Permission.CanManagePrograms), ids, nobody, congregationId, 'delete')
        ).sort(),
      ).toEqual([meeting.id, weekend.id].sort())
    })
  })
})

/**
 * For each duties schedule of the event: the batch's rights fill it exactly when canFillSchedule, named by it, does.
 * Answers how many it compared.
 */
async function agreesPerDutySchedule(
  db: TransactionClient,
  can: Can,
  userId: number,
  event: { id: number; templateId: number | null },
  rights: { canAssignServices: boolean; fillsDuties: number[] } | undefined,
  congregationId: number,
) {
  const duties = await db.schedule.findMany({
    where: { eventId: event.id, kind: 'duty' },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  for (const { id } of duties) {
    const fills = rights != null && (rights.canAssignServices || rights.fillsDuties.includes(id))
    expect({ event: event.id, userId, schedule: id, fills }).toEqual({
      event: event.id,
      userId,
      schedule: id,
      fills: await canFillSchedule(db, can, userId, event, 'service', congregationId, id),
    })
  }
  return duties.length
}

// The screens list many events at once: scheduleRightsFor reads them together and must answer exactly
// what each single rule answers, for every reader and every shape of event.
describe('The rights of many events at once agree with each rule', () => {
  it('gives every account, on every event, what canChangeEvent, canDeleteEvent, canPublishEvent, canFillSchedule and canFillSomeSchedule give', async () => {
    await inCongregation(async fixture => {
      const { db, congregationId, programmeLead, dutyLead, weekendLead, kindLead, nobody, meeting } = fixture
      const events = [
        meeting,
        await weekendMeeting(fixture),
        await midweekEventWith(fixture, ['programme'], '2027-08-19'),
        await midweekEventWith(fixture, [], '2027-08-26'),
      ]
      const noKind = await db.event.create({
        data: {
          name: 'Import',
          startDate: new Date('2027-09-02T17:00:00Z'),
          endDate: new Date('2027-09-02T19:00:00Z'),
          congregationId,
        },
      })
      events.push({ id: noKind.id, templateId: null })
      const templateOf = (kind: 'programme' | 'duty', kindId: number) =>
        db.scheduleTemplate.findFirstOrThrow({ where: { kind, eventKinds: { some: { eventKindId: kindId } } } })
      // A schedule without a template.
      const untemplated = await midweekEventWith(fixture, ['programme'], '2027-09-09')
      await db.schedule.updateMany({ where: { eventId: untemplated.id }, data: { scheduleTemplateId: null } })
      // A schedule using another kind's template.
      const borrowed = await midweekEventWith(fixture, ['programme'], '2027-09-16')
      const weekendProgramme = await templateOf('programme', fixture.weekendId)
      await db.schedule.updateMany({
        where: { eventId: borrowed.id },
        data: { scheduleTemplateId: weekendProgramme.id },
      })
      // Duties alone, then two duty schedules answered for by two roles.
      const dutyOnly = await midweekEventWith(fixture, ['duty'], '2027-09-23')
      const twoDuties = await midweekEventWith(fixture, ['duty'], '2027-09-30')
      const weekendDuties = await templateOf('duty', fixture.weekendId)
      await db.schedule.create({
        data: {
          eventId: twoDuties.id,
          kind: 'duty',
          name: 'Nettoyage',
          scheduleTemplateId: weekendDuties.id,
          congregationId,
        },
      })
      // Duties without a template.
      const untemplatedDuties = await midweekEventWith(fixture, ['duty'], '2027-10-07')
      await db.schedule.updateMany({ where: { eventId: untemplatedDuties.id }, data: { scheduleTemplateId: null } })
      events.push(untemplated, borrowed, dutyOnly, twoDuties, untemplatedDuties)
      // Someone holding both midweek roles.
      const both = await db.userAccount.create({
        data: { email: `both-${congregationId}@test.com`, password: 'x', congregationId },
      })
      for (const { roleId } of await db.userRoleAssignment.findMany({
        where: { userId: { in: [programmeLead, dutyLead] } },
        select: { roleId: true },
      })) {
        await db.userRoleAssignment.create({ data: { userId: both.id, roleId, congregationId } })
      }
      const readers: [number, Can][] = [
        [programmeLead, nothing],
        [dutyLead, nothing],
        [weekendLead, nothing],
        [kindLead, nothing],
        [nobody, nothing],
        [nobody, only(Permission.CanManagePrograms)],
        [nobody, only(Permission.CanPublishPrograms)],
        [nobody, only(Permission.CanAssignProgramParts)],
        [both.id, nothing],
        [dutyLead, only(Permission.CanPublishPrograms)],
        [nobody, only(Permission.CanManagePrograms, Permission.CanPublishPrograms)],
      ]
      let compared = 0
      for (const [userId, can] of readers) {
        const { rightsOf: batch, kindIds } = await scheduleRightsFor(db, can, userId, events, congregationId)
        if (!can(Permission.CanManagePrograms))
          expect(kindIds).toEqual(await responsibleKindIds(db, userId, congregationId))
        for (const event of events) {
          expect({ event: event.id, userId, ...batch.get(event.id) }).toEqual({
            event: event.id,
            userId,
            canEdit: await canChangeEvent(db, can, userId, event, congregationId),
            canDelete: await canDeleteEvent(db, can, userId, event, congregationId),
            canPublish: await canPublishEvent(db, can, userId, event, congregationId),
            canAssignParts: await canFillSchedule(db, can, userId, event, 'part', congregationId),
            canAssignServices: await canFillSchedule(db, can, userId, event, 'service', congregationId),
            // Some duties schedule is theirs: what opening and listing a meeting asks (a meeting may hold several).
            opensForDuties: await canFillSomeSchedule(db, can, userId, event, 'service', congregationId),
            fillsDuties: expect.any(Array),
          })
          // Each duties schedule alone, as « Modifier la réunion » reads it: every one, or those answered for.
          compared += await agreesPerDutySchedule(db, can, userId, event, batch.get(event.id), congregationId)
        }
      }
      expect(compared).toBeGreaterThan(0)
    })
  })
})
