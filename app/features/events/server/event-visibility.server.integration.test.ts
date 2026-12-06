import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { SHOWN_ON_SCHEDULES } from '~/features/events/model/visibility'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'
import {
  type EventViewer,
  eventViewer,
  NO_ACCOUNT,
  seenBy,
  seesEvent,
  shownOnSchedules,
} from './event-visibility.server'

// Who sees an event that is not for everyone (spec §5.3a, D35, D62, D80): its groups' members and leaders, the holders of
// its roles, its chosen people, its kind's responsible, the responsible of one of its schedules, the people assigned on
// it in a published schedule, and whoever prepares the programmes. In a transaction rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
const asDb = (tx: Tx) => tx as unknown as TransactionClient

interface Fixture {
  congregationId: number
  kindId: number
  /** An event of the kind, restricted unless said otherwise. */
  event: (data?: { restricted?: boolean; templateId?: number | null; status?: string }) => Promise<number>
  person: () => Promise<{ memberId: number; accountId: number }>
  role: () => Promise<number>
  give: (roleId: number, to: { memberId?: number; accountId?: number }) => Promise<void>
  group: (leader?: number, deputy?: number) => Promise<number>
  schedule: (eventId: number, options?: { status?: string; roleId?: number }) => Promise<number>
  /** The viewer a person's account is, with the rights given. */
  viewer: (who: { accountId: number; memberId: number | null }, rights?: Permission[]) => Promise<EventViewer>
  /** Whether a viewer sees an event, by each way of asking, which must agree. */
  sees: (viewer: EventViewer, eventId: number) => Promise<boolean>
}

