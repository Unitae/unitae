import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'

// Whether a duty may go to a group or to a text (spec D61), set on a schedule template's duty and on an event's, like
// the roles allowed: a form that does not ask leaves it as it is, and a copied template copies it. In a congregation of
// its own, rolled back.

const audited = vi.hoisted((): { action: string; metadata?: unknown }[] => [])
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: (entry: { action: string; metadata?: unknown }) => audited.push(entry),
}))

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})
class Rollback extends Error {}

const { upsertTemplateServicePart } = await import('./template-items.server')
const { addServicePartAssignment, updateServicePartAssignment } = await import('./event-parts.server')
const { duplicateScheduleTemplate } = await import('./duplicate-schedule-template.server')
const { listDutyGroups, templateDutyHolderKinds } = await import('./duty-holder-kinds.server')
const { getEventProgramme } = await import('./event-part-assignments.server')

afterAll(async () => {
  await testDb.$disconnect()
})

interface Run {
  db: TransactionClient
  congregationId: number
  actorId: number
  templateId: number
  eventId: number
  scheduleId: number
}

async function inCongregation<T>(fn: (run: Run) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `holder-kinds-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Points', congregationId } })
        const day = new Date('2027-03-06T08:00:00Z')
        const event = await tx.event.create({
          data: { name: 'Témoignage', startDate: day, endDate: day, congregationId },
        })
        const schedule = await tx.schedule.create({
          data: { eventId: event.id, kind: 'duty', name: 'Points', congregationId },
        })
        const db = tx as unknown as TransactionClient
        result = await fn({
          ...{ db, congregationId, actorId, templateId: template.id, eventId: event.id, scheduleId: schedule.id },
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

const both = { allowsGroup: true, allowsText: true }
const neither = { allowsGroup: false, allowsText: false }

describe('a template’s duty', () => {
  const upsert = (run: Run, duty: { id?: number; name?: string; holders?: typeof both }) =>
    upsertTemplateServicePart(
      run.db,
      { scheduleTemplateId: run.templateId, templateId: null },
      { name: 'Confluence', key: 'confluence', allowedRoleIds: [], ...duty },
      run.congregationId,
      run.actorId,
    )
  const kindsOf = async (run: Run, id: number) =>
    (await templateDutyHolderKinds(run.db, [id], run.congregationId)).get(id)

  it('goes to a person only until told otherwise', async () => {
    expect(await inCongregation(async run => kindsOf(run, (await upsert(run, {})).id))).toEqual(neither)
  })

  it('is made, then changed, with what it allows', async () => {
    const read = await inCongregation(async run => {
      const made = await upsert(run, { holders: both })
      const first = await kindsOf(run, made.id)
      await upsert(run, { id: made.id, holders: { allowsGroup: false, allowsText: true } })
      return [first, await kindsOf(run, made.id)]
    })
    expect(read).toEqual([both, { allowsGroup: false, allowsText: true }])
  })

  it('keeps it when renamed by a form that does not ask', async () => {
    const read = await inCongregation(async run => {
      const made = await upsert(run, { holders: both })
      await upsert(run, { id: made.id, name: 'Place Bellecour' })
      return kindsOf(run, made.id)
    })
    expect(read).toEqual(both)
  })

  it('gives it to its copy when the template is duplicated', async () => {
    const read = await inCongregation(async run => {
      await upsert(run, { holders: { allowsGroup: true, allowsText: false } })
      await upsert(run, { name: 'Gare' })
      const copy = await duplicateScheduleTemplate(run.db, run.templateId, run.congregationId, run.actorId)
      const items = await run.db.templateItem.findMany({
        where: { scheduleTemplateId: copy?.id, congregationId: run.congregationId },
        orderBy: { order: 'asc' },
        select: { name: true, allowsGroup: true, allowsText: true },
      })
      return items
    })
    expect(read).toEqual([
      { name: 'Confluence', allowsGroup: true, allowsText: false },
      { name: 'Gare', ...neither },
    ])
  })
})

describe('an event’s duty', () => {
  const read = async (run: Run) =>
    (await getEventProgramme(run.db, run.eventId, run.congregationId))?.eventServiceParts.map(
      ({ name, allowsGroup, allowsText }) => ({ name, allowsGroup, allowsText }),
    )
  const add = (run: Run, holders?: typeof both) =>
    addServicePartAssignment(
      run.db,
      {
        ...{ eventId: run.eventId, name: 'Confluence', allowedRoleIds: [], congregationId: run.congregationId },
        ...{ scheduleId: run.scheduleId, holders },
      },
      run.actorId,
    )
  const update = (run: Run, id: number, holders?: typeof both) =>
    updateServicePartAssignment(
      run.db,
      id,
      { name: 'Gare', allowedRoleIds: [], holders },
      run.congregationId,
      run.actorId,
    )

  it('is added by hand with what it allows, a person only otherwise', async () => {
    const services = await inCongregation(async run => {
      await add(run, both)
      await add(run)
      return read(run)
    })
    expect(services).toEqual([
      { name: 'Confluence', ...both },
      { name: 'Confluence', allowsGroup: undefined, allowsText: undefined },
    ])
  })

  it('is changed with what it allows, and kept by a form that does not ask', async () => {
    const services = await inCongregation(async run => {
      const { id } = await add(run, both)
      await update(run, id)
      const kept = await read(run)
      await update(run, id, { allowsGroup: true, allowsText: false })
      return [kept, await read(run)]
    })
    expect(services).toEqual([
      [{ name: 'Gare', ...both }],
      [{ name: 'Gare', allowsGroup: true, allowsText: undefined }],
    ])
  })
})

// Who may take a duty is audited, whoever may beside the roles (audit() writes after the transaction: the calls are read).
describe('the audit of what a duty may go to', () => {
  const service = { eventId: 0, name: 'Confluence', allowedRoleIds: [] }
  async function kept(act: (run: Run) => Promise<unknown>) {
    audited.length = 0
    await inCongregation(act)
    return audited.map(entry => entry.metadata)
  }

  it('keeps a duty added with a group or a text, and its changes; nothing when nothing changes', async () => {
    const entries = await kept(async run => {
      const base = { ...service, eventId: run.eventId, scheduleId: run.scheduleId, congregationId: run.congregationId }
      const made = await addServicePartAssignment(run.db, { ...base, holders: both }, run.actorId)
      await addServicePartAssignment(run.db, { ...base, holders: neither }, run.actorId)
      const change = (holders?: typeof both) =>
        updateServicePartAssignment(
          run.db,
          made.id,
          { name: 'Gare', allowedRoleIds: [], holders },
          run.congregationId,
          run.actorId,
        )
      await change(both)
      await change()
      await change(neither)
    })
    expect(entries).toEqual([
      { added: [], removed: [], holders: { from: neither, to: both } },
      { added: [], removed: [], holders: { from: both, to: neither } },
    ])
  })
})

describe('listDutyGroups', () => {
  it('gives the groups by name, each with its overseer and how many it counts, those who left aside', async () => {
    const groups = await inCongregation(async run => {
      const member = (firstname: string, over: object = {}) =>
        run.db.member.create({ data: { firstname, lastname: 'TEST', congregationId: run.congregationId, ...over } })
      for (const name of ['Sud', 'Élise', 'Nord']) {
        const lead = await member(`Resp ${name}`)
        const group = await run.db.publisherGroup.create({
          data: { name, adress: '', responsibleId: lead.id, congregationId: run.congregationId },
        })
        await run.db.member.update({ where: { id: lead.id }, data: { publisherGroupId: group.id } })
        if (name === 'Nord') {
          await member('Léa', { publisherGroupId: group.id })
          await member('Parti', { publisherGroupId: group.id, leftAt: new Date() })
        }
      }
      return listDutyGroups(run.db, run.congregationId)
    })
    expect(groups.map(({ id: _id, ...group }) => group)).toEqual([
      { name: 'Élise', responsible: { firstname: 'Resp Élise', lastname: 'TEST' }, members: 1 },
      { name: 'Nord', responsible: { firstname: 'Resp Nord', lastname: 'TEST' }, members: 2 },
      { name: 'Sud', responsible: { firstname: 'Resp Sud', lastname: 'TEST' }, members: 1 },
    ])
  })
})
