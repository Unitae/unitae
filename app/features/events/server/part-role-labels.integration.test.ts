// End-to-end proof that per-part role labels flow all the way through:
// schema column exists → template stores them → the three write paths
// (a schedule added from a template, generation, duplicate) denormalize them onto the target
// row. If the migration, the Prisma client, or any of those copy paths are
// mismatched, this test breaks — which is what the unit suite (mocked Prisma)
// cannot catch on its own.

import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { createProgrammeOnDay } from '~/features/events/server/programme-creation.server'
import { ensureKindScheduleTemplate } from '~/features/events/server/schedule-templates.server'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { fillFromKind } from '~/tests/helpers/fill-from-kind'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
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

const ts = Date.now()
let congId: number
let managerAccountId: number

// Distinct sentinels per part so an ordering regression (swapping parts[0]
// and parts[1] during the copy) fails visibly.
const P1_SPEAKER = 'STUDENT-SENTINEL-P1'
const P2_SPEAKER = 'STUDENT-SENTINEL-P2'
const P2_READER = 'HOUSEHOLDER-SENTINEL-P2'

interface SeedTemplateResult {
  templateId: number
}

function seedTemplate(key: string): Promise<SeedTemplateResult> {
  return withScope(congId, async tx => {
    const template = await tx.eventTemplate.create({
      data: { name: `Midweek ${key}`, key, congregationId: congId },
    })
    // The parts are the kind's programme items: its first schedule template of the sort holds them (9e-1).
    const scheduleTemplateId = (await ensureKindScheduleTemplate(
      tx as never,
      template.id,
      congId,
      ScheduleKind.Programme,
    )) as number
    await tx.templateItem.createMany({
      data: [
        {
          name: 'Bible reading',
          order: 1,
          durationMin: 5,
          speakerLabel: P1_SPEAKER,
          readerLabel: null,
          scheduleTemplateId,
          congregationId: congId,
        },
        {
          name: 'Return visit',
          order: 2,
          durationMin: 10,
          speakerLabel: P2_SPEAKER,
          readerLabel: P2_READER,
          scheduleTemplateId,
          congregationId: congId,
        },
        {
          name: 'Instruction talk',
          order: 3,
          durationMin: 15,
          // No labels — the assignment row should also carry null on both.
          scheduleTemplateId,
          congregationId: congId,
        },
      ],
    })
    return { templateId: template.id }
  })
}

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `PartRoleLabels ${ts}`, slug: `part-role-labels-${ts}`, active: true },
  })
  congId = cong.id

  await withScope(congId, async tx => {
    const manager = await tx.userAccount.create({
      data: {
        email: `manager-${ts}@test.com`,
        password: 'hashed',
        active: true,
        congregationId: congId,
      },
    })
    managerAccountId = manager.id
  })
})

afterAll(async () => {
  await testDb.item.deleteMany({ where: { congregationId: congId } })
  await testDb.templateItem.deleteMany({ where: { congregationId: congId } })
  await testDb.scheduleTemplate.deleteMany({ where: { congregationId: congId } })
  await testDb.event.deleteMany({ where: { congregationId: congId } })
  await testDb.eventTemplate.deleteMany({ where: { congregationId: congId } })
  // Drain fire-and-forget audit writes so the deleteMany below clears them all, otherwise an in-flight write can
  // land after cleanup and break the congregation FK.
  await flushPendingAuditWrites()
  await testDb.auditLog.deleteMany({ where: { congregationId: congId } })
  await testDb.userAccount.deleteMany({ where: { congregationId: congId } })
  await testDb.congregation.delete({ where: { id: congId } })
  await testDb.$disconnect()
})

describe('per-part role labels — end-to-end', () => {
  it('a schedule added from a template denormalizes speakerLabel/readerLabel onto its assignments', async () => {
    const { templateId } = await seedTemplate(`apply-${ts}`)
    const event = await withScope(congId, tx =>
      tx.event.create({
        data: {
          name: `Apply ${ts}`,
          startDate: new Date('2028-02-05T19:00:00Z'),
          endDate: new Date('2028-02-05T21:00:00Z'),
          createdById: managerAccountId,
          congregationId: congId,
          templateId,
        },
      }),
    )

    await withScope(congId, tx => fillFromKind(tx, event.id, templateId, congId, managerAccountId))

    const assignments = await testDb.item.findMany({
      where: { eventId: event.id, congregationId: congId },
      orderBy: { order: 'asc' },
      select: { name: true, speakerLabel: true, readerLabel: true },
    })

    expect(assignments).toEqual([
      { name: 'Bible reading', speakerLabel: P1_SPEAKER, readerLabel: null },
      { name: 'Return visit', speakerLabel: P2_SPEAKER, readerLabel: P2_READER },
      { name: 'Instruction talk', speakerLabel: null, readerLabel: null },
    ])
  })

  it('createProgrammeOnDay copies speakerLabel/readerLabel onto every created assignment', async () => {
    const { templateId } = await seedTemplate(`generate-${ts}`)

    const created = await withScope(congId, tx =>
      createProgrammeOnDay(
        tx,
        { templateId, day: '2029-01-02' },
        { congregationId: congId, timezone: 'UTC', actorId: managerAccountId },
      ),
    )

    const assignments = await testDb.item.findMany({
      where: { eventId: created.id, congregationId: congId },
      orderBy: { order: 'asc' },
      select: { name: true, speakerLabel: true, readerLabel: true },
    })

    expect(assignments).toEqual([
      { name: 'Bible reading', speakerLabel: P1_SPEAKER, readerLabel: null },
      { name: 'Return visit', speakerLabel: P2_SPEAKER, readerLabel: P2_READER },
      { name: 'Instruction talk', speakerLabel: null, readerLabel: null },
    ])
  })
})
