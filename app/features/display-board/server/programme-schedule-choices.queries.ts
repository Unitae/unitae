import type { ScheduleChoice } from '~/features/display-board/model/programme-selection'
import type { ChosenSchedules } from '~/features/display-board/schemas/dynamic-config.schema'
import { startOfCurrentMonth } from '~/features/display-board/server/dynamic-documents.server'
import { ScheduleStatus, UNNAMED_SCHEDULE_KEY } from '~/features/events'
import { type EventViewer, seenBy } from '~/features/events/index.server'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { TransactionClient } from '~/shared/infra/db.server'

// What a programme document's form offers to choose, per event type (6c, user 2026-11-29):
//  - the schedules of its templates by template: those it suggests first, in its order, then others its meetings hold;
//  - those made without a template on its meetings, by name, or by key when unnamed;
//  - for a sort of which it suggests no template (an « Autre évènement » always), the unnamed schedule its meetings get
//    by key (eventScheduleId gives `UNNAMED_SCHEDULE_KEY`), whether a meeting holds one today or not: its events to come
//    can be chosen, and an older document listing the type keeps them;
//  - what the document chose that nothing shows now, so it can be unticked.
// Its meetings: from this month on, what the document reads. Each choice counts the type's meetings from now on that
// hold it published, and those holding it in draft only.

type Template = { id: number; name: string | null; kind: string }
type ComingSchedule = {
  eventId: number
  kind: string
  name: string | null
  key: string | null
  status: string
  scheduleTemplateId: number | null
  scheduleTemplate: Template | null
  event: { templateId: number | null; startDate: Date }
}

const sortOf = (kind: string): ScheduleChoice['sort'] => (kind === 'programme' ? 'programme' : 'duty')

const ofTemplate = (template: Template, suggested: boolean): ScheduleChoice => ({
  key: `t${template.id}`,
  templateId: template.id,
  title: template.name,
  sort: sortOf(template.kind),
  suggested,
  meetings: 0,
  drafts: 0,
})
const byName = (name: string, kind: string): ScheduleChoice => ({
  key: `n${name}`,
  name,
  title: name,
  sort: sortOf(kind),
  suggested: false,
  meetings: 0,
  drafts: 0,
})
const byKey = (scheduleKey: string, kind: string): ScheduleChoice => ({
  key: `k${scheduleKey}`,
  scheduleKey,
  title: null,
  sort: sortOf(kind),
  suggested: false,
  meetings: 0,
  drafts: 0,
})
const keyOf = (schedule: ComingSchedule) => {
  if (schedule.scheduleTemplateId != null) return `t${schedule.scheduleTemplateId}`
  return schedule.name != null ? `n${schedule.name}` : `k${schedule.key}`
}
/** The sort a stored key stands for: an unnamed schedule's key is its sort's (UNNAMED_SCHEDULE_KEY). */
const sortOfKey = (key: string) => (key === UNNAMED_SCHEDULE_KEY.programme ? 'programme' : 'duty')

export async function programmeScheduleChoices(
  db: TransactionClient,
  congregationId: number,
  /** Who chooses: the schedules of the events they may see. */
  viewer: EventViewer,
  /** What each type's document already chose, by type id. */
  stored: Record<number, ChosenSchedules | undefined> = {},
  now: Date = new Date(),
): Promise<{ id: number; schedules: ScheduleChoice[] }[]> {
  const [kinds, links, schedules] = await Promise.all([
    db.eventTemplate.findMany({ where: { congregationId }, select: { id: true }, orderBy: { id: 'asc' } }),
    db.eventKindScheduleTemplate.findMany({
      where: { congregationId },
      select: { eventKindId: true, scheduleTemplate: { select: { id: true, name: true, kind: true } } },
      orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
    }),
    db.schedule.findMany({
      where: {
        congregationId,
        event: { templateId: { not: null }, startDate: { gte: startOfCurrentMonth() }, ...seenBy(viewer) },
      },
      select: {
        eventId: true,
        kind: true,
        name: true,
        key: true,
        status: true,
        scheduleTemplateId: true,
        scheduleTemplate: { select: { id: true, name: true, kind: true } },
        event: { select: { templateId: true, startDate: true } },
      },
      // A stable order: the choices, and what a save writes, never swap between two loads.
      orderBy: [{ event: { startDate: 'asc' } }, { id: 'asc' }],
    }),
  ])
  // Every template the form may name: linked to a type, held by a coming meeting, or chosen and found nowhere now.
  const templates = new Map<number, Template>()
  for (const template of [...links.map(link => link.scheduleTemplate), ...schedules.map(s => s.scheduleTemplate)]) {
    if (template != null) templates.set(template.id, template)
  }
  const missing = [...new Set(Object.values(stored).flatMap(chosen => chosen?.templateIds ?? []))].filter(
    id => !templates.has(id),
  )
  if (missing.length > 0) {
    const found = await db.scheduleTemplate.findMany({
      where: { id: { in: missing }, congregationId },
      select: { id: true, name: true, kind: true },
    })
    for (const template of found) templates.set(template.id, template)
  }
  const storedNames = [...new Set(Object.values(stored).flatMap(chosen => chosen?.names ?? []))]
  const nameSorts = await sortsOfNames(db, congregationId, storedNames)
  return kinds.map(kind => {
    const suggested = links.filter(link => link.eventKindId === kind.id).map(link => link.scheduleTemplate)
    return {
      id: kind.id,
      schedules: kindChoices(
        suggested,
        schedules.filter(each => each.event.templateId === kind.id),
        stored[kind.id],
        templates,
        nameSorts,
        now,
      ),
    }
  })
}

