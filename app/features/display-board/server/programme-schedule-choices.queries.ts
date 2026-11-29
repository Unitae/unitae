import type { ScheduleChoice } from '~/features/display-board/model/programme-selection'
import type { ChosenSchedules } from '~/features/display-board/schemas/dynamic-config.schema'
import { startOfCurrentMonth } from '~/features/display-board/server/dynamic-documents.server'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a programme document's form offers to choose, per event type (6c, user 2026-11-29): the schedules of its
// templates by template (those it suggests first, in its order, then others its coming meetings hold), then the
// schedules added by hand to its coming meetings by their name. « Coming »: from this month on, what the document
// shows. A choice the document holds that nothing shows any more stays offered, so it can be unticked.

const sortOf = (kind: string): ScheduleChoice['sort'] => (kind === 'programme' ? 'programme' : 'duty')

type Template = { id: number; name: string | null; kind: string }
type ComingSchedule = {
  eventId: number
  kind: string
  name: string | null
  scheduleTemplateId: number | null
  scheduleTemplate: { name: string | null; kind: string } | null
  event: { templateId: number | null }
}

const ofTemplate = (template: Template, suggested: boolean): ScheduleChoice => ({
  key: `t${template.id}`,
  templateId: template.id,
  title: template.name,
  sort: sortOf(template.kind),
  suggested,
  meetings: 0,
})
const byName = (name: string, kind: string): ScheduleChoice => ({
  key: `n${name}`,
  name,
  title: name,
  sort: sortOf(kind),
  suggested: false,
  meetings: 0,
})
const keyOf = (schedule: ComingSchedule) =>
  schedule.scheduleTemplateId != null ? `t${schedule.scheduleTemplateId}` : `n${schedule.name}`

export async function programmeScheduleChoices(
  db: TransactionClient,
  congregationId: number,
  /** What each type's document already chose, by type id. */
  stored: Record<number, ChosenSchedules | undefined> = {},
): Promise<{ id: number; schedules: ScheduleChoice[] }[]> {
  const [kinds, links, schedules] = await Promise.all([
    db.eventTemplate.findMany({ where: { congregationId }, select: { id: true }, orderBy: { id: 'asc' } }),
    db.eventKindScheduleTemplate.findMany({
      where: { congregationId },
      select: { eventKindId: true, scheduleTemplate: { select: { id: true, name: true, kind: true } } },
      orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    }),
    db.schedule.findMany({
      where: { congregationId, event: { templateId: { not: null }, startDate: { gte: startOfCurrentMonth() } } },
      select: {
        eventId: true,
        kind: true,
        name: true,
        scheduleTemplateId: true,
        scheduleTemplate: { select: { name: true, kind: true } },
        event: { select: { templateId: true } },
      },
    }),
  ])
  const known = new Set([...links.map(link => link.scheduleTemplate.id), ...schedules.map(s => s.scheduleTemplateId)])
  const missing = [...new Set(Object.values(stored).flatMap(chosen => chosen?.templateIds ?? []))].filter(
    id => !known.has(id),
  )
  const storedTemplates =
    missing.length === 0
      ? []
      : await db.scheduleTemplate.findMany({
          where: { id: { in: missing }, congregationId },
          select: { id: true, name: true, kind: true },
        })
  const templates = new Map<number, Template>(
    [...links.map(link => link.scheduleTemplate), ...storedTemplates].map(template => [template.id, template]),
  )
  return kinds.map(kind => ({
    id: kind.id,
    schedules: kindChoices(
      links.filter(link => link.eventKindId === kind.id).map(link => link.scheduleTemplate),
      schedules.filter(each => each.event.templateId === kind.id),
      stored[kind.id],
      templates,
    ),
  }))
}

/** One type's choices, in the order the form lists them, each with how many coming meetings hold it. */
function kindChoices(
  suggested: Template[],
  coming: ComingSchedule[],
  chosen: ChosenSchedules | undefined,
  templates: Map<number, Template>,
): ScheduleChoice[] {
  const choices = new Map<string, ScheduleChoice>()
  const add = (choice: ScheduleChoice) => {
    if (!choices.has(choice.key)) choices.set(choice.key, choice)
  }
  for (const template of suggested) add(ofTemplate(template, true))
  const fromOthers = coming
    .filter(each => each.scheduleTemplateId != null)
    .sort((a, b) => (a.scheduleTemplateId ?? 0) - (b.scheduleTemplateId ?? 0))
  for (const each of fromOthers) {
    add(
      ofTemplate(
        { id: each.scheduleTemplateId as number, name: each.scheduleTemplate?.name ?? null, kind: each.kind },
        false,
      ),
    )
  }
  const byHand = coming.filter(each => each.scheduleTemplateId == null && each.name != null)
  const names = [...new Set(byHand.map(each => each.name as string))].sort((a, b) => a.localeCompare(b, getLocale()))
  for (const name of names) add(byName(name, byHand.find(each => each.name === name)?.kind ?? 'duty'))
  // Chosen once, shown nowhere now: offered all the same, to be unticked.
  for (const id of chosen?.templateIds ?? []) {
    const template = templates.get(id)
    if (template != null) add(ofTemplate(template, false))
  }
  for (const name of chosen?.names ?? []) add(byName(name, 'duty'))
  const meetings = new Map<string, Set<number>>()
  for (const each of coming) meetings.set(keyOf(each), (meetings.get(keyOf(each)) ?? new Set()).add(each.eventId))
  return [...choices.values()].map(choice => ({ ...choice, meetings: meetings.get(choice.key)?.size ?? 0 }))
}
