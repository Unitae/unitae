import { ScheduleKind } from '~/features/events/model/schedule.type'
import { getDefaultTemplates, type Locale } from '~/features/events/model/seed-templates.data'
import { ensureKindScheduleTemplate } from '~/features/events/server/schedule-templates.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dayOf } from '~/shared/utils/calendar-day'
import { seedDefaultPartPresets } from './seed-part-presets.server'

export async function seedDefaultTemplates(db: TransactionClient, congregationId: number, locale: Locale) {
  // Presets first: the parts created below reference them. Both are programme
  // defaults for a brand-new congregation and share this one injection point
  // (see seedCongregationDefaults), so there is nothing extra for callers to wire.
  await seedDefaultPartPresets(db, congregationId, locale)

  const presets: { id: number; key: string }[] = await db.partPreset.findMany({
    where: { congregationId },
    select: { id: true, key: true },
  })
  const presetIdByKey = new Map(presets.map(preset => [preset.key, preset.id]))
  // A recurring meeting repeats from today, in the congregation's own zone.
  const congregation: { timezone: string } | null = await db.congregation.findFirst({
    where: { id: congregationId },
    select: { timezone: true },
  })
  // The column's own default, should the congregation not read (never in a scope of its own).
  const today = dayOf(new Date(), congregation?.timezone ?? 'Europe/Paris')

  for (const tpl of getDefaultTemplates(locale)) {
    const existing = await db.eventTemplate.findFirst({
      where: { key: tpl.key, congregationId },
    })

    if (existing) continue

    const created = await db.eventTemplate.create({
      data: {
        name: tpl.name,
        key: tpl.key,
        // Its day and hours are its repetition's, below, not the kind's.
        attendanceKind: tpl.attendanceKind,
        proposesWorkbook: tpl.proposesWorkbook,
        color: tpl.color,
        congregationId,
      },
    })
    // The parts, then the duties, as template items filed in the kind's schedule template of their sort (made when
    // missing, by the one creator): the items are the template's.
    if (tpl.parts.length > 0) {
      const scheduleTemplateId = await ensureKindScheduleTemplate(
        db,
        created.id,
        congregationId,
        ScheduleKind.Programme,
        tpl.scheduleName ?? undefined,
      )
      if (scheduleTemplateId === null)
        throw new Error(`Seed template ${tpl.key} has no schedule template for its parts`)
      await db.templateItem.createMany({
        data: tpl.parts.map(part => ({
          name: part.name,
          section: part.section,
          order: part.order,
          durationMin: part.durationMin,
          allowExternalSpeaker: part.allowExternalSpeaker,
          // `?? null` rather than a non-null assertion: a part whose kind the
          // seed cannot know stays unlinked instead of pointing somewhere wrong.
          presetId: part.preset ? (presetIdByKey.get(part.preset) ?? null) : null,
          scheduleTemplateId,
          congregationId,
        })),
      })
    }
    if (tpl.serviceParts.length > 0) {
      const scheduleTemplateId = await ensureKindScheduleTemplate(db, created.id, congregationId, ScheduleKind.Duty)
      if (scheduleTemplateId === null)
        throw new Error(`Seed template ${tpl.key} has no schedule template for its duties`)
      await db.templateItem.createMany({
        data: tpl.serviceParts.map((role, index) => ({
          name: role.name,
          key: role.key,
          order: index * 5,
          scheduleTemplateId,
          congregationId,
        })),
      })
    }
    // Its repetition from the first day, on the seed's weekday.
    if (tpl.isRecurring && tpl.weekDay != null) {
      await db.recurrenceRule.create({
        data: {
          eventKindId: created.id,
          weekDay: tpl.weekDay,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
          validFrom: today,
          congregationId,
        },
      })
    }
  }
}
