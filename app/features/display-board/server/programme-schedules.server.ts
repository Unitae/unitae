import type { ServiceSchedule } from '~/features/display-board/model/programme-sheet.type'
import type { ProgrammeDynamicConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import type { TransactionClient } from '~/shared/infra/db.server'

// A meeting may hold several duties schedules, one per template (user, 2026-11-27), and schedules added by hand. A
// programme document shows the ones its settings choose for each meeting type, each under its name.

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
 * - saved since 6c (`schedules`): the schedules of the chosen templates, and those made without a template whose name
 *   is chosen; a meeting holding none of them is left out;
 * - older: the duties schedules `dutyTemplates` names, when it names any (a schedule made without a template stays:
 *   there is nothing to choose it by), the programme as `parts` says.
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
        select: { id: true, scheduleTemplateId: true, name: true },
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

type ScheduleRow = { scheduleTemplateId: number | null; name: string | null }

/** Whether an item of this schedule shows under its type's settings (see keepChosenSchedules). */
function showsItem(
  schedule: ScheduleRow | undefined,
  { schedules: chosen, dutyTemplates }: ProgrammeDynamicConfig['templates'][number],
): boolean {
  if (chosen != null) {
    if (schedule == null) return false
    return schedule.scheduleTemplateId != null
      ? chosen.templateIds.includes(schedule.scheduleTemplateId)
      : schedule.name != null && chosen.names.includes(schedule.name)
  }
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