async function inCongregation<T>(fn: (tx: Tx, fixture: Fixture) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        let n = 0
        const stamp = `visibility-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const kindId = (await tx.eventTemplate.create({ data: { name: 'Prédication', key: stamp, congregationId } })).id
        const fixture: Fixture = {
          congregationId,
          kindId,
          event: async ({ restricted = true, templateId = kindId, status = 'released' } = {}) =>
            (
              await tx.event.create({
                data: {
                  name: 'Prédication',
                  startDate: new Date('2027-01-03T08:30:00Z'),
                  endDate: new Date('2027-01-03T10:00:00Z'),
                  templateId,
                  status,
                  restricted,
                  congregationId,
                },
              })
            ).id,
          person: async () => {
            n += 1
            const member = await tx.member.create({ data: { firstname: 'P', lastname: `${n}`, congregationId } })
            const account = await tx.userAccount.create({
              data: { email: `${stamp}-${n}@test.com`, password: 'x', memberId: member.id, congregationId },
            })
            return { memberId: member.id, accountId: account.id }
          },
          role: async () => {
            n += 1
            return (await tx.role.create({ data: { key: `${stamp}-${n}`, congregationId } })).id
          },
          give: async (roleId, { memberId, accountId }) => {
            if (memberId != null)
              await tx.memberRoleAssignment.create({ data: { memberId, roleId, congregationId } as never })
            if (accountId != null)
              await tx.userRoleAssignment.create({ data: { userId: accountId, roleId, congregationId } as never })
          },
          group: async (leader, deputy) => {
            n += 1
            const responsibleId = leader ?? (await fixture.person()).memberId
            return (
              await tx.publisherGroup.create({
                data: { name: `G${n}`, adress: '', responsibleId, deputyId: deputy ?? null, congregationId },
              })
            ).id
          },
          schedule: async (eventId, { status = 'published', roleId } = {}) => {
            const template =
              roleId == null
                ? null
                : await tx.scheduleTemplate.create({
                    data: { name: 'Services', kind: 'duty', responsibleRoleId: roleId, congregationId },
                  })
            return (
              await tx.schedule.create({
                data: {
                  eventId,
                  kind: 'duty',
                  key: 'services',
                  status,
                  scheduleTemplateId: template?.id ?? null,
                  congregationId,
                },
              })
            ).id
          },
          viewer: (who, rights = []) =>
            eventViewer(asDb(tx), {
              can: permission => rights.includes(permission),
              account: { id: who.accountId, memberId: who.memberId, congregationId },
            }),
          sees: async (viewer, eventId) => {
            const listed = await tx.event.count({ where: { id: eventId, congregationId, ...seenBy(viewer) } })
            const asked = await seesEvent(asDb(tx), viewer, eventId, congregationId)
            expect(asked).toBe(listed === 1)
            return asked
          },
        }
        result = await fn(tx, fixture)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

describe('an event for everyone', () => {
  it('is seen by anybody, with or without an account', async () => {
    const seen = await inCongregation(async (_tx, f) => {
      const eventId = await f.event({ restricted: false })
      return [await f.sees(await f.viewer(await f.person()), eventId), await f.sees(NO_ACCOUNT, eventId)]
    })
    expect(seen).toEqual([true, true])
  })
})

describe('an event that is not', () => {
  // Each case prepares the event and says who is asking; the same person before it must not see it.
  const CASES: [string, boolean, (tx: Tx, f: Fixture, eventId: number) => Promise<EventViewer>][] = [
    ['anybody else', false, async (_tx, f) => f.viewer(await f.person())],
    ['a reader without an account', false, async () => NO_ACCOUNT],
    [
      'an account without a record',
      false,
      async (_tx, f) => f.viewer({ accountId: (await f.person()).accountId, memberId: null }),
    ],
    [
      'a member of its group',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const groupId = await f.group()
        await tx.member.update({ where: { id: who.memberId }, data: { publisherGroupId: groupId } })
        await tx.eventAudience.create({ data: { eventId, groupId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'a member of another group',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        await tx.member.update({ where: { id: who.memberId }, data: { publisherGroupId: await f.group() } })
        await tx.eventAudience.create({ data: { eventId, groupId: await f.group(), congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'a member of its group who left the congregation',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        const groupId = await f.group()
        await tx.member.update({
          where: { id: who.memberId },
          data: { publisherGroupId: groupId, leftAt: new Date('2026-06-01') },
        })
        await tx.eventAudience.create({ data: { eventId, groupId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'its group’s overseer, in another group',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const groupId = await f.group(who.memberId)
        await tx.eventAudience.create({ data: { eventId, groupId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'its group’s assistant',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const groupId = await f.group(undefined, who.memberId)
        await tx.eventAudience.create({ data: { eventId, groupId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'a holder of its role, by their record',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const roleId = await f.role()
        await f.give(roleId, { memberId: who.memberId })
        await tx.eventAudience.create({ data: { eventId, roleId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'the holder of another role',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        await f.give(await f.role(), { memberId: who.memberId })
        await tx.eventAudience.create({ data: { eventId, roleId: await f.role(), congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'one of its chosen people',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        await tx.eventAudience.create({ data: { eventId, memberId: who.memberId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'a chosen person who left the congregation',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        await tx.member.update({ where: { id: who.memberId }, data: { leftAt: new Date('2026-06-01') } })
        await tx.eventAudience.create({ data: { eventId, memberId: who.memberId, congregationId: f.congregationId } })
        return f.viewer(who)
      },
    ],
    [
      'the responsible of its kind',
      true,
      async (tx, f) => {
        const who = await f.person()
        const roleId = await f.role()
        await f.give(roleId, { memberId: who.memberId })
        await tx.eventTemplate.update({ where: { id: f.kindId }, data: { responsibleRoleId: roleId } })
        return f.viewer(who)
      },
    ],
    [
      'the responsible of one of its schedules, a draft included',
      true,
      async (_tx, f, eventId) => {
        const who = await f.person()
        const roleId = await f.role()
        await f.give(roleId, { memberId: who.memberId })
        await f.schedule(eventId, { roleId, status: 'draft' })
        return f.viewer(who)
      },
    ],
    [
      // Its kind suggests it, the event does not hold it: they prepare nothing on it.
      'the responsible of a schedule it does not hold',
      false,
      async (tx, f) => {
        const who = await f.person()
        const roleId = await f.role()
        await f.give(roleId, { memberId: who.memberId })
        const template = await tx.scheduleTemplate.create({
          data: {
            name: 'Services',
            kind: 'duty',
            responsibleRoleId: roleId,
            congregationId: f.congregationId,
          },
        })
        await tx.eventKindScheduleTemplate.create({
          data: {
            eventKindId: f.kindId,
            scheduleTemplateId: template.id,
            congregationId: f.congregationId,
          } as never,
        })
        return f.viewer(who)
      },
    ],
    [
      'the person a published duty is given to',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const scheduleId = await f.schedule(eventId)
        await tx.item.create({
          data: { eventId, scheduleId, assigneeId: who.memberId, congregationId: f.congregationId } as never,
        })
        return f.viewer(who)
      },
    ],
    [
      // Nobody has been told yet: a draft says nothing (D45).
      'the person a draft’s duty is given to, another schedule being published',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        await f.schedule(eventId)
        const draft = await f.schedule(eventId, { status: 'draft' })
        await tx.item.create({
          data: { eventId, scheduleId: draft, assigneeId: who.memberId, congregationId: f.congregationId } as never,
        })
        return f.viewer(who)
      },
    ],
    [
      'the speaker of a published part, in a second room',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const programme = await tx.schedule.create({
          data: { eventId, kind: 'programme', key: 'programme', status: 'published', congregationId: f.congregationId },
        })
        const item = await tx.item.create({
          data: { eventId, scheduleId: programme.id, congregationId: f.congregationId } as never,
        })
        const room = await tx.scheduleRoom.create({
          data: { scheduleId: programme.id, name: 'Salle B', order: 2, congregationId: f.congregationId },
        })
        await tx.itemRoom.create({
          data: { itemId: item.id, roomId: room.id, assistantId: who.memberId, congregationId: f.congregationId },
        })
        return f.viewer(who)
      },
    ],
    [
      'a member of the group a published duty is given to',
      true,
      async (tx, f, eventId) => {
        const who = await f.person()
        const groupId = await f.group()
        await tx.member.update({ where: { id: who.memberId }, data: { publisherGroupId: groupId } })
        const scheduleId = await f.schedule(eventId)
        await tx.item.create({
          data: { eventId, scheduleId, assigneeGroupId: groupId, congregationId: f.congregationId } as never,
        })
        return f.viewer(who)
      },
    ],
    [
      // A name on the event, no assignment (D60).
      'the person named by one of its questions',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        const field = await tx.eventKindField.create({
          data: { eventKindId: f.kindId, name: 'Chez', type: 'person', congregationId: f.congregationId },
        })
        await tx.eventFieldValue.create({
          data: { eventId, fieldId: field.id, memberId: who.memberId, congregationId: f.congregationId },
        })
        return f.viewer(who)
      },
    ],
    [
      'its author, who no longer prepares the programmes',
      false,
      async (tx, f, eventId) => {
        const who = await f.person()
        await tx.event.update({ where: { id: eventId }, data: { createdById: who.accountId } })
        return f.viewer(who)
      },
    ],
    ...[Permission.CanManagePrograms, Permission.CanAssignProgramParts, Permission.CanPublishPrograms].map(
      right =>
        [
          `who holds « ${right} »`,
          true,
          async (_tx: Tx, f: Fixture) => f.viewer(await f.person(), [right]),
        ] as (typeof CASES)[number],
    ),
    ...[Permission.CanViewPrograms, Permission.CanViewAbsences, Permission.CanManageProgramTemplates].map(
      right =>
        [
          `who holds « ${right} » alone`,
          false,
          async (_tx: Tx, f: Fixture) => f.viewer(await f.person(), [right]),
        ] as (typeof CASES)[number],
    ),
  ]

  it.each(CASES)('%s: %s', async (_who, expected, prepare) => {
    const seen = await inCongregation(async (tx, f) => {
      const eventId = await f.event()
      const viewer = await prepare(tx, f, eventId)
      return f.sees(viewer, eventId)
    })
    expect(seen).toBe(expected)
  })

  it('adds up its groups, roles and people', async () => {
    const seen = await inCongregation(async (tx, f) => {
      const eventId = await f.event()
      const [first, second, third, other] = [await f.person(), await f.person(), await f.person(), await f.person()]
      const groupId = await f.group(first.memberId)
      const roleId = await f.role()
      await f.give(roleId, { memberId: second.memberId })
      const { congregationId } = f
      await tx.eventAudience.createMany({
        data: [
          { eventId, groupId, congregationId },
          { eventId, roleId, congregationId },
          { eventId, memberId: third.memberId, congregationId },
        ],
      })
      const asked: boolean[] = []
      for (const who of [first, second, third, other]) asked.push(await f.sees(await f.viewer(who), eventId))
      return asked
    })
    expect(seen).toEqual([true, true, true, false])
  })

  // User, 2026-12-03.
  it('stays private once its audience is all gone', async () => {
    const seen = await inCongregation(async (tx, f) => {
      const eventId = await f.event()
      const who = await f.person()
      const groupId = await f.group(who.memberId)
      await tx.eventAudience.create({ data: { eventId, groupId, congregationId: f.congregationId } })
      const before = await f.sees(await f.viewer(who), eventId)
      await tx.publisherGroup.delete({ where: { id: groupId } })
      const manager = await f.viewer(await f.person(), [Permission.CanManagePrograms])
      return [before, await f.sees(await f.viewer(who), eventId), await f.sees(manager, eventId)]
    })
    expect(seen).toEqual([true, false, true])
  })

  it('reads its groups at the time of reading: moving to another group moves what one sees', async () => {
    const seen = await inCongregation(async (tx, f) => {
      const who = await f.person()
      const [north, south] = [await f.group(), await f.group()]
      const [northEvent, southEvent] = [await f.event(), await f.event()]
      const { congregationId } = f
      await tx.eventAudience.createMany({
        data: [
          { eventId: northEvent, groupId: north, congregationId },
          { eventId: southEvent, groupId: south, congregationId },
        ],
      })
      const asks = async (groupId: number) => {
        await tx.member.update({ where: { id: who.memberId }, data: { publisherGroupId: groupId } })
        const viewer = await f.viewer(who)
        return [await f.sees(viewer, northEvent), await f.sees(viewer, southEvent)]
      }
      return [await asks(north), await asks(south)]
    })
    expect(seen).toEqual([
      [true, false],
      [false, true],
    ])
  })

  it('is private by its rows alone, its mark missing', async () => {
    const seen = await inCongregation(async (tx, f) => {
      const eventId = await f.event({ restricted: false })
      await tx.eventAudience.create({ data: { eventId, groupId: await f.group(), congregationId: f.congregationId } })
      return f.sees(await f.viewer(await f.person()), eventId)
    })
    expect(seen).toBe(false)
  })

  it('never counts another’s: an event with no kind and no schedule is nobody’s responsible’s', async () => {
    const seen = await inCongregation(async (_tx, f) => {
      const eventId = await f.event({ templateId: null })
      const who = await f.person()
      await f.give(await f.role(), { memberId: who.memberId })
      return f.sees(await f.viewer(who), eventId)
    })
    expect(seen).toBe(false)
  })
})

describe('seesEvent', () => {
  it('is no for an event that does not exist, whoever asks', async () => {
    const seen = await inCongregation(async (_tx, f) => {
      const manager = await f.viewer(await f.person(), [Permission.CanManagePrograms])
      return [
        await seesEvent(asDb(_tx), manager, 999_999_999, f.congregationId),
        await seesEvent(asDb(_tx), NO_ACCOUNT, 999_999_999, f.congregationId),
      ]
    })
    expect(seen).toEqual([false, false])
  })
})

describe('shownOnSchedules', () => {
  // SHOWN_ON_SCHEDULES sets OR: a spread beside another condition of the same key would drop one of them silently.
  it('asks for both: a published schedule (author rule, 2026-12-06), and an audience they are in', async () => {
    const seen = await inCongregation(async (tx, f) => {
      const who = await f.person()
      const groupId = await f.group(who.memberId)
      const published = await f.event()
      await f.schedule(published)
      const draft = await f.event()
      await f.schedule(draft, { status: 'draft' })
      const { congregationId } = f
      await tx.eventAudience.createMany({
        data: [
          { eventId: published, groupId, congregationId },
          { eventId: draft, groupId, congregationId },
        ],
      })
      const others = await f.event()
      await f.schedule(others)
      const open = await f.event({ restricted: false })
      await f.schedule(open)
      // An event holding no schedule has nothing a schedule document shows (author rule, 2026-12-06).
      await f.event()
      const ids = async (viewer: EventViewer) =>
        (
          await tx.event.findMany({
            where: { congregationId, ...shownOnSchedules(viewer) },
            select: { id: true },
            orderBy: { id: 'asc' },
          })
        ).map(event => event.id)
      const manager = await f.viewer(await f.person(), [Permission.CanManagePrograms])
      return {
        member: await ids(await f.viewer(who)),
        nobody: await ids(NO_ACCOUNT),
        manager: await ids(manager),
        expected: { member: [published, open], nobody: [open], manager: [published, others, open] },
      }
    })
    const { expected, ...read } = seen
    expect(read).toEqual(expected)
  })

  it('never drops a condition beside it', async () => {
    const count = await inCongregation(async (tx, f) => {
      const eventId = await f.event()
      await f.schedule(eventId)
      const viewer = await f.viewer(await f.person(), [Permission.CanManagePrograms])
      const where = { congregationId: f.congregationId, ...shownOnSchedules(viewer) }
      return [
        await tx.event.count({ where: { ...where, startDate: { lt: new Date('2027-01-01') } } }),
        await tx.event.count({
          where: { ...where, AND: [...[shownOnSchedules(viewer).AND ?? []].flat(), SHOWN_ON_SCHEDULES] },
        }),
      ]
    })
    expect(count).toEqual([0, 1])
  })
})

describe('seenBy on an event surface (D64: no status)', () => {
  it('lists every event of the reader, a draft one included', async () => {
    const ids = await inCongregation(async (tx, f) => {
      const who = await f.person()
      const groupId = await f.group(who.memberId)
      const draft = await f.event()
      await f.schedule(draft, { status: 'draft' })
      const bare = await f.event({ restricted: false })
      await tx.eventAudience.create({ data: { eventId: draft, groupId, congregationId: f.congregationId } })
      const rows = await tx.event.findMany({
        where: { congregationId: f.congregationId, ...seenBy(await f.viewer(who)) },
        select: { id: true },
        orderBy: { id: 'asc' },
      })
      return { read: rows.map(row => row.id), expected: [draft, bare] }
    })
    expect(ids.read).toEqual(ids.expected)
  })
})
