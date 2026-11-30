import { redirect } from 'react-router'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { EventEditor } from '~/features/events/ui/EventEditor'
import * as m from '~/i18n/paraglide/messages'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/schedule-edit'
import { action as editAction, loadEditor } from './edit'

export const meta: Route.MetaFunction = () => [{ title: m.programs_schedule_edit_meta_title() }]

/**
 * « Modifier le planning » (D38): one schedule's structure on its own page, the event's editor narrowed to it. Filling
 * that schedule opens it, whoever changes the event (D54); the event page otherwise, as for a schedule that is not the
 * event's.
 */
export async function loader(args: Route.LoaderArgs) {
  const scheduleId = requireParamId(args.params.scheduleId, '/programs')
  const data = await loadEditor(args as never, scheduleId)
  const schedule = data.event.schedules.find(candidate => candidate.id === scheduleId)
  if (schedule == null) throw redirect(`/programs/events/${data.event.id}`)
  const isProgramme = schedule.kind === ScheduleKind.Programme
  return {
    ...data,
    canFillParts: isProgramme,
    canFillServices: !isProgramme,
    focus: { id: schedule.id, kind: schedule.kind as ScheduleKind, name: schedule.name },
  }
}

/** The editor's own action: the right of the schedule each intent fills, changing the event for its own fields. */
export function action(args: Route.ActionArgs) {
  return editAction(args as never)
}
export default function ScheduleEditPage({ loaderData }: Route.ComponentProps) {
  return <EventEditor {...loaderData} />
}
