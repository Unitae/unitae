import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'
import type { KindResponsibles } from './import-template-responsibles.server'
import { writeNdjsonFile } from './ndjson-archive'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { dutyTemplatesBeforeRestore, importEventSchedules, importScheduleTemplates, settleImportedSchedules } =
  await import('./import-schedules.server')
const { importKindScheduleTemplates } = await import('./import-kind-schedule-templates.server')
const { importEventParts, importEventServiceParts } = await import('./import-event-items.server')
const { importTemplateParts } = await import('./import-template-items.server')
const { ensureKindScheduleTemplate } = await import('~/features/events/index.server')
const { ScheduleKind } = await import('~/features/events/model/schedule.type')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface Restored {
  db: TransactionClient
  congregationId: number
  roleId: number
  templateId: number
  releasedId: number
  emptyId: number
  /** The archive's responsible rows, as importTemplateResponsibles hands them on (plan 9a): the programme one. */
  responsibles: KindResponsibles
}

/**
 * A congregation as the earlier import steps leave it: a role, a template with a part and a service, its archived
 * programme responsible handed on, a released event with a part and a service and an empty draft one, all written
 * without schedules. Rolled back.
 */
async function restored(fn: (state: Restored) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `is-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const role = await tx.role.create({ data: { key: `${stamp}-r`, name: 'Responsable', congregationId } })
      const template = await tx.eventTemplate.create({ data: { name: 'Réunion', key: stamp, congregationId } })
      // The kind's items, filed in its schedule templates as the writers file them.
      const programme = (await ensureKindScheduleTemplate(
        tx,
        template.id,
        congregationId,
        ScheduleKind.Programme,
      )) as number
      const duties = (await ensureKindScheduleTemplate(tx, template.id, congregationId, ScheduleKind.Duty)) as number
      const part = await tx.templateItem.create({
        data: { name: 'Discours', order: 0, scheduleTemplateId: programme, congregationId },
      })
      const service = await tx.templateItem.create({
        data: { name: 'Sono', key: `${stamp}-s`, scheduleTemplateId: duties, congregationId },
      })
      const event = (name: string) =>
        tx.event.create({
          data: {
            name,
            startDate: new Date('2027-05-04T17:00:00Z'),
            endDate: new Date('2027-05-04T19:00:00Z'),
            templateId: template.id,
            congregationId,
          },
        })
      // Written without schedules: the restore gives them theirs.
      const released = await event('Réunion')
      const empty = await event('Réunion vide')
      await tx.item.create({
        data: { eventId: released.id, name: 'Discours', templateItemId: part.id, congregationId },
      })
      await tx.item.create({ data: { eventId: released.id, name: 'Sono', templateItemId: service.id, congregationId } })
      await fn({
        db: tx as unknown as TransactionClient,
        congregationId,
        roleId: role.id,
        templateId: template.id,
        releasedId: released.id,
        emptyId: empty.id,
        responsibles: new Map([[template.id, { programme: role.id, service: null }]]),
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

/**
 * The item importers of an archive whose event came without schedules (2.20 and older), its items unscheduled: each
 * joins its event's schedule of its kind, made with the event's archived status (restoredScheduleOf) as the restore
 * writes them. Replaces the settle step that filed them after the insert, which no longer exists (9e-1).
 */
async function restoreItemsOf(
  db: TransactionClient,
  congregationId: number,
  eventId: number,
  archivedStatus: string,
  items: { parts: string[]; services: string[] },
) {
  await db.item.deleteMany({ where: { eventId } })
  const zip = new JsZip()
  writeNdjsonFile(
    zip,
    'programme-part-assignments',
    items.parts.map((name, index) => ({
      id: 61 + index,
      topic: '',
      note: '',
      hasConflict: false,
      name,
      section: '',
      track: '',
      order: index,
      durationMin: null,
      eventId: 3,
      partId: null,
      assigneeId: null,
      assistantId: null,
    })),
  )
  writeNdjsonFile(
    zip,
    'programme-service-role-assignments',
    items.services.map((name, index) => ({
      id: 71 + index,
      note: '',
      hasConflict: false,
      name,
      eventId: 3,
      servicePartId: null,
      assigneeId: null,
      order: index,
    })),
  )
  const idMap = new EntityIdMap()
  idMap.set('events', 3, eventId)
  const archived = new Map([[eventId, archivedStatus]])
  await importEventParts(zip, db, idMap, congregationId, archived)
  await importEventServiceParts(zip, db, idMap, congregationId, archived)
}

const schedulesOf = (db: TransactionClient) =>
  db.schedule.findMany({
    select: {
      eventId: true,
      kind: true,
      name: true,
      key: true,
      status: true,
      scheduleTemplateId: true,
      _count: { select: { items: true } },
    },
    orderBy: { order: 'asc' },
  })

describe('importing the schedules of a 2.21 archive', () => {
  it('creates its schedule templates, their links and the schedules, through the archive ids', async () => {
    await restored(async ({ db, congregationId, roleId, templateId, releasedId }) => {
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Vie et ministère', key: null, kind: 'programme', responsibleRoleId: 1 },
        { id: 12, name: null, key: 'services', kind: 'duty', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0 },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
        // A link whose template did not come: left out.
        { eventKindId: 99, scheduleTemplateId: 12, order: 0 },
      ])
      writeNdjsonFile(zip, 'schedules', [
        {
          id: 21,
          eventId: 3,
          scheduleTemplateId: 11,
          name: 'Vie et ministère',
          key: null,
          kind: 'programme',
          order: 0,
          status: 'published',
        },
        {
          id: 22,
          eventId: 3,
          scheduleTemplateId: null,
          name: null,
          key: 'services',
          kind: 'duty',
          order: 1,
          status: 'published',
        },
        // A schedule whose event did not come: left out.
        {
          id: 23,
          eventId: 98,
          scheduleTemplateId: 11,
          name: null,
          key: 'programme',
          kind: 'programme',
          order: 0,
          status: 'draft',
        },
      ])
      const idMap = new EntityIdMap()
      idMap.set('roles', 1, roleId)
      idMap.set('programme-templates', 2, templateId)
      idMap.set('events', 3, releasedId)

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)
      await importEventSchedules(zip, db, idMap, congregationId)

      const programme = idMap.getOptional('schedule-templates', 11)
      expect(
        await db.scheduleTemplate.findMany({
          select: { id: true, name: true, key: true, kind: true, responsibleRoleId: true },
          orderBy: { id: 'asc' },
        }),
      ).toEqual([
        { id: programme, name: 'Vie et ministère', key: null, kind: 'programme', responsibleRoleId: roleId },
        {
          id: idMap.getOptional('schedule-templates', 12),
          name: null,
          key: 'services',
          kind: 'duty',
          responsibleRoleId: null,
        },
      ])
      expect(await db.eventKindScheduleTemplate.count()).toBe(2)
      expect(await schedulesOf(db)).toMatchObject([
        { eventId: releasedId, kind: 'programme', status: 'published', scheduleTemplateId: programme },
        { eventId: releasedId, kind: 'duty', status: 'published', scheduleTemplateId: null, key: 'services' },
      ])
      expect(idMap.getOptional('schedules', 21)).toBeDefined()
      expect(idMap.getOptional('schedules', 23)).toBeNull()
    })
  })

  it('leaves alone what the archive covered and gives a schedule to the items that came without one, with its event’s archived status', async () => {
    await restored(async ({ db, congregationId, releasedId }) => {
      // A template and an event the archive covered whole: its schedule template named otherwise than the template,
      // and the event's programme published while the event is a draft — a restore keeps both as they came (nothing of theirs came without a schedule).
      const covered = await db.eventTemplate.create({ data: { name: 'Mémorial', key: 'covered', congregationId } })
      const named = await db.scheduleTemplate.create({
        data: {
          name: 'Commémoration',
          kind: 'programme',
          congregationId,
          eventKinds: { create: { eventKindId: covered.id, order: 0, congregationId } },
        },
      })
      await db.templateItem.create({
        data: { name: 'Discours', order: 0, scheduleTemplateId: named.id, congregationId },
      })
      const day = await db.event.create({
        data: {
          name: 'Mémorial',
          startDate: new Date('2027-04-12T17:00:00Z'),
          endDate: new Date('2027-04-12T19:00:00Z'),
          templateId: covered.id,
          congregationId,
        },
      })
      const kept = await db.schedule.create({
        data: {
          eventId: day.id,
          scheduleTemplateId: named.id,
          kind: 'programme',
          name: 'Commémoration',
          status: 'published',
          congregationId,
        },
      })
      await db.item.create({ data: { eventId: day.id, scheduleId: kept.id, name: 'Discours', congregationId } })
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedules', [])

      await settleImportedSchedules(zip, db, congregationId, new Map())

      expect(await db.scheduleTemplate.findUnique({ where: { id: named.id }, select: { name: true } })).toEqual({
        name: 'Commémoration',
      })
      expect(await db.schedule.findMany({ where: { eventId: day.id }, select: { id: true, status: true } })).toEqual([
        { id: kept.id, status: 'published' },
      ])
      // The restored event whose items came without a schedule gets them at insert, with its status: a released one's
      // schedules are published.
      await restoreItemsOf(db, congregationId, releasedId, 'released', { parts: ['Discours'], services: ['Sono'] })
      expect(
        await db.schedule.findMany({
          where: { eventId: releasedId },
          select: { kind: true, status: true },
          orderBy: { order: 'asc' },
        }),
      ).toEqual([
        { kind: 'programme', status: 'published' },
        { kind: 'duty', status: 'published' },
      ])
    })
  })
})

describe('settling the schedules of an archive that carries none (2.20 and older)', () => {
  it('gives the restored templates and events the schedules the migration gives live ones', async () => {
    await restored(async ({ db, congregationId, roleId, releasedId, responsibles }) => {
      await settleImportedSchedules(new JsZip(), db, congregationId, responsibles)

      expect(
        await db.scheduleTemplate.findMany({
          select: { kind: true, name: true, key: true, responsibleRoleId: true },
          orderBy: { id: 'asc' },
        }),
      ).toEqual([
        { kind: 'programme', name: 'Réunion', key: null, responsibleRoleId: roleId },
        { kind: 'duty', name: null, key: 'services', responsibleRoleId: roleId },
      ])
      await restoreItemsOf(db, congregationId, releasedId, 'released', { parts: ['Discours'], services: ['Sono'] })
      expect(await schedulesOf(db)).toMatchObject([
        { eventId: releasedId, kind: 'programme', status: 'published', _count: { items: 1 } },
        { eventId: releasedId, kind: 'duty', status: 'published', _count: { items: 1 } },
      ])
      expect(
        (await db.templateItem.count({ where: { scheduleTemplateId: null } })) +
          (await db.templateItem.count({ where: { scheduleTemplateId: null } })),
      ).toBe(0)
    })
  })

  // An archive from before the duties had their own responsible: they inherited the programme's, which the restore
  // gives its duties schedule template, as the upgrade did on live data; no type-level row is written (plan 9a).
  it('keeps the programme responsible on the duties of a kind naming only that one, past a later save', async () => {
    await restored(async ({ db, congregationId, roleId, responsibles }) => {
      await settleImportedSchedules(new JsZip(), db, congregationId, responsibles)

      expect((await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })).responsibleRoleId).toBe(roleId)
    })
  })

  // The settle step gives responsibles to the kinds the archive restored, never to a kind of the congregation's own the
  // archive does not carry: its schedule templates keep theirs (plan 9a).
  it('leaves alone the responsibles of a kind the archive does not carry', async () => {
    await restored(async ({ db, congregationId, roleId, responsibles }) => {
      const own = (await db.eventTemplate.create({ data: { name: 'Nettoyage', key: `own-${roleId}`, congregationId } }))
        .id
      const ownDuties = (await ensureKindScheduleTemplate(db, own, congregationId, ScheduleKind.Duty)) as number
      await db.templateItem.create({
        data: { name: 'Salle', key: `own-s-${roleId}`, scheduleTemplateId: ownDuties, congregationId },
      })
      await db.scheduleTemplate.updateMany({
        where: { eventKinds: { some: { eventKindId: own } } },
        data: { responsibleRoleId: roleId },
      })

      await settleImportedSchedules(new JsZip(), db, congregationId, responsibles)

      const kept = await db.scheduleTemplate.findFirstOrThrow({ where: { eventKinds: { some: { eventKindId: own } } } })
      expect(kept.responsibleRoleId).toBe(roleId)
    })
  })

  // A 2.20 kind naming its own services responsible gives its duties that one, never the programme's.
  it('gives the duties the services responsible an archived kind names', async () => {
    await restored(async ({ db, congregationId, roleId, templateId }) => {
      const service = (await db.role.create({ data: { key: `svc-${templateId}`, name: 'S', congregationId } })).id
      const responsibles = new Map([[templateId, { programme: roleId, service }]])

      await settleImportedSchedules(new JsZip(), db, congregationId, responsibles)

      expect(
        await db.scheduleTemplate.findMany({ select: { kind: true, responsibleRoleId: true }, orderBy: { id: 'asc' } }),
      ).toEqual([
        { kind: 'programme', responsibleRoleId: roleId },
        { kind: 'duty', responsibleRoleId: service },
      ])
    })
  })

  // A kind merged into one the congregation had keeps that one's schedule templates, which the sync no longer gives a
  // responsible past their creation (6b-1b): the settle step writes the archive's onto them, as the sync did before.
  it('puts the archive’s responsibles on schedule templates the kind already had', async () => {
    await restored(async ({ db, congregationId, roleId, responsibles }) => {
      // The congregation had these schedule templates before the restore (a kind merged into its own).
      const hadBefore = await dutyTemplatesBeforeRestore(new JsZip(), db, congregationId)

      await settleImportedSchedules(new JsZip(), db, congregationId, responsibles, hadBefore)

      expect(
        await db.scheduleTemplate.findMany({ select: { kind: true, responsibleRoleId: true }, orderBy: { id: 'asc' } }),
      ).toEqual([
        { kind: 'programme', responsibleRoleId: roleId },
        // As before 6b-1b: the inherited duties responsible reads the duties template the kind had, which names none.
        { kind: 'duty', responsibleRoleId: null },
      ])
    })
  })

  // Only the duties schedule templates the congregation had count as its own: an archive carrying schedule templates
  // gives its responsibles there and needs none.
  it('notes the duties schedule templates the congregation had, for an archive that carries none', async () => {
    await restored(async ({ db, congregationId }) => {
      const duties = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' }, select: { id: true } })

      expect([...(await dutyTemplatesBeforeRestore(new JsZip(), db, congregationId))]).toEqual([duties.id])
      const carrying = new JsZip()
      carrying.file('data/schedules.ndjson', '')
      expect([...(await dutyTemplatesBeforeRestore(carrying, db, congregationId))]).toEqual([])
    })
  })
})

describe('restoring a 2.21 archive exported before the duties had their own responsible', () => {
  it('keeps the role its duties schedule template holds, past a later save, and writes no type-level row', async () => {
    await restored(async ({ db, congregationId, templateId, responsibles }) => {
      const dutyRole = (await db.role.create({ data: { key: `duty-${templateId}`, name: 'D', congregationId } })).id
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedules', [])
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Réunion', key: null, kind: 'programme', responsibleRoleId: null },
        { id: 12, name: null, key: 'services', kind: 'duty', responsibleRoleId: 5 },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0 },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)
      idMap.set('roles', 5, dutyRole)

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)
      await settleImportedSchedules(zip, db, congregationId, responsibles)
      // A later write of the kind leaves its schedule templates' responsibles to « Modèles de planning ».

      expect((await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })).responsibleRoleId).toBe(dutyRole)
    })
  })

  // Restored into a congregation that already has the kind (matched by its key): the archive's schedule templates merge
  // into the kind's own, which says nothing about the archive's responsible.
  for (const [label, archived] of [
    ['keeps the role of a duties schedule template that merges into the kind’s own', true],
    ['leaves the duties without one when the merged duties schedule template had none', false],
  ] as const) {
    it(label, async () => {
      await restored(async ({ db, congregationId, templateId, roleId, responsibles }) => {
        const zip = new JsZip()
        writeNdjsonFile(zip, 'schedules', [])
        writeNdjsonFile(zip, 'schedule-templates', [
          { id: 11, name: 'Réunion', key: null, kind: 'programme', responsibleRoleId: 5 },
          { id: 12, name: null, key: 'services', kind: 'duty', responsibleRoleId: archived ? 5 : null },
        ])
        writeNdjsonFile(zip, 'kind-schedule-templates', [
          { eventKindId: 2, scheduleTemplateId: 11, order: 0 },
          { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
        ])
        const idMap = new EntityIdMap()
        idMap.set('programme-templates', 2, templateId)
        idMap.set('roles', 5, roleId)

        await importScheduleTemplates(zip, db, idMap, congregationId)
        const merged = await importKindScheduleTemplates(zip, db, idMap, congregationId)
        await settleImportedSchedules(zip, db, congregationId, responsibles)

        expect(merged).toEqual([templateId])
        const duties = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })
        expect(duties.responsibleRoleId).toBe(archived ? roleId : null)
      })
    })
  }

  it('leaves a duties schedule template without a responsible as it is: after the upgrade that is a choice', async () => {
    await restored(async ({ db, congregationId, responsibles }) => {
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedules', [])

      await settleImportedSchedules(zip, db, congregationId, responsibles)

      expect((await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'duty' } })).responsibleRoleId).toBeNull()
    })
  })
})

describe('restoring a 2.21 archive into templates that already have schedule templates', () => {
  it("merges the archive's schedule template of a kind into the one the matched template has", async () => {
    await restored(async ({ db, congregationId, templateId }) => {
      // As a new congregation's seeded template has them before a restore matches it by its key.
      const seeded = await db.scheduleTemplate.findMany({ select: { id: true, kind: true }, orderBy: { id: 'asc' } })
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Réunion', key: null, kind: 'programme', responsibleRoleId: null },
        { id: 12, name: null, key: 'services', kind: 'duty', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0 },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)

      await importScheduleTemplates(zip, db, idMap, congregationId)
      const merged = await importKindScheduleTemplates(zip, db, idMap, congregationId)

      expect(merged).toEqual([templateId])
      expect(await db.scheduleTemplate.findMany({ select: { id: true, kind: true }, orderBy: { id: 'asc' } })).toEqual(
        seeded,
      )
      expect(await db.eventKindScheduleTemplate.count({ where: { eventKindId: templateId } })).toBe(2)
      expect(idMap.getOptional('schedule-templates', 11)).toBe(seeded.find(row => row.kind === 'programme')?.id)
      expect(idMap.getOptional('schedule-templates', 12)).toBe(seeded.find(row => row.kind === 'duty')?.id)

      // A template part the archive put in its programme schedule template lands in the one it merged into.
      writeNdjsonFile(zip, 'programme-template-parts', [
        {
          id: 51,
          name: 'Prière',
          section: '',
          track: '',
          order: 99,
          durationMin: 5,
          allowExternalSpeaker: false,
          templateId: 2,
          scheduleTemplateId: 11,
        },
      ])
      await importTemplateParts(zip, db, idMap, congregationId)
      expect(await db.templateItem.findFirst({ where: { order: 99 }, select: { scheduleTemplateId: true } })).toEqual({
        scheduleTemplateId: seeded.find(row => row.kind === 'programme')?.id,
      })
    })
  })
})

// From 6b-1b a schedule template holds its responsible and the kind's rows no longer follow « Modèles de planning »: an
// archive carrying its schedule templates restores their roles, whatever stale row the kind came with.
describe('restoring an archive whose schedule templates hold their responsibles', () => {
  for (const [label, archived] of [
    ['keeps a role the page changed', 'changed'],
    ['keeps none where the page removed it', 'removed'],
  ] as const) {
    it(`${label}, past the kind's stale row, into a kind the congregation has`, async () => {
      await restored(async ({ db, congregationId, templateId, responsibles }) => {
        // The congregation's kind has its schedule templates, no responsible; the archive's stale row is handed on, as
        // importTemplateResponsibles reads it before the settle step.
        const page = (await db.role.create({ data: { key: `page-${templateId}`, name: 'P', congregationId } })).id
        const zip = new JsZip()
        writeNdjsonFile(zip, 'schedules', [])
        writeNdjsonFile(zip, 'schedule-templates', [
          {
            id: 11,
            name: 'Réunion',
            key: null,
            kind: 'programme',
            responsibleRoleId: archived === 'changed' ? 7 : null,
          },
        ])
        writeNdjsonFile(zip, 'kind-schedule-templates', [{ eventKindId: 2, scheduleTemplateId: 11, order: 0 }])
        const idMap = new EntityIdMap()
        idMap.set('programme-templates', 2, templateId)
        idMap.set('roles', 7, page)

        await importScheduleTemplates(zip, db, idMap, congregationId)
        await importKindScheduleTemplates(zip, db, idMap, congregationId)
        await settleImportedSchedules(zip, db, congregationId, responsibles)

        const programme = await db.scheduleTemplate.findFirstOrThrow({ where: { kind: 'programme' } })
        expect(programme.responsibleRoleId).toBe(archived === 'changed' ? page : null)
      })
    })
  }
})

