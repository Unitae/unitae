import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'

// A duty's group or text holder survives an archive round trip (2.33, spec D13, D61): part types allowing a text or a group,
// a template duty allowing a group only, and two meeting duties, one held by a group and one by a text, exported from
// one congregation and restored into another, then read back. In one transaction, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { buildExportSteps } = await import('./export-congregation.server')
const { importMembers, importPublisherGroups, importRoles } = await import('./import-congregation.server')
const { importMeetings } = await import('./import-meetings.server')
const { seedDefaultTemplates } = await import('~/features/events/server/seed-templates.server')
const { createProgrammeOnDay } = await import('~/features/events/server/programme-creation.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

interface ReadBack {
  preset: { allowsGroup: boolean; allowsText: boolean } | null
  templateDuty: { allowsGroup: boolean; allowsText: boolean } | null
  duties: {
    name: string
    groupName: string | null
    assigneeText: string | null
    allowsGroup: boolean
    allowsText: boolean
  }[]
}

async function roundTrip(): Promise<ReadBack> {
  let out: ReadBack | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const db = tx as unknown as TransactionClient
        const stamp = `holders-rt-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
        const sourceId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await scope(sourceId)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId: sourceId } })
        ).id
        await tx.partPreset.create({
          data: { key: 'point', name: 'Point', scope: 'service', allowsText: true, congregationId: sourceId },
        })
        await tx.partPreset.create({
          data: { key: 'zone', name: 'Zone', scope: 'service', allowsGroup: true, congregationId: sourceId },
        })
        await seedDefaultTemplates(db, sourceId, 'fr')
        const midweek = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting' } })
        const [first, second] = await tx.templateItem.findMany({
          where: {
            legacyServiceId: { not: null },
            scheduleTemplate: { eventKinds: { some: { eventKindId: midweek.id } } },
          },
          orderBy: { id: 'asc' },
          take: 2,
        })
        await tx.templateItem.update({ where: { id: first.id }, data: { allowsGroup: true } })
        await tx.templateItem.update({ where: { id: second.id }, data: { allowsText: true } })
        const lead = await tx.member.create({ data: { firstname: 'Lead', lastname: 'NORD', congregationId: sourceId } })
        const group = await tx.publisherGroup.create({
          data: { name: 'NORD', adress: '', responsibleId: lead.id, congregationId: sourceId },
        })
        const meeting = await createProgrammeOnDay(
          db,
          { templateId: midweek.id, day: '2027-07-01' },
          { congregationId: sourceId, timezone: 'Europe/Paris', actorId },
        )
        const itemOf = (templateItemId: number) =>
          tx.item.findFirstOrThrow({ where: { eventId: meeting.id, templateItemId } })
        await tx.item.update({ where: { id: (await itemOf(first.id)).id }, data: { assigneeGroupId: group.id } })
        await tx.item.update({ where: { id: (await itemOf(second.id)).id }, data: { assigneeText: 'Vénissieux' } })

        // Export the source, as the export job writes it.
        const zip = new JsZip()
        const data = zip.folder('data')
        if (data == null) throw new Error('no data folder')
        for (const step of buildExportSteps(db, sourceId, { includeFiles: false, includeAuditLogs: false })) {
          const lines = await step.export()
          data.file(`${step.name}.ndjson`, lines.map(line => JSON.stringify(line)).join('\n'))
        }
        const archive = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer' }))

        // Restore it into another congregation.
        const targetId = (
          await tx.congregation.create({ data: { name: `${stamp}-t`, slug: `${stamp}-t`, active: true } })
        ).id
        await scope(targetId)
        const idMap = new EntityIdMap()
        await importRoles(archive, db, idMap, targetId)
        await importMembers(archive, db, idMap, targetId)
        await importPublisherGroups(archive, db, idMap, targetId)
        await importMeetings(archive, db, idMap, targetId, async () => undefined)

        const presetOf = (key: string) =>
          tx.partPreset.findFirst({
            where: { key, congregationId: targetId },
            select: { allowsGroup: true, allowsText: true },
          })
        const preset = await presetOf('point')
        expect(await presetOf('zone')).toEqual({ allowsGroup: true, allowsText: false })
        const kindsOf = (name: string) =>
          tx.templateItem.findFirst({
            where: {
              name,
              legacyServiceId: { not: null },
              congregationId: targetId,
              scheduleTemplate: { eventKinds: { some: { eventKind: { key: 'midweek-meeting' } } } },
            },
            select: { allowsGroup: true, allowsText: true },
          })
        const duties = await tx.item.findMany({
          where: {
            congregationId: targetId,
            OR: [{ assigneeGroupId: { not: null } }, { assigneeText: { not: null } }],
          },
          select: {
            name: true,
            assigneeText: true,
            allowsGroup: true,
            allowsText: true,
            assigneeGroup: { select: { name: true } },
          },
          orderBy: { name: 'asc' },
        })
        out = {
          preset,
          templateDuty: await kindsOf(first.name),
          duties: duties.map(duty => ({
            name: duty.name,
            groupName: duty.assigneeGroup?.name ?? null,
            assigneeText: duty.assigneeText,
            allowsGroup: duty.allowsGroup,
            allowsText: duty.allowsText,
          })),
        }
        expect(await kindsOf(second.name)).toEqual({ allowsGroup: false, allowsText: true })
        out.duties.sort((a, b) => a.name.localeCompare(b.name))
        const expected = [
          { name: first.name, groupName: 'NORD', assigneeText: null, allowsGroup: true, allowsText: false },
          { name: second.name, groupName: null, assigneeText: 'Vénissieux', allowsGroup: false, allowsText: true },
        ].sort((a, b) => a.name.localeCompare(b.name))
        expect(out.duties).toEqual(expected)
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read back')
  return out
}

describe('a duty’s group or text holder through an archive', () => {
  it('comes back with whether each duty may take one, and who holds it', async () => {
    const back = await roundTrip()
    expect(back.preset).toEqual({ allowsGroup: false, allowsText: true })
    expect(back.templateDuty).toEqual({ allowsGroup: true, allowsText: false })
    expect(back.duties).toHaveLength(2)
  })
})
