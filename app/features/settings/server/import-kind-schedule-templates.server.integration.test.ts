import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'
import { writeNdjsonFile } from './ndjson-archive'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { importKindScheduleTemplates } = await import('./import-kind-schedule-templates.server')
const { importScheduleTemplates } = await import('./import-schedules.server')
const { ensureKindScheduleTemplate } = await import('~/features/events/index.server')
const { ScheduleKind } = await import('~/features/events/model/schedule.type')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

/** A kind the congregation has (matched by its key), with its programme and duties templates, as a restore finds it. Rolled back. */
async function matched(fn: (db: TransactionClient, congregationId: number, templateId: number) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `iks-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const template = await tx.eventTemplate.create({ data: { name: 'Réunion', key: stamp, congregationId } })
      // The kind's programme and duties templates, each with the item the writers file under it.
      const programme = (await ensureKindScheduleTemplate(
        db,
        template.id,
        congregationId,
        ScheduleKind.Programme,
      )) as number
      await tx.templateItem.create({
        data: { name: 'Discours', order: 0, scheduleTemplateId: programme, congregationId },
      })
      const duties = (await ensureKindScheduleTemplate(db, template.id, congregationId, ScheduleKind.Duty)) as number
      await tx.templateItem.create({
        data: { name: 'Sono', key: `${stamp}-s`, order: 0, scheduleTemplateId: duties, congregationId },
      })
      await fn(db, congregationId, template.id)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

// D59: several archived duties templates of one kind merge into its own duties template; it is filled in the event form
// when any archived link merged into it was, in whatever order they come.
describe('restoring « Dans le formulaire » onto a duties template the archive merges into', () => {
  for (const [label, flags, expected] of [
    ['keeps it in the form when the first archived link was', [true, false], true],
    ['keeps it in the form when the last archived link was', [false, true], true],
    ['leaves it out of the form when no archived link was', [false, false], false],
  ] as const) {
    it(label, async () => {
      await matched(async (db, congregationId, templateId) => {
        // Another kind of the congregation using the same duties template, out of the form: the restore leaves it.
        const duties = await db.scheduleTemplate.findFirstOrThrow({
          where: { kind: 'duty', eventKinds: { some: { eventKindId: templateId } } },
          select: { id: true },
        })
        const other = await db.eventTemplate.create({
          data: { name: 'Autre', key: `other-${String(templateId)}`, congregationId },
        })
        await db.eventKindScheduleTemplate.create({
          data: { eventKindId: other.id, scheduleTemplateId: duties.id, order: 0, inForm: false, congregationId },
        })
        const zip = new JsZip()
        writeNdjsonFile(zip, 'schedule-templates', [
          { id: 12, name: 'Accueil', key: null, kind: 'duty', responsibleRoleId: null },
          { id: 13, name: 'Nettoyage', key: null, kind: 'duty', responsibleRoleId: null },
        ])
        writeNdjsonFile(zip, 'kind-schedule-templates', [
          { eventKindId: 2, scheduleTemplateId: 12, order: 0, inForm: flags[0] },
          { eventKindId: 2, scheduleTemplateId: 13, order: 1, inForm: flags[1] },
        ])
        const idMap = new EntityIdMap()
        idMap.set('programme-templates', 2, templateId)

        await importScheduleTemplates(zip, db, idMap, congregationId)
        await importKindScheduleTemplates(zip, db, idMap, congregationId)

        const links = await db.eventKindScheduleTemplate.findMany({
          where: { eventKindId: templateId, scheduleTemplate: { kind: 'duty' } },
          select: { inForm: true },
        })
        expect(links).toEqual([{ inForm: expected }])
        const others = await db.eventKindScheduleTemplate.findMany({
          where: { eventKindId: other.id },
          select: { inForm: true },
        })
        expect(others).toEqual([{ inForm: false }])
      })
    })
  }
})

describe('restoring a 2.30 archive whose links are all out of the form', () => {
  it('takes the kind’s own duties template out of the form', async () => {
    await matched(async (db, congregationId, templateId) => {
      await db.eventKindScheduleTemplate.updateMany({
        where: { eventKindId: templateId, scheduleTemplate: { kind: 'duty' } },
        data: { inForm: true },
      })
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 12, name: 'Accueil', key: null, kind: 'duty', responsibleRoleId: null },
        { id: 13, name: 'Nettoyage', key: null, kind: 'duty', responsibleRoleId: null },
      ])
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 12, order: 0, inForm: false },
        { eventKindId: 2, scheduleTemplateId: 13, order: 1, inForm: false },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)

      const links = await db.eventKindScheduleTemplate.findMany({
        where: { eventKindId: templateId, scheduleTemplate: { kind: 'duty' } },
        select: { inForm: true },
      })
      expect(links).toEqual([{ inForm: false }])
    })
  })
})

describe('restoring an archive that says nothing of « Dans le formulaire », or says it of a programme', () => {
  it('leaves the congregation’s own links as they are', async () => {
    await matched(async (db, congregationId, templateId) => {
      await db.eventKindScheduleTemplate.updateMany({
        where: { eventKindId: templateId, scheduleTemplate: { kind: 'duty' } },
        data: { inForm: true },
      })
      const zip = new JsZip()
      writeNdjsonFile(zip, 'schedule-templates', [
        { id: 11, name: 'Réunion', key: null, kind: 'programme', responsibleRoleId: null },
        { id: 12, name: 'Accueil', key: null, kind: 'duty', responsibleRoleId: null },
      ])
      // Before 2.30 a link has no inForm; a programme's is never honoured (D38).
      writeNdjsonFile(zip, 'kind-schedule-templates', [
        { eventKindId: 2, scheduleTemplateId: 11, order: 0, inForm: true },
        { eventKindId: 2, scheduleTemplateId: 12, order: 1 },
      ])
      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 2, templateId)

      await importScheduleTemplates(zip, db, idMap, congregationId)
      await importKindScheduleTemplates(zip, db, idMap, congregationId)

      const links = await db.eventKindScheduleTemplate.findMany({
        where: { eventKindId: templateId },
        select: { inForm: true, scheduleTemplate: { select: { kind: true } } },
        orderBy: { order: 'asc' },
      })
      expect(links.map(link => [link.scheduleTemplate.kind, link.inForm])).toEqual([
        ['programme', false],
        ['duty', true],
      ])
    })
  })
})