describe('restoring a schedule template the congregation renamed in Réglages', () => {
  it('keeps the archived name on the schedule template it merges into, past the settle step', async () => {
    await restored(async ({ db, congregationId, templateId }) => {
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Vie et ministère', key: null, kind: 'programme', responsibleRoleId: null },
        { id: 12, name: null, key: 'services', kind: 'duty', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0 },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)
      const before = await db.scheduleTemplate.findMany({ select: { kind: true, name: true }, orderBy: { id: 'asc' } })

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)
      // The settle step brings the merged kinds up to date; since 6a-1b it names a schedule template on creation only.

      const names = await db.scheduleTemplate.findMany({ select: { kind: true, name: true }, orderBy: { id: 'asc' } })
      expect(names.find(row => row.kind === 'programme')?.name).toBe('Vie et ministère')
      // An unnamed one in the archive leaves the congregation's own name as it was.
      expect(names.find(row => row.kind === 'duty')?.name).toBe(before.find(row => row.kind === 'duty')?.name)
    })
  })
})

describe('restoring a 2.21 archive that a real export could not have written', () => {
  it('skips what would break a rule and gives each item its event’s schedule of its kind instead', async () => {
    await restored(async ({ db, congregationId, releasedId, emptyId }) => {
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: null, key: null, kind: 'duty', responsibleRoleId: null },
        { id: 13, name: 'Hebdomadaire', key: null, kind: 'weekly', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'schedules', [
        {
          id: 21,
          eventId: 3,
          scheduleTemplateId: 77,
          name: 'Réunion',
          key: null,
          kind: 'programme',
          order: 0,
          status: 'published',
        },
        // A second programme for the same event (D9 refuses it), a kind and a status this version does not know.
        {
          id: 22,
          eventId: 3,
          scheduleTemplateId: null,
          name: null,
          key: 'programme',
          kind: 'programme',
          order: 0,
          status: 'published',
        },
        {
          id: 23,
          eventId: 3,
          scheduleTemplateId: null,
          name: null,
          key: null,
          kind: 'weekly',
          order: 2,
          status: 'published',
        },
        {
          id: 24,
          eventId: 4,
          scheduleTemplateId: 11,
          name: null,
          key: null,
          kind: 'duty',
          order: 1,
          status: 'archived',
        },
      ])
      const part = (id: number, eventId: number, scheduleId: number) => ({
        id,
        topic: '',
        note: '',
        hasConflict: false,
        name: 'Discours',
        section: '',
        track: '',
        order: id,
        durationMin: null,
        eventId,
        partId: null,
        assigneeId: null,
        assistantId: null,
        scheduleId,
      })
      writeNdjsonFile(zip, 'programme-part-assignments', [
        part(31, 3, 21),
        // Named schedules of another event and of the other kind: the item keeps its event, not that schedule.
        part(32, 3, 24),
      ])
      writeNdjsonFile(zip, 'programme-service-role-assignments', [
        {
          id: 41,
          note: '',
          hasConflict: false,
          name: 'Sono',
          eventId: 4,
          servicePartId: null,
          assigneeId: null,
          order: 0,
          scheduleId: 24,
        },
        {
          id: 42,
          note: '',
          hasConflict: false,
          name: 'Accueil',
          eventId: 3,
          servicePartId: null,
          assigneeId: null,
          order: 5,
          scheduleId: 21,
        },
      ])
      const idMap = new EntityIdMap()
      idMap.set('events', 3, releasedId)
      idMap.set('events', 4, emptyId)
      await db.item.deleteMany()

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importEventSchedules(zip, db, idMap, congregationId)
      await importEventParts(zip, db, idMap, congregationId, new Map())
      await importEventServiceParts(zip, db, idMap, congregationId, new Map())

      expect(idMap.getOptional('schedule-templates', 13)).toBeNull()
      // The one template of the archive that came: the duties one of « services », the weekly one left out.
      expect(
        await db.scheduleTemplate.findMany({
          where: { id: idMap.getOptional('schedule-templates', 11) ?? -1 },
          select: { key: true, kind: true },
        }),
      ).toEqual([{ key: 'services', kind: 'duty' }])
      const programme = idMap.getOptional('schedules', 21)
      const duties = idMap.getOptional('schedules', 24)
      expect([idMap.getOptional('schedules', 22), idMap.getOptional('schedules', 23)]).toEqual([null, null])
      // « Accueil » names the programme of its event, not a duties schedule of it: its event's duties schedule is made
      // at insert (9e-1: an item never comes without a schedule), as a draft, the archive saying nothing of its status.
      const accueil = (await db.item.findFirstOrThrow({ where: { name: 'Accueil' }, select: { scheduleId: true } }))
        .scheduleId
      expect(
        await db.schedule.findMany({ select: { id: true, key: true, status: true }, orderBy: { id: 'asc' } }),
      ).toEqual([
        { id: programme, key: null, status: 'published' },
        { id: duties, key: 'services', status: 'draft' },
        { id: accueil, key: 'services', status: 'draft' },
      ])
      expect(
        await db.item.findMany({
          where: { name: 'Discours' },
          select: { name: true, order: true, scheduleId: true },
          orderBy: { order: 'asc' },
        }),
      ).toEqual([
        { name: 'Discours', order: 31, scheduleId: programme },
        { name: 'Discours', order: 32, scheduleId: programme },
      ])
      expect(
        await db.item.findMany({
          where: { name: { in: ['Sono', 'Accueil'] } },
          select: { name: true, scheduleId: true },
          orderBy: { order: 'asc' },
        }),
      ).toEqual([
        { name: 'Sono', scheduleId: duties },
        { name: 'Accueil', scheduleId: accueil },
      ])
    })
  })

  it('leaves the archived statuses of an event alone when one of its items came without a schedule', async () => {
    await restored(async ({ db, congregationId, emptyId }) => {
      const archived = await db.schedule.create({
        data: { eventId: emptyId, kind: 'programme', key: 'programme', status: 'published', congregationId },
      })
      // The event came as a draft, its schedule already published: the item importers join the items to that schedule
      // and leave its status as it is, the event's archived status applying only to a schedule made for it.
      await restoreItemsOf(db, congregationId, emptyId, 'draft', { parts: ['Discours', 'Lecture'], services: [] })

      expect(await db.schedule.findMany({ where: { eventId: emptyId }, select: { id: true, status: true } })).toEqual([
        { id: archived.id, status: 'published' },
      ])
      expect(await db.item.count({ where: { eventId: emptyId, scheduleId: archived.id } })).toBe(2)
    })
  })
})

