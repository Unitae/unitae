import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ResponsibilityScope } from '~/features/events/model/responsibility-scope.type'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'
import { setScheduleResponsible } from '~/tests/helpers/schedule-responsible'

// What the event page's rights say, for readers of each kind: a manager, a programme's responsible, a duties
// responsible, and a reader holding nothing. Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { seedDefaultTemplates } = await import('./seed-templates.server')
const { createProgrammeOnDay } = await import('./programme-creation.server')
const { getEventProgramme } = await import('./event-programme.queries')
const { eventViewRights } = await import('./event-view-rights.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Can = (permission: Permission) => boolean
const only =
  (...held: Permission[]): Can =>
  permission =>
    held.includes(permission)

async function inCongregation(
  run: (
    fixture: { db: TransactionClient; congregationId: number; actorId: number; eventId: number },
    roles: { programmeRole: number; dutyRole: number },
  ) => Promise<void>,
) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `view-rights-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const actor = await tx.userAccount.create({
        data: { email: `admin-${stamp}@test.com`, password: 'x', congregationId },
      })
      await seedDefaultTemplates(db, congregationId, 'fr')
      const programmeRole = await tx.role.create({ data: { key: `p-${stamp}`, name: 'p', congregationId } })
      const dutyRole = await tx.role.create({ data: { key: `d-${stamp}`, name: 'd', congregationId } })
      const midweekId = (await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })).id
      await setScheduleResponsible(db, midweekId, programmeRole.id, congregationId, ResponsibilityScope.Programme)
      await setScheduleResponsible(db, midweekId, dutyRole.id, congregationId, ResponsibilityScope.Service)
      const meeting = await createProgrammeOnDay(
        db,
        { templateId: midweekId, day: '2027-07-01' },
        { congregationId, timezone: 'Europe/Paris', actorId: actor.id },
      )
      await run(
        { db, congregationId, actorId: actor.id, eventId: meeting.id },
        {
          programmeRole: programmeRole.id,
          dutyRole: dutyRole.id,
        },
      )
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('eventViewRights', () => {
  it('gives a manager every right, and every duties schedule to fill', async () => {
    await inCongregation(async ({ db, congregationId, actorId, eventId }) => {
      const event = await getEventProgramme(db, eventId, congregationId)
      if (!event) throw new Error('no event')
      const rights = await eventViewRights(
        db,
        only(Permission.CanManagePrograms, Permission.CanPublishPrograms),
        actorId,
        event,
        congregationId,
      )
      expect(rights).toMatchObject({
        canEdit: true,
        canDelete: true,
        canPublish: true,
        canAssign: true,
        canAssignService: true,
      })
      const duties = event.schedules.filter(schedule => schedule.kind === ScheduleKind.Duty).map(({ id }) => id)
      expect([...rights.fillable].sort()).toEqual([...duties].sort())
    })
  })

  it('gives a reader holding nothing no right at all', async () => {
    await inCongregation(async ({ db, congregationId, actorId, eventId }) => {
      const event = await getEventProgramme(db, eventId, congregationId)
      if (!event) throw new Error('no event')
      const rights = await eventViewRights(db, only(Permission.CanViewPrograms), actorId, event, congregationId)
      expect(rights).toMatchObject({
        canEdit: false,
        canDelete: false,
        canPublish: false,
        canAssign: false,
        canAssignService: false,
        actions: { canRelease: false, canUnrelease: false },
      })
      expect(rights.fillable.size).toBe(0)
    })
  })

  it('gives the programme’s responsible the programme alone, and the duties’ responsible their own duties schedule', async () => {
    await inCongregation(async ({ db, congregationId, actorId, eventId }, { programmeRole, dutyRole }) => {
      const event = await getEventProgramme(db, eventId, congregationId)
      if (!event) throw new Error('no event')
      const programmeLead = await db.userAccount.create({
        data: { email: `prog-${actorId}-${Date.now()}@test.com`, password: 'x', congregationId },
      })
      await db.userRoleAssignment.create({
        data: { userId: programmeLead.id, roleId: programmeRole, congregationId },
      })
      const dutyLead = await db.userAccount.create({
        data: { email: `duty-${actorId}-${Date.now()}@test.com`, password: 'x', congregationId },
      })
      await db.userRoleAssignment.create({ data: { userId: dutyLead.id, roleId: dutyRole, congregationId } })
      const duties = event.schedules.filter(schedule => schedule.kind === ScheduleKind.Duty).map(({ id }) => id)

      const programme = await eventViewRights(
        db,
        only(Permission.CanViewPrograms),
        programmeLead.id,
        event,
        congregationId,
      )
      expect(programme).toMatchObject({ canAssign: true, canAssignService: false, canEdit: false })
      expect(programme.fillable.size).toBe(0)

      const duty = await eventViewRights(db, only(Permission.CanViewPrograms), dutyLead.id, event, congregationId)
      expect(duty).toMatchObject({ canAssign: false, canAssignService: true, canEdit: false })
      expect([...duty.fillable]).toEqual(duties)
    })
  })
})
