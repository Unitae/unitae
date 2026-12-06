import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { applyStandIns } from './stand-ins'

// Runs against DB_URL rather than DB_RUNTIME_URL: a migration executes as the schema owner. The catch-up only writes
// data, so its statements run inside a rolled-back transaction over a fixture the previous image could have left.
const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })

const DATA_WRITE = /^(WITH|INSERT|UPDATE|DELETE)\b/

/** A migration's data writes, comments stripped, from `from` on. */
function dataWrites(migration: string, from = '') {
  const sql = readFileSync(join(import.meta.dirname, migration, 'migration.sql'), 'utf8')
  return sql
    .slice(from ? sql.indexOf(from) : 0)
    .split('\n')
    .filter(line => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(';')
    .map(statement => statement.trim())
    .filter(statement => DATA_WRITE.test(statement))
}

const CATCH_UP = dataWrites('20261126090000_catch_up_schedules')
const SCHEDULES = dataWrites('20261124090000_add_schedules')
const ITEMS = dataWrites('20261125090000_add_items', '\n-- backfill')

class Rollback extends Error {}

interface Result {
  /** The duty schedule template's responsible after a first run, then after its role was deleted and a second run. */
  dutyResponsible: (number | null)[]
  programmeRoleId: number
  serviceRoleId: number
  /** The schedule of a part and a duty an older image wrote without one, in the old table. */
  strayPartSchedule: number | null
  strayDutySchedule: number | null
  programmeScheduleId: number | null
  dutyScheduleId: number | null
}

let memo: Promise<Result> | undefined

function snapshot(): Promise<Result> {
  memo ??= (async () => {
    let result: Result | undefined
    try {
      await testDb.$transaction(async tx => {
        // Only the schedules half of the catch-up: the items half mirrors the old tables and is retired with them (D8).
        // The old tables and Event.status are dropped by PR 9e-2, so they are recreated here as stand-ins.
        const run = async () => {
          for (const statement of SCHEDULES) await tx.$executeRawUnsafe(statement)
        }
        await applyStandIns(
          tx,
          'templatePart',
          'templateServicePart',
          'templateResponsible',
          'eventPart',
          'eventServicePart',
          'eventStatus',
        )
        const stamp = `catch-up-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const programmeRole = await tx.role.create({ data: { key: `p-${stamp}`, name: 'p', congregationId } })
        const serviceRole = await tx.role.create({ data: { key: `s-${stamp}`, name: 's', congregationId } })
        const template = await tx.eventTemplate.create({
          data: { name: 'Réunion de semaine', key: `midweek-${stamp}`, congregationId },
        })
        await tx.$executeRaw`INSERT INTO "TemplatePart" ("name", "order", "templateId", "congregationId")
          VALUES ('Discours', 0, ${template.id}, ${congregationId})`
        await tx.$executeRaw`INSERT INTO "TemplateServicePart" ("name", "key", "templateId", "congregationId")
          VALUES ('Sono', ${`sound-${stamp}`}, ${template.id}, ${congregationId})`
        for (const [roleId, scope] of [
          [programmeRole.id, 'programme'],
          [serviceRole.id, 'service'],
        ] as const) {
          await tx.$executeRaw`INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
            VALUES (${template.id}, ${roleId}, ${scope}, ${congregationId})`
        }
        const event = await tx.event.create({
          data: {
            name: 'Réunion',
            startDate: new Date('2027-01-07T18:00:00Z'),
            endDate: new Date('2027-01-07T19:45:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
        // Written by an older image: no schedule, a part and a duty.
        const [stray] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "EventPart" ("name", "eventId", "congregationId")
          VALUES ('Discours', ${event.id}, ${congregationId}) RETURNING "id"`
        const [strayDuty] = await tx.$queryRaw<
          { id: number }[]
        >`INSERT INTO "EventServicePart" ("name", "eventId", "congregationId")
          VALUES ('Sono', ${event.id}, ${congregationId}) RETURNING "id"`

        const dutyResponsible = async () =>
          (
            await tx.scheduleTemplate.findFirstOrThrow({
              where: { congregationId, kind: 'duty' },
              select: { responsibleRoleId: true },
            })
          ).responsibleRoleId

        await run()
        const first = await dutyResponsible()
        await tx.role.delete({ where: { id: serviceRole.id } })
        // The foreign key's ON DELETE CASCADE, spelled out: the stand-in has no foreign keys.
        await tx.$executeRaw`DELETE FROM "TemplateResponsible" WHERE "roleId" = ${serviceRole.id}`
        await run()
        const second = await dutyResponsible()

        const programme = await tx.schedule.findFirst({ where: { eventId: event.id, kind: 'programme' } })
        const duties = await tx.schedule.findFirst({ where: { eventId: event.id, kind: 'duty' } })
        const scheduleOf = async (table: 'EventPart' | 'EventServicePart', id: number) =>
          (
            await tx.$queryRawUnsafe<{ scheduleId: number | null }[]>(
              `SELECT "scheduleId" FROM "${table}" WHERE "id" = $1`,
              id,
            )
          )[0].scheduleId
        result = {
          dutyResponsible: [first, second],
          programmeRoleId: programmeRole.id,
          serviceRoleId: serviceRole.id,
          strayPartSchedule: await scheduleOf('EventPart', stray.id),
          strayDutySchedule: await scheduleOf('EventServicePart', strayDuty.id),
          programmeScheduleId: programme?.id ?? null,
          dutyScheduleId: duties?.id ?? null,
        }
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
    if (!result) throw new Error('the fixture never ran')
    return result
  })()
  return memo
}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('catch_up_schedules migration', () => {
  it('replays add_schedules then add_items, statement for statement', () => {
    expect(SCHEDULES).toHaveLength(13)
    expect(ITEMS).toHaveLength(16)
    expect(CATCH_UP).toEqual([...SCHEDULES, ...ITEMS])
  })

  it("gives the duties back to the programme's responsible once the service responsible's role is deleted (D31)", async () => {
    const { dutyResponsible, programmeRoleId, serviceRoleId } = await snapshot()

    expect(dutyResponsible).toEqual([serviceRoleId, programmeRoleId])
  })

  it('puts a part and a duty an older image wrote without a schedule in theirs', async () => {
    const { strayPartSchedule, strayDutySchedule, programmeScheduleId, dutyScheduleId } = await snapshot()

    expect(programmeScheduleId).not.toBeNull()
    expect(dutyScheduleId).not.toBeNull()
    expect(strayPartSchedule).toBe(programmeScheduleId)
    expect(strayDutySchedule).toBe(dutyScheduleId)
  })
})