// 2.30 (D59): a link says whether its duties are filled in the event form; never a programme's (D38), and an older
// archive's links are not.
describe('restoring the « Dans le formulaire » of a kind’s schedule templates', () => {
  it('keeps it on a duties template, never on a programme template, and an older archive says nothing', async () => {
    await restored(async ({ db, congregationId }) => {
      // A kind the archive restores whole: no schedule template of its own before the restore merges into.
      const templateId = (
        await db.eventTemplate.create({ data: { name: 'Réunion', key: `form-${congregationId}`, congregationId } })
      ).id
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Réunion', key: null, kind: 'programme', responsibleRoleId: null },
        { id: 12, name: 'Conducteurs', key: null, kind: 'duty', responsibleRoleId: null },
        { id: 13, name: 'Nettoyage', key: null, kind: 'duty', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0, inForm: true },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1, inForm: true },
        // An older archive's link: no field.
        { eventKindId: 2, scheduleTemplateId: 13, order: 2 },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)
      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)
      const links = await db.eventKindScheduleTemplate.findMany({
        where: { eventKindId: templateId },
        select: { inForm: true, scheduleTemplate: { select: { name: true } } },
        orderBy: { order: 'asc' },
      })
      expect(links.map(link => [link.scheduleTemplate.name, link.inForm])).toEqual([
        ['Réunion', false],
        ['Conducteurs', true],
        ['Nettoyage', false],
      ])
    })
  })
})
