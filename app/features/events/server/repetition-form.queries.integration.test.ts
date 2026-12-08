import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// What the repetition form shows: its kind's questions and the duties its kind fills in
// the form, the people it may name, and, on a repetition, what it holds. Under the runtime role, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
class Rollback extends Error {}

const { repetitionFormData } = await import('./repetition-form.queries')

afterAll(async () => {
  await testDb.$disconnect()
})

let seq = 0
async function inCongregation<T>(fn: (tx: Tx, congregationId: number) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(async tx => {
      const stamp = `rep-form-${process.pid}-${Date.now()}-${seq++}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      result = await fn(tx, congregationId)
      throw new Rollback()
    })
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  return result as T
}

describe('repetitionFormData', () => {
  it('reads the kind’s questions, its in-form duties only, its people, and a repetition’s rhythm and values', async () => {
    const outcome = await inCongregation(async (tx, congregationId) => {
      const kind = await tx.eventTemplate.create({
        data: { name: 'Prédication', key: `p-${seq++}`, congregationId },
      })
      const place = await tx.eventKindField.create({
        data: { eventKindId: kind.id, name: 'Lieu', type: 'text', order: 1, congregationId },
      })
      const conductors = await tx.scheduleTemplate.create({
        data: { kind: 'duty', name: 'Conducteurs', congregationId },
      })
      await tx.eventKindScheduleTemplate.create({
        data: { eventKindId: kind.id, scheduleTemplateId: conductors.id, order: 0, inForm: true, congregationId },
      })
      const conductor = await tx.templateItem.create({
        data: { name: 'Conducteur', order: 1, scheduleTemplateId: conductors.id, congregationId },
      })
      const sound = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Sono', congregationId } })
      await tx.eventKindScheduleTemplate.create({
        data: { eventKindId: kind.id, scheduleTemplateId: sound.id, order: 1, inForm: false, congregationId },
      })
      await tx.templateItem.create({ data: { name: 'Sono', scheduleTemplateId: sound.id, congregationId } })
      const alain = await tx.member.create({ data: { firstname: 'Alain', lastname: 'DUBOIS', congregationId } })
      await tx.member.create({
        data: { firstname: 'Parti', lastname: 'ZED', leftAt: new Date('2026-01-01'), congregationId },
      })
      const rule = await tx.recurrenceRule.create({
        data: {
          eventKindId: kind.id,
          weekDay: 3,
          startTime: '10:00',
          endTime: '11:30',
          validFrom: '2026-12-09',
          name: 'Salle du Royaume',
          fieldValues: { [place.id]: { value: 'Salle du Royaume', memberId: null } },
          assignees: { [conductor.id]: alain.id },
          congregationId,
        },
      })
      return {
        ids: { kind: kind.id, place: place.id, conductor: conductor.id, alain: alain.id, rule: rule.id },
        fresh: await repetitionFormData(tx, { kindId: kind.id, ruleId: null }, congregationId, '2026-12-02'),
        held: await repetitionFormData(tx, { kindId: null, ruleId: rule.id }, congregationId, '2026-12-02'),
        none: await repetitionFormData(tx, { kindId: kind.id + 1_000_000, ruleId: null }, congregationId, '2026-12-02'),
      }
    })
    const { ids, fresh, held, none } = outcome
    expect(fresh).toMatchObject({
      kind: {
        id: ids.kind,
        name: 'Prédication',
        wholeDays: false,
        // Its repetition to come, not hours of its own.
        habit: { count: 1, usualDay: 3, latestDay: 3, startTime: '10:00', endTime: '11:30' },
      },
      fields: [{ id: ids.place, name: 'Lieu', type: 'text' }],
      duties: [
        { id: ids.conductor, name: 'Conducteur', scheduleName: 'Conducteurs', allowsGroup: false, allowsText: false },
      ],
      people: [{ id: ids.alain, firstname: 'Alain', lastname: 'DUBOIS' }],
      rule: null,
    })
    expect(held?.rule).toEqual({
      id: ids.rule,
      weekDay: 3,
      startTime: '10:00',
      endTime: '11:30',
      validFrom: '2026-12-09',
      validUntil: null,
      name: 'Salle du Royaume',
      format: null,
      answers: [{ fieldId: ids.place, entry: { value: 'Salle du Royaume', memberId: null } }],
      assignees: { [ids.conductor]: { kind: 'person', id: ids.alain } },
    })
    expect(held?.kind.id).toBe(ids.kind)
    expect(none).toBeNull()
  })
})

// « Pour qui » on the repetition form: a new one starts from its kind's default, one that exists shows its own,
// and a kind counted for the averages offers none.
const { inAudienceCongregation } = await import('./audience.test-fixture')
const { writeAudience } = await import('./event-audience.server')

describe('repetitionFormData, who it is for', () => {
  const today = '2026-12-04'

  it('starts a new one from its kind’s default, and shows a repetition’s own', async () => {
    const outcome = await inAudienceCongregation(async f => {
      await writeAudience(f.db, { eventKindId: f.kindId }, f.some({ roles: [f.roles[0]] }), f.congregationId)
      await writeAudience(f.db, { recurrenceRuleId: f.ruleId }, f.some({ groups: [f.groups[1]] }), f.congregationId)
      const fresh = await repetitionFormData(f.db, { kindId: f.kindId, ruleId: null }, f.congregationId, today)
      const held = await repetitionFormData(f.db, { kindId: null, ruleId: f.ruleId }, f.congregationId, today)
      return { f, fresh: fresh?.audience?.value, held: held?.audience?.value, groups: held?.audience?.choices.groups }
    })
    const { f } = outcome
    expect(outcome.fresh).toEqual(f.some({ roles: [f.roles[0]] }))
    expect(outcome.held).toEqual(f.some({ groups: [f.groups[1]] }))
    expect(outcome.groups?.map(group => group.id).sort()).toEqual([...f.groups].sort())
  })

  it.each(['midweek', 'weekend'])('offers none on a kind counted « %s »', async attendanceKind => {
    const audience = await inAudienceCongregation(async f => {
      await f.db.eventTemplate.update({ where: { id: f.kindId }, data: { attendanceKind } })
      return (await repetitionFormData(f.db, { kindId: f.kindId, ruleId: null }, f.congregationId, today))?.audience
    })
    expect(audience).toBeNull()
  })
})
