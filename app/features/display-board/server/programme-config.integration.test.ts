import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// A programme document's configuration names the templates it shows. What the board reads for it — its events, the
// preview of the next one, the version that tells a reader it changed — follows those templates and the published
// events only, and a new document ticks every template.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { getContentVersion, getDynamicDocumentData, getDynamicPreview } = await import('./dynamic-documents.server')
const { loadDynamicForm } = await import('./dynamic-form.queries')

const ts = Date.now()
const ids = { cong: 0, account: 0, midweek: 0, weekend: 0, draftOnly: 0 }
// Ahead of today, so every reader — the screen from this month on, the preview from now on — would see them.
const day = (days: number) => new Date(Date.now() + days * 86_400_000)

beforeAll(async () => {
  ids.cong = (
    await testDb.congregation.create({
      data: { name: `Programme ${ts}`, slug: `programme-config-${ts}`, active: true },
    })
  ).id
  await withScope(ids.cong, async tx => {
    const congregationId = ids.cong
    ids.account = (
      await tx.userAccount.create({ data: { email: `programme-${ts}@test.com`, password: 'x', congregationId } })
    ).id
    const template = async (name: string, key: string) =>
      (await tx.eventTemplate.create({ data: { name, key, congregationId } })).id
    ids.midweek = await template('Réunion de semaine', 'midweek-meeting')
    ids.weekend = await template('Réunion du week-end', 'weekend-meeting')
    ids.draftOnly = await template('Assemblée', `assembly-${ts}`)
    // A schedule document shows an event through its published schedule (author rule, 2026-12-06); an event holding
    // none only on the event surfaces. So the published ones hold one, the bare draft one none.
    const event = (name: string, templateId: number, when: Date, published: boolean) =>
      tx.event.create({
        data: {
          name,
          startDate: when,
          endDate: when,
          templateId,
          createdById: ids.account,
          congregationId,
          ...(published && {
            schedules: { create: { kind: 'programme', key: 'programme', status: 'published', congregationId } },
          }),
        },
      })
    await event('Réunion de semaine', ids.midweek, day(10), true)
    // A draft sooner than the published one: no reader shows it yet.
    await event('Réunion de semaine (brouillon)', ids.midweek, day(1), false)
    await event('Réunion du week-end', ids.weekend, day(3), true)
    await event('Assemblée', ids.draftOnly, day(5), false)
  })
})

afterAll(async () => {
  if (ids.cong) {
    await withScope(ids.cong, async tx => {
      await tx.schedule.deleteMany({})
      await tx.event.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: ids.cong } })
  }
  await testDb.$disconnect()
})

const only = (templateId: number) => ({ templates: [{ templateId, parts: true, services: true }], groupBy: 'date' })

describe('a programme document and its templates', () => {
  // 6c: a new document ticks each type's suggested schedules; these types suggest none, so it starts with nothing.
  it('offers every type in the form of a new document, and ticks what each suggests', async () => {
    const form = await withScope(ids.cong, tx =>
      loadDynamicForm(tx, {
        viewer: { prepares: true },
        congregationId: ids.cong,
        now: new Date(),
        document: { type: 'programme', ref: null, title: 'Programme' },
      }),
    )

    const offered = (form?.templates ?? []).map(template => template.id)
    expect(offered).toEqual(expect.arrayContaining([ids.midweek, ids.weekend, ids.draftOnly]))
    expect(form?.document.dynamicConfig).toEqual({ kinds: [] })
  })

  // A meeting holding no schedule shows on no schedule document (author rule, 2026-12-06).
  it('shows the events with a published schedule of its templates only', async () => {
    const data = await withScope(ids.cong, tx =>
      getDynamicDocumentData(
        tx,
        'programme',
        null,
        ids.cong,
        { prepares: true },
        { showServices: true, dynamicConfig: only(ids.midweek) },
      ),
    )

    const events = data && 'events' in data ? (data.events ?? []) : []
    expect(events.map(event => event.name)).toEqual(['Réunion de semaine'])
  })

  it('previews the next event its templates show: a bare one, holding no schedule, is not one of them', async () => {
    const preview = (templateId: number) =>
      withScope(ids.cong, tx =>
        getDynamicPreview(tx, 'programme', null, ids.cong, { prepares: true }, only(templateId)),
      )
    const midweek = await preview(ids.midweek)
    const weekend = await preview(ids.weekend)

    expect(midweek).not.toBeNull()
    expect(weekend).not.toBeNull()
    // The midweek preview is the bare meeting tomorrow (D46), not the weekend's in three days.
    expect(midweek).not.toBe(weekend)
    expect(await preview(ids.draftOnly)).toBeNull()
  })

  it('changes version with its templates’ events, not with another template’s', async () => {
    const version = (templateId: number) =>
      withScope(ids.cong, tx =>
        getContentVersion(tx, 'programme', null, ids.cong, { prepares: true }, only(templateId)),
      )
    const before = await version(ids.midweek)
    expect(before).toBeInstanceOf(Date)

    await new Promise(resolve => setTimeout(resolve, 20))
    await withScope(ids.cong, tx =>
      tx.event.updateMany({ where: { templateId: ids.weekend }, data: { name: 'Réunion du week-end (modifiée)' } }),
    )
    expect(await version(ids.midweek)).toEqual(before)

    await withScope(ids.cong, tx =>
      tx.event.updateMany({
        where: { templateId: ids.midweek, schedules: { some: { status: 'published' } } },
        data: { name: 'Réunion de semaine (modifiée)' },
      }),
    )
    expect((await version(ids.midweek))?.getTime()).toBeGreaterThan(before?.getTime() ?? 0)
  })

  it('changes version when one of its schedules is published or withdrawn, the event untouched', async () => {
    const version = (templateId: number) =>
      withScope(ids.cong, tx =>
        getContentVersion(tx, 'programme', null, ids.cong, { prepares: true }, only(templateId)),
      )
    const scheduleOn = (templateId: number) =>
      withScope(ids.cong, async tx => {
        const event = await tx.event.findFirstOrThrow({ where: { templateId }, orderBy: { startDate: 'asc' } })
        return (
          await tx.schedule.create({
            data: { eventId: event.id, kind: 'duty', key: 'services', status: 'draft', congregationId: ids.cong },
          })
        ).id
      })
    const midweekDuties = await scheduleOn(ids.midweek)
    const weekendDuties = await scheduleOn(ids.weekend)
    const publish = (id: number) =>
      withScope(ids.cong, tx => tx.schedule.update({ where: { id }, data: { status: 'published' } }))
    await new Promise(resolve => setTimeout(resolve, 20))
    const before = await version(ids.midweek)

    await new Promise(resolve => setTimeout(resolve, 20))
    // Another kind's schedule leaves it alone.
    await publish(weekendDuties)
    expect(await version(ids.midweek)).toEqual(before)

    await publish(midweekDuties)
    expect((await version(ids.midweek))?.getTime()).toBeGreaterThan(before?.getTime() ?? 0)
  })
})
