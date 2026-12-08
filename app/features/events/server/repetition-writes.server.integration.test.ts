import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

const audited = vi.hoisted(() => [] as { action: string; entityId: number }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId: number }) => audited.push(entry),
}))

// The repetition form's writes: a repetition created with its rhythm, name, answers and
// in-form people. Only what its kind asks is kept: a question of another
// kind, a duty its kind does not fill in the form or a person not of the congregation is left out. A person the
// repetition names is told once, when it is saved naming them, with the assignment notice worded for it. Under
// the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { createRepetition } = await import('./repetition-writes.server')
const { addDays } = await import('~/shared/utils/calendar-day')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  audited.length = 0
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `rep-writes-${process.pid}-${Date.now()}-${seq++}`
        const congregationId = (
          await tx.congregation.create({
            data: { name: stamp, slug: stamp, active: true, timezone: 'Europe/Paris' },
          })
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

/** A kind asking « Lieu », filling « Conducteur » in the form, and two people with an account each. */
async function fixture(tx: Tx, congregationId: number) {
  const person = async (lastname: string) => {
    const member = await tx.member.create({ data: { firstname: 'A', lastname, congregationId } })
    await tx.userAccount.create({
      data: { email: `${lastname}-${seq++}@test.invalid`, password: 'x', memberId: member.id, congregationId },
    })
    return member.id
  }
  const actorId = (
    await tx.userAccount.create({ data: { email: `actor-${seq++}@test.invalid`, password: 'x', congregationId } })
  ).id
  const kind = await tx.eventTemplate.create({ data: { name: 'Prédication', key: `p-${seq++}`, congregationId } })
  const other = await tx.eventTemplate.create({ data: { name: 'Autre', key: `o-${seq++}`, congregationId } })
  const place = await tx.eventKindField.create({
    data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
  })
  const foreign = await tx.eventKindField.create({
    data: { eventKindId: other.id, name: 'Ailleurs', type: 'text', order: 1, congregationId },
  })
  const conductors = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Conducteurs', congregationId } })
  await tx.eventKindScheduleTemplate.create({
    data: { eventKindId: kind.id, scheduleTemplateId: conductors.id, order: 0, inForm: true, congregationId },
  })
  const conductor = await tx.templateItem.create({
    data: { name: 'Conducteur', scheduleTemplateId: conductors.id, congregationId },
  })
  const sound = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Sono', congregationId } })
  await tx.eventKindScheduleTemplate.create({
    data: { eventKindId: kind.id, scheduleTemplateId: sound.id, order: 1, inForm: false, congregationId },
  })
  const mixer = await tx.templateItem.create({ data: { name: 'Sono', scheduleTemplateId: sound.id, congregationId } })
  return {
    actorId,
    kind: kind.id,
    other: other.id,
    place: place.id,
    foreign: foreign.id,
    conductor: conductor.id,
    mixer: mixer.id,
    alain: await person('DUBOIS'),
    eric: await person('GARCIA'),
  }
}

const RHYTHM = { weekDay: 3, startTime: '09:30', endTime: '11:00', validFrom: '2026-12-09', validUntil: null }

describe('createRepetition', () => {
  it('writes its rhythm, name and what its kind asks, leaves out the rest, and tells nobody yet', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const created = await createRepetition(
        tx,
        f.kind,
        {
          ...RHYTHM,
          name: '  Salle du Royaume ',
          fieldValues: {
            [f.place]: { value: 'Salle du Royaume', memberId: null },
            [f.foreign]: { value: 'x', memberId: null },
          },
          assignees: { [f.conductor]: { kind: 'person', id: f.alain }, [f.mixer]: { kind: 'person', id: f.eric } },
        },
        { congregationId, actorId: f.actorId },
      )
      const rule = await tx.recurrenceRule.findFirstOrThrow({
        where: { id: created != null && 'id' in created ? created.id : 0 },
      })
      const notices = (
        await tx.notificationEvent.findMany({ select: { type: true, entityType: true, payload: true } })
      ).map(notice => ({ ...notice, payload: JSON.parse(String(notice.payload)) as unknown }))
      return { f, rule, notices }
    })
    const { f, rule, notices } = outcome
    expect(rule).toMatchObject({
      eventKindId: f.kind,
      ...RHYTHM,
      name: 'Salle du Royaume',
      fieldValues: { [f.place]: { value: 'Salle du Royaume', memberId: null } },
      assignees: { [f.conductor]: f.alain },
    })
    // Told when a schedule of theirs is published, as any assignee is.
    expect(notices).toEqual([])
    expect(audited).toEqual([expect.objectContaining({ action: 'recurrence_rule.created', entityId: rule.id })])
  })

  it('keeps a group or a text only on a duty that allows it, and a group that is gone not at all', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const leader = await tx.member.create({ data: { firstname: 'L', lastname: 'LEADER', congregationId } })
      const group = await tx.publisherGroup.create({
        data: { name: 'Groupe 3', adress: '', responsibleId: leader.id, congregationId },
      })
      await tx.templateItem.update({ where: { id: f.conductor }, data: { allowsGroup: true } })
      const kept = await createRepetition(
        tx,
        f.kind,
        { ...RHYTHM, name: null, fieldValues: {}, assignees: { [f.conductor]: { kind: 'group', id: group.id } } },
        { congregationId, actorId: f.actorId },
      )
      const text = await createRepetition(
        tx,
        f.kind,
        {
          ...RHYTHM,
          name: null,
          fieldValues: {},
          validFrom: '2027-01-06',
          assignees: { [f.conductor]: { kind: 'text', text: 'Autre' } },
        },
        { congregationId, actorId: f.actorId },
      )
      const gone = await createRepetition(
        tx,
        f.kind,
        {
          ...RHYTHM,
          name: null,
          fieldValues: {},
          validFrom: '2027-01-13',
          assignees: { [f.conductor]: { kind: 'group', id: 999999 } },
        },
        { congregationId, actorId: f.actorId },
      )
      const stored = await tx.recurrenceRule.findMany({
        where: { id: { in: [kept, text, gone].flatMap(made => (made != null && 'id' in made ? [made.id] : [])) } },
        orderBy: { id: 'asc' },
        select: { assignees: true },
      })
      return { f, group: group.id, stored: stored.map(rule => rule.assignees) }
    })
    // A group on the duty that allows one is kept; a text the duty does not allow, and a group that is gone, are not.
    expect(outcome.stored).toEqual([{ [outcome.f.conductor]: { group: outcome.group } }, {}, {}])
  })

  it('creates nothing for a kind of another congregation', async () => {
    const created = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      return createRepetition(
        tx,
        f.kind + 1_000_000,
        { ...RHYTHM, name: null, fieldValues: {}, assignees: {} },
        { congregationId, actorId: f.actorId },
      )
    })
    expect(created).toBeNull()
  })

  // A type lasting more than a week may come back every week.
  it('is given to a kind lasting more than a week', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      await tx.eventTemplate.update({ where: { id: f.kind }, data: { wholeDays: true, durationDays: 8 } })
      await createRepetition(
        tx,
        f.kind,
        { ...RHYTHM, name: null, fieldValues: {}, assignees: {} },
        { congregationId, actorId: f.actorId },
      )
      return tx.recurrenceRule.count({ where: { eventKindId: f.kind } })
    })
    expect(outcome).toBe(1)
  })

  // Never no mark at all: the job reads a repetition's own mark only, and a first run would start after the
  // kind's last event, one left ahead among them. Nothing of it is made before its first day.
  it('marks nothing made before its first day', async () => {
    const rule = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const created = await createRepetition(
        tx,
        f.kind,
        { ...RHYTHM, name: null, fieldValues: {}, assignees: {} },
        { congregationId, actorId: f.actorId },
      )
      return tx.recurrenceRule.findFirstOrThrow({ where: { id: created != null && 'id' in created ? created.id : 0 } })
    })
    expect(rule.generatedUntil).toBe(addDays(RHYTHM.validFrom, -1))
  })
})
