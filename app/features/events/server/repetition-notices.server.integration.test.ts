import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'
import { setItemPeople } from '~/tests/helpers/part-people'

// The notice of moved assignments (D67; plan 7d-3a): one per person, and a change put right before it leaves is told from
// the date its reader knows, or not at all. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}
const PARIS = 'Europe/Paris'

const { tellMoved } = await import('./repetition-notices.server')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rep-notices-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: PARIS } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        result = await fn(tx, congregationId)
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

const at = (day: string, time = '09:30') => combineLocalDateTime(day, time, PARIS)

/** A repetition, one event on `day` with a published programme whose part has a speaker and a reader. */
async function fixture(tx: Tx, congregationId: number, day: string) {
  const person = async (lastname: string, active = true) => {
    const member = await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })
    const account = await tx.userAccount.create({
      data: { email: `${lastname}-${seq++}@test.invalid`, password: 'x', active, memberId: member.id, congregationId },
    })
    return { member: member.id, account: account.id }
  }
  const [speaker, reader, gone] = [await person('DUBOIS'), await person('GIRARD'), await person('PARTI', false)]
  const kind = await tx.eventTemplate.create({ data: { name: 'Réunion', key: `n-${seq++}`, congregationId } })
  const rule = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 1,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-12-07',
      congregationId,
    },
  })
  const event = await tx.event.create({
    data: {
      name: 'Réunion',
      templateId: kind.id,
      recurrenceRuleId: rule.id,
      occurrenceDay: day,
      startDate: at(day),
      endDate: at(day, '11:00'),
      congregationId,
    },
  })
  const schedule = await tx.schedule.create({
    data: { eventId: event.id, kind: 'programme', name: 'Programme', status: 'published', congregationId },
  })
  const part = async (name: string, assigneeId: number, assistantId: number | null) => {
    const item = await tx.item.create({
      data: { name, eventId: event.id, scheduleId: schedule.id, congregationId },
    })
    await setItemPeople(tx as never, item.id, { assigneeId, assistantId })
    return item.id
  }
  await part('Perles', speaker.member, reader.member)
  await part('Lecture', reader.member, null)
  await part('Prière', gone.member, null)
  const actorId = speaker.account
  const move = async (from: string, to: string) => {
    const was = { id: event.id, startDate: at(from), endDate: at(from, '11:00'), allDay: false }
    await tx.event.update({ where: { id: event.id }, data: { startDate: at(to), endDate: at(to, '11:00') } })
    await tellMoved(tx, rule.id, [was], { congregationId, actorId, timeZone: PARIS, newly: new Set() })
  }
  const pending = async () =>
    (await tx.notificationEvent.findMany({ where: { status: 'pending' }, orderBy: { id: 'asc' } })).map(notice => ({
      recipient: notice.recipientId,
      moves: (
        JSON.parse(String(notice.payload)) as {
          moves: { assignmentName: string; role: string; before: string; after: string }[]
        }
      ).moves.map(each => [each.assignmentName, each.role, each.before, each.after]),
    }))
  return { speaker, reader, move, pending }
}

describe('tellMoved', () => {
  it('tells each person once, with every assignment of theirs it moved, and no one without an active account', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, '2026-12-09')
      await f.move('2026-12-09', '2026-12-07')
      return { f, pending: await f.pending() }
    })
    const [was, is] = ['mer. 9 déc. 09:30', 'lun. 7 déc. 09:30']
    expect(o.pending).toEqual([
      { recipient: o.f.speaker.account, moves: [['Perles', 'speaker', was, is]] },
      {
        recipient: o.f.reader.account,
        moves: [
          ['Perles', 'reader', was, is],
          ['Lecture', 'speaker', was, is],
        ],
      },
    ])
  })

  it('adds a change made again before it leaves, from the date its reader knows', async () => {
    const o = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, '2026-12-09')
      await f.move('2026-12-09', '2026-12-07')
      await f.move('2026-12-07', '2026-12-11')
      return { f, pending: await f.pending() }
    })
    expect(o.pending.find(notice => notice.recipient === o.f.speaker.account)?.moves).toEqual([
      ['Perles', 'speaker', 'mer. 9 déc. 09:30', 'ven. 11 déc. 09:30'],
    ])
  })

  it('tells nothing of one put back as it was', async () => {
    const pending = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId, '2026-12-09')
      await f.move('2026-12-09', '2026-12-07')
      await f.move('2026-12-07', '2026-12-09')
      return f.pending()
    })
    expect(pending).toEqual([])
  })
})
