import { countsInAverages, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import type { AudienceChoices } from '~/features/events/model/audience-form'
import { SYSTEM_TEMPLATE_KEYS } from '~/features/events/model/event-template.type'
import type { KindFieldType } from '~/features/events/model/kind-field.type'
import { kindHabit } from '~/features/events/model/kind-habit'
import type { CreationTemplate } from '~/features/events/model/programme-creation'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { audienceChoices } from '~/features/events/server/audience-choices.queries'
import { audienceFrom } from '~/features/events/server/event-audience.server'
import { TEMPLATE_PROGRAMME_COUNT } from '~/features/events/server/give-programme.server'
import { kindHabits } from '~/features/events/server/kind-habit.queries'
import {
  countItems,
  type TemplateItemKindFields,
  templateCountsOf,
} from '~/features/events/server/template-item-reads.server'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'

export interface ProgrammeCreationData {
  templates: CreationTemplate[]
  /** Whom a « person » question may name (D60): the congregation's people, when a kind asks for one. */
  people: { id: number; firstname: string | null; lastname: string | null }[]
  /** What « Pour qui » offers (D81), whoever a kind's default names who has left included. */
  audienceChoices: AudienceChoices
}

/**
 * What « Créer un nouvel évènement » needs: the templates events can be created from (all of them, or `templateIds` for
 * someone responsible for a few), and the people a « person » question may name. Never the freeform template.
 */
export async function getProgrammeCreationData(
  db: TransactionClient,
  input: { congregationId: number; templateIds: number[] | null; today: string },
): Promise<ProgrammeCreationData> {
  const { congregationId } = input
  const rows = await db.eventTemplate.findMany({
    where: {
      congregationId,
      key: { notIn: [...SYSTEM_TEMPLATE_KEYS] },
      ...(input.templateIds == null ? {} : { id: { in: input.templateIds } }),
    },
    select: {
      id: true,
      name: true,
      color: true,
      wholeDays: true,
      durationDays: true,
      attendanceKind: true,
      restricted: true,
      audience: { select: { groupId: true, roleId: true, memberId: true }, orderBy: { id: 'asc' } },
      // Its rows not placed in a schedule template yet: a new meeting copies them too (kindTemplate).
      items: TEMPLATE_PROGRAMME_COUNT.items,
      scheduleTemplates: {
        select: {
          scheduleTemplate: {
            // biome-ignore lint/style/useNamingConvention: Prisma's relation count key
            select: { name: true, kind: true, _count: { select: { items: true } } },
          },
        },
        // The same « first » as the copy and the counts (TEMPLATE_INCLUDE, TEMPLATE_PROGRAMME_COUNT).
        orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
      },
      fields: {
        select: { id: true, name: true, type: true, options: true, showOnDocuments: true },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
      },
    },
  })
  if (rows.length === 0) {
    return { templates: [], people: [], audienceChoices: await audienceChoices(db, congregationId) }
  }
  const habits = await kindHabits(
    db,
    rows.map(row => row.id),
    input,
  )

  const templates = rows
    .map(row => ({
      id: row.id,
      name: row.name,
      color: row.color,
      // Its repetitions', a kind having no day or hours of its own (D77).
      habit: habits.get(row.id) ?? kindHabit([], input.today),
      wholeDays: row.wholeDays,
      durationDays: row.durationDays,
      // What a new meeting copies (kindTemplate): its first programme template, every duties template (one schedule
      // each), and the kind's rows not placed.
      ...copiedBy(row),
      fields: row.fields.map(field => ({ ...field, type: field.type as KindFieldType })),
      // Who its new events are for (D81); a kind counted for the averages is for everyone, and asks nothing (D80).
      audience: countsInAverages(parseAttendanceKind(row.attendanceKind)) ? null : audienceFrom(row),
    }))
    .sort(byWeekThenName)
  const asksPerson = templates.some(template => template.fields.some(field => field.type === 'person'))
  const people = asksPerson
    ? await db.member.findMany({
        where: { congregationId, leftAt: null },
        select: { id: true, firstname: true, lastname: true },
        orderBy: [{ lastname: 'asc' }, { firstname: 'asc' }, { id: 'asc' }],
      })
    : []
  const named = templates.flatMap(template => template.audience?.members ?? [])
  const choices = await audienceChoices(db, congregationId, { restricted: true, groups: [], roles: [], members: named })
  return { templates, people, audienceChoices: choices }
}

/** Monday first, as the weeks of the programmes list; templates without a day of their own last. */
function weekPosition(weekDay: number | null): number {
  return weekDay == null ? 7 : (weekDay + 6) % 7
}

function byWeekThenName(a: CreationTemplate, b: CreationTemplate): number {
  return weekPosition(a.habit.usualDay) - weekPosition(b.habit.usualDay) || a.name.localeCompare(b.name, getLocale())
}

/**
 * What « Créer » gives a new meeting of the kind, as kindTemplate copies it: its parts and services, its programme
 * schedule and one schedule per duties template (user, 2026-11-27) that has items (none empty), in the order the kind
 * lists its templates. The kind's own items not placed yet go with its first template of their sort.
 */
function copiedBy(row: {
  items: TemplateItemKindFields[]
  scheduleTemplates: {
    scheduleTemplate: { name: string | null; kind: string; _count: { items: number } }
  }[]
}) {
  const own = countItems(row.items)
  const links = row.scheduleTemplates.map((link, at) => ({
    at,
    name: link.scheduleTemplate.name,
    kind: link.scheduleTemplate.kind,
    counts: templateCountsOf(link.scheduleTemplate.kind, link.scheduleTemplate._count.items),
  }))
  const programme = links.find(link => link.kind === ScheduleKind.Programme)
  const duties = links
    .filter(link => link.kind === ScheduleKind.Duty)
    .map(link => ({ at: link.at, name: link.name, services: link.counts.serviceParts }))
  // No duties template: the kind's own services still make one, unnamed.
  const dutySchedules = duties.length > 0 ? duties : [{ at: Number.MAX_SAFE_INTEGER, name: null, services: 0 }]
  const schedules = [
    {
      kind: ScheduleKind.Programme,
      at: programme?.at ?? Number.MAX_SAFE_INTEGER,
      name: programme?.name ?? null,
      items: (programme?.counts.parts ?? 0) + own.parts,
    },
    ...dutySchedules.map((duty, index) => ({
      kind: ScheduleKind.Duty,
      at: duty.at,
      name: duty.name,
      items: duty.services + (index === 0 ? own.serviceParts : 0),
    })),
  ]
  return {
    schedules: schedules
      .filter(schedule => schedule.items > 0)
      .sort((a, b) => a.at - b.at)
      .map(({ name, kind, items }) => ({ name, kind, items })),
  }
}
