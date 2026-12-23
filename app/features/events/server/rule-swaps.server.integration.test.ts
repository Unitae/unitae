import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { absenceWindow } from '~/features/absences/model/absence'
import { turnAt } from '~/features/events/model/rule-rotation'
import { readRuleAssignees } from '~/features/events/model/rule-values'

// The job's swap of a rotating turn whose person is away on the day its event is made: stored on the repetition once,
// the next turn holding the week and the absent one the week after, nobody else moved; a second run changes nothing.
// Under the runtime role, rolled back.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { decideRotationSwaps } = await import('./rule-swaps.server')

const PARIS = 'Europe/Paris'
// A Saturday: its week's Monday is 2026-11-30, the next week's 2026-12-07.
const SATURDAY = '2026-12-05'

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rule-swaps-${process.pid}-${Date.now()}-${seq++}`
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

/** A repetition of a kind whose duty turns through three people from the Saturday, and the three people. */
async function fixture(tx: Tx, congregationId: number) {
  const people = await Promise.all(
    ['DUBOIS', 'GARCIA', 'MARTIN'].map(
      async lastname => (await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })).id,
    ),
  )
  const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
  const rule = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 6,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-11-01',
      assignees: { '1': { turns: people, from: SATURDAY, swaps: {} } } as never,
      congregationId,
    },
  })
  return { people, rule: rule.id }
}

async function absent(tx: Tx, congregationId: number, memberId: number, day: string) {
  const window = absenceWindow({ first: day, last: day }, PARIS)
  await tx.absence.create({
    data: { memberId, startDate: window.startDate, endDate: window.endDate, congregationId },
  })
}

async function storedDuty(tx: Tx, ruleId: number, congregationId: number) {
  const rule = await tx.recurrenceRule.findFirstOrThrow({
    where: { id: ruleId, congregationId },
    select: { assignees: true },
  })
  return readRuleAssignees(rule.assignees)[1]
}

describe('decideRotationSwaps', () => {
  it('swaps a turn whose person is away with the next turn, and stores it on the repetition', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await absent(tx, congregationId, f.people[0], SATURDAY)
      await decideRotationSwaps(tx, f.rule, [SATURDAY], { congregationId, timeZone: PARIS })
      const duty = await storedDuty(tx, f.rule, congregationId)
      return duty
    })
    expect(outcome).toMatchObject({ from: SATURDAY, swaps: { '2026-11-30': 1, '2026-12-07': 0 } })
    expect(outcome && 'turns' in outcome ? turnAt(outcome as never, SATURDAY) : null).toEqual({
      kind: 'person',
      id: expect.any(Number),
    })
  })

  it('stores nothing when nobody is away that day', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await decideRotationSwaps(tx, f.rule, [SATURDAY], { congregationId, timeZone: PARIS })
      return storedDuty(tx, f.rule, congregationId)
    })
    expect(outcome).toMatchObject({ swaps: {} })
  })

  it('does not swap a second time when the job runs again for the same day', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await absent(tx, congregationId, f.people[0], SATURDAY)
      await decideRotationSwaps(tx, f.rule, [SATURDAY], { congregationId, timeZone: PARIS })
      const first = await storedDuty(tx, f.rule, congregationId)
      await decideRotationSwaps(tx, f.rule, [SATURDAY], { congregationId, timeZone: PARIS })
      const second = await storedDuty(tx, f.rule, congregationId)
      return { first, second }
    })
    expect(outcome.second).toEqual(outcome.first)
  })

  it('moves nobody else: the third person keeps the week it had', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await absent(tx, congregationId, f.people[0], SATURDAY)
      await decideRotationSwaps(tx, f.rule, [SATURDAY], { congregationId, timeZone: PARIS })
      const duty = await storedDuty(tx, f.rule, congregationId)
      return { third: f.people[2], holds: duty && 'turns' in duty ? turnAt(duty as never, '2026-12-19') : null }
    })
    expect(outcome.holds).toEqual({ kind: 'person', id: outcome.third })
  })
})
