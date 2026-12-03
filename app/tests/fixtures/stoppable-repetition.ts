import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

// A repetition that can be stopped, and its events as the job made them, for the integration tests of « Arrêter… »
// (plan 7d-3b-1). Under the runtime role, rolled back.

export const PARIS = 'Europe/Paris'
/** Monday 30 November 2026, 10:00 in Paris. */
export const NOW = new Date('2026-11-30T09:00:00Z')

export function stoppableDb() {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
      max: 3,
      connectionTimeoutMillis: 5000,
    }),
  })
}
type Db = ReturnType<typeof stoppableDb>
export type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0]
class Rollback extends Error {}

let seq = 0

/** Runs `fn` in a congregation of its own, then rolls everything back. */
export async function inCongregation<T>(testDb: Db, fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rep-end-${process.pid}-${Date.now()}-${seq++}`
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

interface RuleData {
  weekDay?: number
  validFrom?: string
  validUntil?: string | null
  generatedUntil?: string | null
  name?: string | null
}

/** A field service kind with one repetition on Wednesdays 9:30, conducted by Alain, on a kind still holding its weekday. */
export async function stoppable(tx: Tx, congregationId: number, of: RuleData = {}) {
  const person = async (lastname: string) => {
    const member = await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })
    const account = await tx.userAccount.create({
      data: { email: `${lastname}-${seq++}@test.invalid`, password: 'x', memberId: member.id, congregationId },
    })
    return { member: member.id, account: account.id }
  }
  const actorId = (
    await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
  ).id
  const kind = await tx.eventTemplate.create({
    data: {
      name: 'Prédication',
      key: `p-${seq++}`,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      generatedUntil: '2027-01-30',
      congregationId,
    },
  })
  const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
  await tx.eventKindScheduleTemplate.create({
    data: { eventKindId: kind.id, scheduleTemplateId: template.id, order: 0, inForm: true, congregationId },
  })
  // As « Modèles de planning » writes it: the item is the database's mirror of the duty, and goes with it.
  const duty = await tx.templateServicePart.create({
    data: { name: 'Conducteur', key: `duty-${seq++}`, scheduleTemplateId: template.id, congregationId },
  })
  const conductor = await tx.templateItem.findFirstOrThrow({
    where: { legacyServiceId: duty.id, congregationId },
    select: { id: true },
  })
  const alain = await person('DUBOIS')
  const julien = await person('GIRARD')
  const rule = await tx.recurrenceRule.create({
    data: {
      eventKindId: kind.id,
      weekDay: 3,
      startTime: '09:30',
      endTime: '11:00',
      validFrom: '2026-11-04',
      generatedUntil: '2027-01-30',
      ...of,
      fieldValues: {},
      assignees: { [conductor.id]: alain.member },
      congregationId,
    },
  })
  const f = {
    congregationId,
    actorId,
    kind: kind.id,
    template: template.id,
    conductor: conductor.id,
    alain,
    julien,
    rule: rule.id,
  }
  /** An event as the job made it: its conductor in a published duties schedule, untouched. */
  const event = async (day: string, at: { status?: string; rule?: number; assignee?: number; hour?: string } = {}) => {
    const made = await tx.event.create({
      data: {
        name: 'Prédication',
        templateId: kind.id,
        origin: 'job',
        recurrenceRuleId: at.rule ?? rule.id,
        occurrenceDay: day,
        startDate: combineLocalDateTime(day, at.hour ?? '09:30', PARIS),
        endDate: combineLocalDateTime(day, '11:00', PARIS),
        congregationId,
      },
    })
    const schedule = await tx.schedule.create({
      data: {
        eventId: made.id,
        kind: 'duty',
        name: 'Conducteurs',
        status: at.status ?? 'published',
        scheduleTemplateId: template.id,
        congregationId,
      },
    })
    const item = await tx.item.create({
      data: {
        name: 'Conducteur',
        eventId: made.id,
        scheduleId: schedule.id,
        templateItemId: conductor.id,
        assigneeId: at.assignee ?? alain.member,
        congregationId,
      },
    })
    await tx.event.update({ where: { id: made.id }, data: { contentChangedAt: null } })
    return { id: made.id, schedule: schedule.id, item: item.id }
  }
  return { ...f, event }
}
export type Stoppable = Awaited<ReturnType<typeof stoppable>>

/** The notices of the congregation, oldest first. */
export async function noticesOf(tx: Tx, status = 'pending') {
  const rows = await tx.notificationEvent.findMany({ where: { status }, orderBy: { id: 'asc' } })
  return rows.map(row => ({
    type: row.type,
    recipientId: row.recipientId,
    payload: JSON.parse(String(row.payload)),
  }))
}

/** A « vous êtes attribué » still waiting out its half hour. */
export async function waitingAssigned(
  tx: Tx,
  congregationId: number,
  entity: { type: 'Item' | 'RecurrenceRule'; id: number },
  recipientId: number,
) {
  await tx.notificationEvent.create({
    data: {
      type: 'programme.assignment.assigned',
      entityType: entity.type,
      entityId: entity.id,
      congregationId,
      recipientId,
      payload: '{}',
      debounceKey: `${entity.type}:${entity.id}:user:${recipientId}`,
      debounceUntil: new Date(Date.now() + 600_000),
    },
  })
}
