import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// The part types' usage on the settings page, against real rows (plan T12): template parts, and programme parts read
// from items. A duty carrying the same type is not a part and never counts.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

const { listPartPresetsForSettings } = await import('./part-presets.queries')
const { ensureKindScheduleTemplate } = await import('./schedule-templates.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

describe('part types in use', () => {
  it('counts the template parts and the programme parts of a type, never a duty', async () => {
    let usage: { templateItems: number; items: number } | undefined
    try {
      await testDb.$transaction(async tx => {
        const stamp = `presets-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const preset = await tx.partPreset.create({
          data: { key: `reading-${stamp}`, name: 'Lecture', congregationId },
        })
        const template = await tx.eventTemplate.create({ data: { name: 'Semaine', key: `w-${stamp}`, congregationId } })
        // A template part is a template item of the kind's programme schedule template (9e-1).
        const scheduleTemplateId = (await ensureKindScheduleTemplate(
          tx as never,
          template.id,
          congregationId,
          'programme',
        )) as number
        await tx.templateItem.create({
          data: { name: 'Lecture', order: 0, scheduleTemplateId, presetId: preset.id, congregationId },
        })
        // Two programme parts of the type and a duty of the same type: only the parts count.
        await writeFixtureEvent(
          tx as never,
          congregationId,
          {
            name: 'Réunion',
            startDate: new Date('2027-05-06T18:00:00Z'),
            endDate: new Date('2027-05-06T19:45:00Z'),
            templateId: template.id,
          },
          {
            schedules: [{ kind: 'programme' }, { kind: 'duty' }],
            items: [
              { name: 'Lecture', presetId: preset.id },
              { name: 'Lecture bis', presetId: preset.id },
              { name: 'Sono', kind: 'duty', presetId: preset.id },
            ],
          },
        )

        const rows = await listPartPresetsForSettings(tx as never, congregationId)
        usage = rows.find(row => row.id === preset.id)?._count
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }

    expect(usage).toEqual({ templateItems: 1, items: 2 })
  })
})
