import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// 20261218090000_event_audiences adds who an event, a repetition or a kind's new events are for (spec D35, D62), moving
// no data: « restricted » on each, apart from the rows, so an audience that is all gone stays private. Its rows and the
// event's own mark join the untouched-event trigger (plan T13). Asserted against the applied database (CI runs `prisma
// migrate deploy` first) and the shipped file, safe to run again. Against DB_URL, the schema owner, rolled back.
const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

const SQL = readFileSync(join(import.meta.dirname, '20261218090000_event_audiences', 'migration.sql'), 'utf8')

class Rollback extends Error {}

const HOLDER_CHECK = /EventAudience_holder_check/
const AUDIENCE_CHECK = /EventAudience_audience_check/
const RESTRICTED_CHECK = /EventTemplate_restricted_check/
const UNIQUE_REFUSAL = /Unique constraint/

afterAll(async () => {
  await testDb.$disconnect()
})

type Tx = typeof testDb

interface Ids {
  congregationId: number
  kindId: number
  ruleId: number
  eventId: number
  groupId: number
  roleId: number
  memberId: number
}

/** Runs `fn` in a congregation of its own: a kind with a repetition and a job-made event, a group, a role, a person. */
async function inCongregation<T>(fn: (tx: Tx, ids: Ids) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async raw => {
        const tx = raw as unknown as Tx
        const stamp = `audiences-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        const kindId = (await tx.eventTemplate.create({ data: { name: 'Type', key: stamp, congregationId } })).id
        const rule = await tx.recurrenceRule.create({
          data: {
            eventKindId: kindId,
            weekDay: 0,
            startTime: '09:30',
            endTime: '11:00',
            validFrom: '2026-12-01',
            congregationId,
          },
        })
        const event = await tx.event.create({
          data: {
            name: 'Prédication',
            startDate: new Date('2027-01-03T08:30:00Z'),
            endDate: new Date('2027-01-03T10:00:00Z'),
            templateId: kindId,
            origin: 'job',
            congregationId,
          },
        })
        const overseer = await tx.member.create({ data: { firstname: 'Jean', lastname: 'Leroy', congregationId } })
        const group = await tx.publisherGroup.create({
          data: { name: 'Nord', adress: '', responsibleId: overseer.id, congregationId },
        })
        const role = await tx.role.create({ data: { key: `role-${stamp}`, congregationId } })
        const member = await tx.member.create({ data: { firstname: 'Luc', lastname: 'Petit', congregationId } })
        result = await fn(tx, {
          congregationId,
          kindId,
          ruleId: rule.id,
          eventId: event.id,
          groupId: group.id,
          roleId: role.id,
          memberId: member.id,
        })
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

const markedAt = async (tx: Tx, eventId: number) =>
  (await tx.event.findFirstOrThrow({ where: { id: eventId }, select: { contentChangedAt: true } })).contentChangedAt

/** Writes as the system does: the event stays unmarked. */
async function asSystem(tx: Tx, fn: () => Promise<unknown>) {
  await tx.$executeRawUnsafe(`SET LOCAL app.system_content = 'on'`)
  await fn()
  await tx.$executeRawUnsafe(`SET LOCAL app.system_content = ''`)
}

describe('event_audiences', () => {
  it('starts every event, repetition and kind for everyone', async () => {
    const columns = await testDb.$queryRaw<{ table: string; column_default: string | null; is_nullable: string }[]>`
      SELECT table_name AS "table", column_default, is_nullable FROM information_schema.columns
      WHERE column_name = 'restricted' ORDER BY table_name`
    expect(columns).toEqual([
      { table: 'Event', column_default: 'false', is_nullable: 'NO' },
      { table: 'EventTemplate', column_default: 'false', is_nullable: 'NO' },
      { table: 'RecurrenceRule', column_default: 'false', is_nullable: 'NO' },
    ])
  })

  it('keeps the audiences under the tenant policy', async () => {
    const [table] = await testDb.$queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'EventAudience'`
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
    const policies = await testDb.$queryRaw<{ policyname: string }[]>`
      SELECT policyname FROM pg_policies WHERE tablename = 'EventAudience'`
    expect(policies).toEqual([{ policyname: 'tenant_isolation' }])
  })

  it('takes a row for an event, a repetition or a kind, for a group, a role or a person', async () => {
    const count = await inCongregation(async (tx, ids) => {
      const { congregationId, groupId, roleId, memberId } = ids
      for (const holder of [{ eventId: ids.eventId }, { recurrenceRuleId: ids.ruleId }, { eventKindId: ids.kindId }]) {
        for (const audience of [{ groupId }, { roleId }, { memberId }]) {
          await tx.eventAudience.create({ data: { ...holder, ...audience, congregationId } })
        }
      }
      return tx.eventAudience.count({ where: { congregationId } })
    })
    expect(count).toBe(9)
  })

  it.each<[string, (ids: Ids) => Record<string, number>, RegExp]>([
    ['no holder', ({ groupId }) => ({ groupId }), HOLDER_CHECK],
    ['two holders', ({ eventId, ruleId, groupId }) => ({ eventId, recurrenceRuleId: ruleId, groupId }), HOLDER_CHECK],
    ['nobody', ({ eventId }) => ({ eventId }), AUDIENCE_CHECK],
    ['a group and a role', ({ eventId, groupId, roleId }) => ({ eventId, groupId, roleId }), AUDIENCE_CHECK],
  ])('refuses a row with %s', async (_label, data, refusal) => {
    await expect(
      inCongregation((tx, ids) =>
        tx.eventAudience.create({ data: { ...data(ids), congregationId: ids.congregationId } as never }),
      ),
    ).rejects.toThrow(refusal)
  })

  it.each<[string, (ids: Ids) => Record<string, number>]>([
    ['an event', ({ eventId, groupId }) => ({ eventId, groupId })],
    ['a repetition', ({ ruleId, roleId }) => ({ recurrenceRuleId: ruleId, roleId })],
    ['a kind', ({ kindId, memberId }) => ({ eventKindId: kindId, memberId })],
  ])('holds one row for each group, role or person of %s', async (_label, data) => {
    await expect(
      inCongregation(async (tx, ids) => {
        const row = { ...data(ids), congregationId: ids.congregationId } as never
        await tx.eventAudience.create({ data: row })
        await tx.eventAudience.create({ data: row })
      }),
    ).rejects.toThrow(UNIQUE_REFUSAL)
  })

  // Its counts feed the averages and the S-88: for the whole congregation (user, 2026-12-03).
  it.each(['midweek', 'weekend'])('refuses an audience on a %s kind', async attendanceKind => {
    await expect(
      inCongregation((tx, { kindId }) =>
        tx.eventTemplate.update({ where: { id: kindId }, data: { attendanceKind, restricted: true } }),
      ),
    ).rejects.toThrow(RESTRICTED_CHECK)
  })

  it.each(['none', 'separate'])('takes one on a kind counted « %s »', async attendanceKind => {
    const kind = await inCongregation((tx, { kindId }) =>
      tx.eventTemplate.update({ where: { id: kindId }, data: { attendanceKind, restricted: true } }),
    )
    expect(kind.restricted).toBe(true)
  })

  // Private stays private (user, 2026-12-03): what is left is a restricted event with no row.
  it('an audience all gone leaves its event, repetition and kind restricted', async () => {
    const left = await inCongregation(async (tx, ids) => {
      const { congregationId, kindId, ruleId, eventId, groupId, roleId, memberId } = ids
      await tx.event.update({ where: { id: eventId }, data: { restricted: true } })
      await tx.recurrenceRule.update({ where: { id: ruleId }, data: { restricted: true } })
      await tx.eventTemplate.update({ where: { id: kindId }, data: { restricted: true } })
      await tx.eventAudience.createMany({
        data: [
          { eventId, groupId, congregationId },
          { recurrenceRuleId: ruleId, roleId, congregationId },
          { eventKindId: kindId, memberId, congregationId },
        ],
      })
      await tx.publisherGroup.delete({ where: { id: groupId } })
      await tx.role.delete({ where: { id: roleId } })
      await tx.member.delete({ where: { id: memberId } })
      const restricted = { select: { restricted: true } } as const
      return {
        rows: await tx.eventAudience.count({ where: { congregationId } }),
        event: await tx.event.findFirst({ where: { id: eventId }, ...restricted }),
        rule: await tx.recurrenceRule.findFirst({ where: { id: ruleId }, ...restricted }),
        kind: await tx.eventTemplate.findFirst({ where: { id: kindId }, ...restricted }),
      }
    })
    expect(left).toEqual({
      rows: 0,
      event: { restricted: true },
      rule: { restricted: true },
      kind: { restricted: true },
    })
  })

  it('goes with its event, its repetition or its kind', async () => {
    const left = await inCongregation(async (tx, { congregationId, kindId, ruleId, eventId, groupId }) => {
      const rows = () => tx.eventAudience.count({ where: { congregationId } })
      await tx.eventAudience.createMany({
        data: [
          { eventId, groupId, congregationId },
          { recurrenceRuleId: ruleId, groupId, congregationId },
          { eventKindId: kindId, groupId, congregationId },
        ],
      })
      await tx.event.delete({ where: { id: eventId } })
      const afterEvent = await rows()
      await tx.recurrenceRule.delete({ where: { id: ruleId } })
      const afterRule = await rows()
      await tx.eventTemplate.delete({ where: { id: kindId } })
      return [afterEvent, afterRule, await rows()]
    })
    expect(left).toEqual([2, 1, 0])
  })

  it('is safe to run again', async () => {
    const restricted = await inCongregation(async (tx, { congregationId, eventId, groupId }) => {
      await tx.event.update({ where: { id: eventId }, data: { restricted: true } })
      await tx.eventAudience.create({ data: { eventId, groupId, congregationId } })
      await tx.$executeRawUnsafe(SQL)
      return tx.event.findFirst({ where: { id: eventId }, select: { restricted: true, _count: true } })
    })
    expect(restricted).toMatchObject({ restricted: true, _count: { audience: 1 } })
  })

  describe('an untouched event (plan T13)', () => {
    it.each<[string, (tx: Tx, ids: Ids) => Promise<unknown>]>([
      [
        'a row added',
        (tx, { congregationId, eventId, groupId }) =>
          tx.eventAudience.create({ data: { eventId, groupId, congregationId } }),
      ],
      [
        'a row re-pointed',
        async (tx, { congregationId, eventId, groupId, roleId }) => {
          let id = 0
          await asSystem(tx, async () => {
            id = (await tx.eventAudience.create({ data: { eventId, groupId, congregationId } })).id
          })
          await tx.eventAudience.update({ where: { id }, data: { groupId: null, roleId } })
        },
      ],
      [
        'a row removed',
        async (tx, { congregationId, eventId, groupId }) => {
          await asSystem(tx, () => tx.eventAudience.create({ data: { eventId, groupId, congregationId } }))
          await tx.eventAudience.deleteMany({ where: { eventId } })
        },
      ],
      [
        'its own mark set, or cleared once nobody is left',
        async (tx, { eventId }) => {
          await asSystem(tx, () => tx.event.update({ where: { id: eventId }, data: { restricted: true } }))
          await tx.event.update({ where: { id: eventId }, data: { restricted: false } })
        },
      ],
    ])('is marked by %s', async (_label, change) => {
      const marked = await inCongregation(async (tx, ids) => {
        await change(tx, ids)
        return markedAt(tx, ids.eventId)
      })
      expect(marked).toBeInstanceOf(Date)
    })

    it.each<[string, (tx: Tx, ids: Ids) => Promise<unknown>]>([
      [
        'the system giving it its repetition’s',
        (tx, { congregationId, eventId, groupId }) =>
          asSystem(tx, async () => {
            await tx.event.update({ where: { id: eventId }, data: { restricted: true } })
            await tx.eventAudience.create({ data: { eventId, groupId, congregationId } })
          }),
      ],
      [
        'its group, role and person deleted',
        async (tx, { congregationId, eventId, groupId, roleId, memberId }) => {
          await asSystem(tx, () =>
            tx.eventAudience.createMany({
              data: [
                { eventId, groupId, congregationId },
                { eventId, roleId, congregationId },
                { eventId, memberId, congregationId },
              ],
            }),
          )
          await tx.publisherGroup.delete({ where: { id: groupId } })
          await tx.role.delete({ where: { id: roleId } })
          await tx.member.delete({ where: { id: memberId } })
        },
      ],
      [
        'its mark written with its own value',
        async (tx, { eventId }) => {
          await asSystem(tx, () => tx.event.update({ where: { id: eventId }, data: { restricted: true } }))
          await tx.event.update({ where: { id: eventId }, data: { restricted: true } })
        },
      ],
      [
        'its repetition’s and its kind’s rows',
        async (tx, { congregationId, kindId, ruleId, groupId }) => {
          await tx.eventAudience.create({ data: { recurrenceRuleId: ruleId, groupId, congregationId } })
          await tx.eventAudience.create({ data: { eventKindId: kindId, groupId, congregationId } })
          await tx.eventAudience.deleteMany({ where: { congregationId } })
        },
      ],
    ])('is not marked by %s', async (_label, change) => {
      const marked = await inCongregation(async (tx, ids) => {
        await change(tx, ids)
        return markedAt(tx, ids.eventId)
      })
      expect(marked).toBeNull()
    })

    it('an event created restricted starts unmarked', async () => {
      const marked = await inCongregation(async (tx, { congregationId, kindId }) => {
        const event = await tx.event.create({
          data: {
            name: 'Prédication',
            startDate: new Date('2027-01-10T08:30:00Z'),
            endDate: new Date('2027-01-10T10:00:00Z'),
            templateId: kindId,
            origin: 'job',
            restricted: true,
            congregationId,
          },
        })
        return event.contentChangedAt
      })
      expect(marked).toBeNull()
    })
  })
})
