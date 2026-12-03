import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { heldDuties } from '~/tests/fixtures/duty-holders'
import { noticesOf, waitingAssigned } from '~/tests/fixtures/stoppable-repetition'

// A duty given to a group tells its overseer and its assistant (spec D24, D61), as a person's tells them, each notice
// naming the group; a text tells nobody, and the group's members are not written to. In a congregation of its own,
// rolled back.

// A cancellation goes straight to the e-mail queue: kept here, never on a real one.
const sent = vi.hoisted((): { notificationType: string; recipientId: number; payload: string }[] => [])
vi.mock('~/shared/infra/email-queue.server', () => ({
  emailQueue: { add: (_name: string, job: (typeof sent)[number]) => Promise.resolve(sent.push(job)) },
}))

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { publishSchedule } = await import('./schedule-status.server')
const { deleteSchedule } = await import('./schedule-changes.server')
const { cancelledAssignments } = await import('./cancelled-assignments.queries')
const { tellMoved } = await import('./repetition-notices.server')
const { buildAssignmentContext, dispatchAssignmentDiffs } = await import('./notify-assignment.server')
const { dutyHolderDiffs } = await import('./duty-holder-diffs.queries')
const { deletePublisherGroup } = await import('~/features/publishers/server/publisher-group-mutations.server')

afterAll(async () => {
  await testDb.$disconnect()
})

beforeEach(() => {
  sent.length = 0
})

type Fixture = Awaited<ReturnType<typeof heldDuties>>
interface Run {
  db: TransactionClient
  tx: Tx
  f: Fixture
  congregationId: number
  actorId: number
}

