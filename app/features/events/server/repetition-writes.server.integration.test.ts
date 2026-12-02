import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

const audited = vi.hoisted(() => [] as { action: string; entityId: number }[])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; entityId: number }) => audited.push(entry),
}))

// The repetition form's writes (spec D55, D56, plan 7d-2d): a repetition created with its rhythm, name, answers and
// in-form people; its name, answers and people changed later. Only what its kind asks is kept: a question of another
// kind, a duty its kind does not fill in the form or a person not of the congregation is left out. A person the
// repetition names is told once, when it is saved naming them (D72), with the assignment notice worded for it. Under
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

const { createRepetition, updateRepetitionValues } = await import('./repetition-writes.server')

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
  it('writes its rhythm, name and what its kind asks, leaves out the rest, and tells the person it names', async () => {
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
          assignees: { [f.conductor]: f.alain, [f.mixer]: f.eric },
        },
        { congregationId, actorId: f.actorId },
      )
      const rule = await tx.recurrenceRule.findFirstOrThrow({ where: { id: created?.id } })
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
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      type: 'programme.assignment.assigned',
      entityType: 'RecurrenceRule',
      payload: {
        eventName: 'Salle du Royaume',
        eventDate: 'chaque mercredi à 09:30, à partir du 9 déc.',
        assignmentName: 'Conducteur',
        role: 'servant',
        link: '/board',
      },
    })
    expect(audited).toEqual([expect.objectContaining({ action: 'recurrence_rule.created', entityId: rule.id })])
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
})

describe('updateRepetitionValues', () => {
  it('changes its name, answers and people, telling only a person it newly names, and leaves its rhythm', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const f = await fixture(tx, congregationId)
      const created = await createRepetition(
        tx,
        f.kind,
        { ...RHYTHM, name: null, fieldValues: {}, assignees: { [f.conductor]: f.alain } },
        { congregationId, actorId: f.actorId },
      )
      const id = created?.id ?? 0
      await tx.notificationEvent.deleteMany({})
      const same = await updateRepetitionValues(
        tx,
        id,
        { name: null, fieldValues: {}, assignees: { [f.conductor]: f.alain } },
        { congregationId, actorId: f.actorId },
      )
      const unchanged = await tx.notificationEvent.count()
      await updateRepetitionValues(
        tx,
        id,
        {
          name: 'Visio',
          fieldValues: { [f.place]: { value: 'Zoom', memberId: null } },
          assignees: { [f.conductor]: f.eric },
        },
        { congregationId, actorId: f.actorId },
      )
      return {
        f,
        same,
        unchanged,
        rule: await tx.recurrenceRule.findFirstOrThrow({ where: { id } }),
        notified: await tx.notificationEvent.count(),
      }
    })
    expect(outcome.same).not.toBeNull()
    expect(outcome.unchanged).toBe(0)
    expect(outcome.rule).toMatchObject({
      ...RHYTHM,
      name: 'Visio',
      fieldValues: { [outcome.f.place]: { value: 'Zoom', memberId: null } },
      assignees: { [outcome.f.conductor]: outcome.f.eric },
    })
    expect(outcome.notified).toBe(1)
  })
})