/** The sort of each name a document chose, as a schedule of that name has it (anywhere, any date); unknown: duties. */
async function sortsOfNames(db: TransactionClient, congregationId: number, names: string[]) {
  if (names.length === 0) return new Map<string, string>()
  const rows = await db.schedule.findMany({
    where: { congregationId, scheduleTemplateId: null, name: { in: names } },
    select: { name: true, kind: true },
    distinct: ['name'],
  })
  return new Map(rows.flatMap(row => (row.name == null ? [] : [[row.name, row.kind] as const])))
}

/**
 * One type's choices, in the order the form lists them, each with how many of its meetings from now on hold it
 * published, and how many hold it in draft only.
 */
function kindChoices(
  suggested: Template[],
  coming: ComingSchedule[],
  chosen: ChosenSchedules | undefined,
  templates: Map<number, Template>,
  nameSorts: Map<string, string>,
  now: Date,
): ScheduleChoice[] {
  const fromOthers = coming
    .filter(each => each.scheduleTemplate != null)
    .sort((a, b) => (a.scheduleTemplateId ?? 0) - (b.scheduleTemplateId ?? 0))
    .map(each => ofTemplate(each.scheduleTemplate as Template, false))
  // A sort the type suggests no template of: its meetings get the unnamed schedule, by key.
  const noTemplateOf = (['programme', 'duty'] as const).filter(sort => !suggested.some(t => sortOf(t.kind) === sort))
  const choices = new Map<string, ScheduleChoice>()
  const ordered = [
    ...suggested.map(template => ofTemplate(template, true)),
    ...fromOthers,
    ...madeWithoutTemplate(coming),
    ...noTemplateOf.map(sort => byKey(UNNAMED_SCHEDULE_KEY[sort], sort)),
    ...chosenBefore(chosen, templates, nameSorts),
  ]
  for (const choice of ordered) if (!choices.has(choice.key)) choices.set(choice.key, choice)
  // The type's meetings from now on holding it: published, or in draft only.
  const meetings = new Map<string, Set<number>>()
  const drafts = new Map<string, Set<number>>()
  for (const each of coming) {
    if (each.event.startDate < now) continue
    const counted = each.status === ScheduleStatus.Published ? meetings : drafts
    counted.set(keyOf(each), (counted.get(keyOf(each)) ?? new Set()).add(each.eventId))
  }
  return [...choices.values()].map(choice => ({
    ...choice,
    meetings: meetings.get(choice.key)?.size ?? 0,
    drafts: drafts.get(choice.key)?.size ?? 0,
  }))
}

/** The schedules made without a template on the type's meetings: by name, alphabetically, then unnamed, by key. */
function madeWithoutTemplate(coming: ComingSchedule[]): ScheduleChoice[] {
  const byHand = coming.filter(each => each.scheduleTemplateId == null && each.name != null)
  const names = [...new Set(byHand.map(each => each.name as string))].sort((a, b) => a.localeCompare(b, getLocale()))
  const unnamed = coming.filter(each => each.scheduleTemplateId == null && each.name == null && each.key != null)
  return [
    ...names.map(name => byName(name, byHand.find(each => each.name === name)?.kind ?? 'duty')),
    ...unnamed.map(each => byKey(each.key as string, each.kind)),
  ]
}

/** What the document chose that nothing shows any more: offered all the same, to be unticked. */
function chosenBefore(
  chosen: ChosenSchedules | undefined,
  templates: Map<number, Template>,
  nameSorts: Map<string, string>,
): ScheduleChoice[] {
  if (chosen == null) return []
  return [
    ...chosen.templateIds.flatMap(id => {
      const template = templates.get(id)
      return template == null ? [] : [ofTemplate(template, false)]
    }),
    ...chosen.names.map(name => byName(name, nameSorts.get(name) ?? 'duty')),
    ...chosen.keys.map(key => byKey(key, sortOfKey(key))),
  ]
}