async function inCongregation<T>(fn: (run: Run) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `group-notices-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        const f = await heldDuties(tx, congregationId)
        result = await fn({ db: tx as unknown as TransactionClient, tx, f, congregationId, actorId })
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

/** Who is told, by name of the fixture's people. */
const whoOf = (f: Fixture) =>
  new Map([
    [f.group.overseer.memberId, 'overseer'],
    [f.group.assistant.memberId, 'assistant'],
    [f.group.member.memberId, 'member'],
    [f.person.memberId, 'person'],
  ])
const told = (f: Fixture, targets: { memberId: number; assignmentName: string; group?: string }[]) =>
  targets
    .map(
      ({ memberId, assignmentName, group }) =>
        `${assignmentName}: ${whoOf(f).get(memberId)}${group ? ` (${group})` : ''}`,
    )
    .sort()

const EVERYONE = ['Confluence: assistant (Groupe Nord)', 'Confluence: overseer (Groupe Nord)', 'Gare: person']

describe('a duty a group holds tells its overseer and its assistant', () => {
  it('when its schedule is published', async () => {
    const o = await inCongregation(async ({ db, tx, f, congregationId, actorId }) => {
      await tx.schedule.update({ where: { id: f.scheduleId }, data: { status: 'draft' } })
      const result = await publishSchedule(db, f.scheduleId, congregationId, actorId)
      return { f, targets: result != null && 'notifyTargets' in result ? result.notifyTargets : [] }
    })
    expect(told(o.f, o.targets)).toEqual(EVERYONE)
  })

  it('when its published schedule is deleted', async () => {
    const o = await inCongregation(async ({ db, f, congregationId, actorId }) => ({
      f,
      targets: (await deleteSchedule(db, f.scheduleId, congregationId, actorId))?.notifyTargets ?? [],
    }))
    expect(told(o.f, o.targets)).toEqual(EVERYONE)
  })

  it('not an assistant the group has not', async () => {
    const o = await inCongregation(async ({ db, tx, f, congregationId, actorId }) => {
      await tx.publisherGroup.update({ where: { id: f.group.id }, data: { deputyId: null } })
      return { f, targets: (await deleteSchedule(db, f.scheduleId, congregationId, actorId))?.notifyTargets ?? [] }
    })
    expect(told(o.f, o.targets)).toEqual(['Confluence: overseer (Groupe Nord)', 'Gare: person'])
  })

  it('when its event goes with its repetition or its kind', async () => {
    const o = await inCongregation(async ({ db, f, congregationId }) => ({
      f,
      cancelled: await cancelledAssignments(db, [f.eventId], { congregationId, now: new Date('2027-01-01T00:00:00Z') }),
    }))
    expect(
      told(
        o.f,
        o.cancelled.map(each => each.target),
      ),
    ).toEqual(EVERYONE)
  })

  it('when its repetition moves it, the group named in each line', async () => {
    const o = await inCongregation(async ({ db, tx, f, congregationId, actorId }) => {
      const rule = await tx.recurrenceRule.create({
        data: {
          ...{ eventKindId: f.kindId, weekDay: 6, startTime: '09:30', endTime: '11:00', validFrom: '2027-01-01' },
          congregationId,
        },
      })
      const event = await tx.event.findUniqueOrThrow({ where: { id: f.eventId } })
      const was = { id: event.id, startDate: new Date('2027-03-05T08:30:00Z'), endDate: event.endDate, allDay: false }
      await tellMoved(db, rule.id, [was], { congregationId, actorId, timeZone: 'Europe/Paris', namedTold: false })
      return { f, notices: await noticesOf(tx) }
    })
    const lines = (accountId: number) =>
      o.notices
        .filter(notice => notice.recipientId === accountId)
        .flatMap(notice => notice.payload.moves.map((move: { assignmentName: string; group?: string }) => move.group))
    expect(lines(o.f.group.overseer.accountId)).toEqual(['Groupe Nord'])
    expect(lines(o.f.group.assistant.accountId)).toEqual(['Groupe Nord'])
    expect(lines(o.f.group.member.accountId)).toEqual([])
    expect(o.notices).toHaveLength(3)
  })
})

describe('dutyHolderDiffs, on a published schedule', () => {
  const open = { assigneeId: null, assigneeGroupId: null, assigneeText: null }

  async function change(before: (f: Fixture) => object, after: (f: Fixture) => object, waiting = false) {
    return inCongregation(async ({ db, tx, f, congregationId, actorId }) => {
      const item = { type: 'Item' as const, id: f.slots.group.id }
      if (waiting) await waitingAssigned(tx, congregationId, item, f.group.overseer.accountId)
      const event = await tx.event.findUniqueOrThrow({ where: { id: f.eventId } })
      const diffs = await dutyHolderDiffs(db, { ...open, ...before(f) }, { ...open, ...after(f) }, congregationId)
      await dispatchAssignmentDiffs(
        db,
        buildAssignmentContext({
          event,
          assignmentName: 'Confluence',
          entityType: 'Item',
          entityId: item.id,
          ...{ congregationId, actorId, locale: 'fr', timezone: 'Europe/Paris' },
        }),
        diffs,
      )
      const notices = [
        ...(await noticesOf(tx)),
        ...sent.map(job => ({
          type: job.notificationType,
          recipientId: job.recipientId,
          payload: JSON.parse(job.payload),
        })),
      ]
      const who = new Map([
        [f.group.overseer.accountId, 'overseer'],
        [f.group.assistant.accountId, 'assistant'],
        [f.group.member.accountId, 'member'],
        [f.person.accountId, 'person'],
      ])
      return notices
        .map(each => {
          const type = each.type.replace('programme.assignment.', '')
          return `${type} ${who.get(each.recipientId ?? 0)}${each.payload.group ? ` (${each.payload.group})` : ''}`
        })
        .sort()
    })
  }
  const toGroup = (f: Fixture) => ({ assigneeGroupId: f.group.id })
  const toPerson = (f: Fixture) => ({ assigneeId: f.person.memberId })
  const toText = () => ({ assigneeText: 'Mairie' })

  it('tells the group’s leaders, and the person it is taken from', async () => {
    expect(await change(toPerson, toGroup)).toEqual([
      'assigned assistant (Groupe Nord)',
      'assigned overseer (Groupe Nord)',
      'unassigned person',
    ])
  })

  it('tells the leaders of a group it is taken from, and the person it goes to', async () => {
    expect(await change(toGroup, toPerson)).toEqual([
      'assigned person',
      'unassigned assistant (Groupe Nord)',
      'unassigned overseer (Groupe Nord)',
    ])
  })

  it('tells nobody of a text', async () => {
    expect(await change(() => ({}), toText)).toEqual([])
    expect(await change(toText, () => ({}))).toEqual([])
  })

  it('tells nobody when the group keeps it', async () => {
    expect(await change(toGroup, toGroup)).toEqual([])
  })

  it('a person who leads the group it goes to: one notice, the group’s', async () => {
    const result = await change(f => ({ assigneeId: f.group.overseer.memberId }), toGroup, true)
    expect(result).toEqual(['assigned assistant (Groupe Nord)', 'assigned overseer (Groupe Nord)'])
  })
})

// Given to a group within the half hour, the notice still waits: whoever leads the group by the time it is taken back,
// the one it was written to is not told it is theirs, and nobody is told of a cancellation of what nobody heard of.
describe('a group’s notice still waiting', () => {
  async function afterGiving(
    then: (run: Run, give: (before: object, after: object) => Promise<void>) => Promise<unknown>,
  ) {
    return inCongregation(async run => {
      const { db, tx, f, congregationId, actorId } = run
      const event = await tx.event.findUniqueOrThrow({ where: { id: f.eventId } })
      const open = { assigneeId: null, assigneeGroupId: null, assigneeText: null }
      const give = (before: object, after: object) =>
        dispatchAssignmentDiffs(
          db,
          buildAssignmentContext({
            event,
            assignmentName: 'Confluence',
            entityType: 'Item',
            entityId: f.slots.group.id,
            ...{ congregationId, actorId, locale: 'fr', timezone: 'Europe/Paris' },
          }),
          () => dutyHolderDiffs(db, { ...open, ...before }, { ...open, ...after }, congregationId),
        )
      await give({}, { assigneeGroupId: f.group.id })
      await then(run, give)
      const who = new Map([
        [f.group.overseer.accountId, 'overseer'],
        [f.group.assistant.accountId, 'assistant'],
        [f.person.accountId, 'person'],
      ])
      const name = (each: { recipientId: number | null }) => who.get(each.recipientId ?? 0)
      return {
        waiting: (await noticesOf(tx)).map(name).sort(),
        cancelled: (await noticesOf(tx, 'cancelled')).map(name).sort(),
        sent: sent.map(name).sort(),
      }
    })
  }

  it('goes when the duty is taken back, though the group is now led by another', async () => {
    const o = await afterGiving(async ({ tx, f }, give) => {
      await tx.publisherGroup.update({ where: { id: f.group.id }, data: { responsibleId: f.person.memberId } })
      await give({ assigneeGroupId: f.group.id }, {})
    })
    expect(o).toEqual({ waiting: [], cancelled: ['assistant', 'overseer'], sent: [] })
  })

  it('goes when the group is deleted, and nobody is told', async () => {
    const o = await afterGiving(({ db, f, congregationId, actorId }) =>
      deletePublisherGroup(db, f.group.id, congregationId, actorId),
    )
    expect(o).toEqual({ waiting: [], cancelled: ['assistant', 'overseer'], sent: [] })
  })

  it('leaves a person’s on the same duty alone', async () => {
    const o = await afterGiving(async ({ tx, f, congregationId }, give) => {
      await waitingAssigned(tx, congregationId, { type: 'Item', id: f.slots.group.id }, f.person.accountId)
      await give({ assigneeGroupId: f.group.id }, {})
    })
    expect(o.waiting).toEqual(['person'])
  })

  it('once sent, the group’s leaders are told it was taken back', async () => {
    const o = await afterGiving(async ({ tx, f }, give) => {
      await tx.notificationEvent.updateMany({ where: {}, data: { status: 'sent' } })
      await give({ assigneeGroupId: f.group.id }, {})
    })
    expect(o).toEqual({ waiting: [], cancelled: [], sent: ['assistant', 'overseer'] })
  })
})
