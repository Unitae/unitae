import type { Prisma } from '~/database/generated/client'
import type { ServiceSchedule } from '~/features/display-board/model/programme-sheet.type'
import type { ChosenSchedules, ProgrammeDynamicConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import type { TransactionClient } from '~/shared/infra/db.server'

// A meeting may hold several duties schedules, one per template (user, 2026-11-27), and schedules added by hand. A
// programme document shows the ones its settings choose for each meeting type; its groups of services are titled.

/** The duties schedules of these meetings, by id: what the document titles a group of services with, and in what order. */
export async function programmeServiceSchedules(
  db: TransactionClient,
  eventIds: readonly number[],
  congregationId: number,
): Promise<Record<number, ServiceSchedule>> {
  if (eventIds.length === 0) return {}
  const rows = await db.schedule.findMany({
    where: { eventId: { in: [...eventIds] }, congregationId, kind: 'duty' },
    select: { id: true, name: true, order: true, scheduleTemplate: { select: { name: true } } },
  })
  return Object.fromEntries(
    rows.map(row => [row.id, { title: row.name ?? row.scheduleTemplate?.name ?? null, order: row.order }]),
  )
}

type Scheduled = { scheduleId: number | null }

/**
 * Each meeting with the schedules its type's settings choose, the others' parts and services left out:
 * - in the 6c shape (`schedules`): the schedules of the chosen templates, and those made without a template chosen by
 *   name (or by key, unnamed); a meeting holding none of them is left out;
 * - older, with `dutyTemplates`: only the duties schedules of those templates and those made without one (nothing to
 *   choose them by); an empty list keeps none of the others. Its parts stay: `parts` is the sheet's to read.
 */
export async function keepChosenSchedules<
  E extends { templateId: number | null; eventParts: Scheduled[]; eventServiceParts?: Scheduled[] },
>(db: TransactionClient, events: E[], config: ProgrammeDynamicConfig, congregationId: number): Promise<E[]> {
  const byKind = new Map(config.templates.map(t => [t.templateId, t]))
  if (!config.templates.some(t => t.schedules != null || t.dutyTemplates != null)) return events
  const scheduleIds = [
    ...new Set(
      events.flatMap(event =>
        [...event.eventParts, ...(event.eventServiceParts ?? [])].flatMap(item =>
          item.scheduleId == null ? [] : [item.scheduleId],
        ),
      ),
    ),
  ]
  const schedules = new Map(
    (
      await db.schedule.findMany({
        where: { id: { in: scheduleIds }, congregationId },
        select: { id: true, scheduleTemplateId: true, name: true, key: true },
      })
    ).map(row => [row.id, row]),
  )
  return events.flatMap(event => {
    const settings = event.templateId == null ? undefined : byKind.get(event.templateId)
    if (settings == null) return [event]
    const chosen = settings.schedules
    const shows = (item: Scheduled) =>
      showsItem(item.scheduleId == null ? undefined : schedules.get(item.scheduleId), settings)
    const eventParts = chosen == null ? event.eventParts : event.eventParts.filter(shows)
    const eventServiceParts = event.eventServiceParts?.filter(shows)
    if (chosen != null && eventParts.length === 0 && (eventServiceParts ?? []).length === 0) return []
    return [{ ...event, eventParts, eventServiceParts }]
  })
}

type ScheduleRow = { scheduleTemplateId: number | null; name: string | null; key: string | null }

/** Whether a document's chosen schedules hold this one: by its template, else by its name, else by its key. */
export function isChosen(schedule: ScheduleRow, chosen: ChosenSchedules): boolean {
  if (schedule.scheduleTemplateId != null) return chosen.templateIds.includes(schedule.scheduleTemplateId)
  if (schedule.name != null) return chosen.names.includes(schedule.name)
  return schedule.key != null && chosen.keys.includes(schedule.key)
}

/**
 * The schedules a document in the 6c shape chooses, as a condition on schedules (its callers add « published » where
 * they need it): what its preview, its version and its attendance line read, so they agree with what it lists (the
 * links to it match through isChosen). Null for an older document: every schedule of its types.
 */
export function chosenScheduleWhere(config: ProgrammeDynamicConfig): Prisma.ScheduleWhereInput | null {
  if (!config.templates.some(t => t.schedules != null)) return null
  return {
    OR: config.templates.flatMap(({ templateId, schedules: chosen }) =>
      chosen == null
        ? []
        : [
            {
              event: { templateId },
              OR: [
                { scheduleTemplateId: { in: chosen.templateIds } },
                { scheduleTemplateId: null, name: { in: chosen.names } },
                { scheduleTemplateId: null, name: null, key: { in: chosen.keys } },
              ],
            },
          ],
    ),
  }
}

/** Whether an item of this schedule shows under its type's settings (see keepChosenSchedules). */
function showsItem(
  schedule: ScheduleRow | undefined,
  { schedules: chosen, dutyTemplates }: ProgrammeDynamicConfig['templates'][number],
): boolean {
  if (chosen != null) return schedule != null && isChosen(schedule, chosen)
  const template = schedule?.scheduleTemplateId ?? null
  return dutyTemplates == null || template == null || dutyTemplates.includes(template)
}

/**
 * A programme document's data with its duties schedules' titles (`serviceSchedules`), read beside the document's own
 * data so the screen, the sheet and the form's preview group its services alike. Other documents as they are.
 */
export async function withServiceSchedules<D extends { type: string; events?: { id: number }[] | null } | null>(
  db: TransactionClient,
  data: D,
  congregationId: number,
): Promise<D & { serviceSchedules?: Record<number, ServiceSchedule> }> {
  if (data == null || data.type !== 'programme' || data.events == null) return data as D & {}
  const serviceSchedules = await programmeServiceSchedules(
    db,
    data.events.map(event => event.id),
    congregationId,
  )
  return { ...data, serviceSchedules }
}

/**
 * Each meeting type's duties templates, in its order, by type id: what a programme document's settings let choose from
 * when a type uses several. A template without a name reads as « Services » (null).
 */
export async function kindDutyTemplates(
  db: TransactionClient,
  congregationId: number,
): Promise<Record<number, { id: number; title: string | null }[]>> {
  const links = await db.eventKindScheduleTemplate.findMany({
    where: { congregationId, scheduleTemplate: { kind: 'duty' } },
    select: { eventKindId: true, scheduleTemplate: { select: { id: true, name: true } } },
    orderBy: [{ order: 'asc' }, { scheduleTemplateId: 'asc' }],
  })
  const byKind: Record<number, { id: number; title: string | null }[]> = {}
  for (const { eventKindId, scheduleTemplate } of links) {
    byKind[eventKindId] = [...(byKind[eventKindId] ?? []), { id: scheduleTemplate.id, title: scheduleTemplate.name }]
  }
  return byKind
}

/**
 * The types of a document whose programme it shows, for its attendance line: every one of an older document's; for one
 * choosing its schedules (6c), those choosing a programme schedule — a services document says nothing about attendance.
 */
export async function kindsShowingProgramme(
  db: TransactionClient,
  config: ProgrammeDynamicConfig,
  congregationId: number,
): Promise<number[]> {
  if (chosenScheduleWhere(config) == null) return config.templates.map(t => t.templateId)
  const shown = await Promise.all(
    config.templates.map(async ({ templateId, schedules: chosen }) => {
      if (chosen == null) return null
      const one = await db.schedule.findFirst({
        where: {
          congregationId,
          kind: 'programme',
          ...chosenScheduleWhere({
            templates: [{ templateId, parts: true, services: true, schedules: chosen }],
            groupBy: 'date',
          }),
        },
        select: { id: true },
      })
      return one == null ? null : templateId
    }),
  )
  return shown.flatMap(id => (id == null ? [] : [id]))
}
