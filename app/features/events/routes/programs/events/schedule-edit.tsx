import { redirect } from 'react-router'
import type { ScheduleKind } from '~/features/events/model/schedule.type'
import { WORKBOOK_PROPOSAL_PARAM } from '~/features/events/model/workbook-planning.type'
import { EventEditor } from '~/features/events/ui/EventEditor'
import * as m from '~/i18n/paraglide/messages'
import { requireParamId } from '~/shared/utils/params.server'
import { loadEditor } from './_edit-event-editor.server'
import type { Route } from './+types/schedule-edit'
import { action as editAction } from './edit'

export const meta: Route.MetaFunction = () => [{ title: m.programs_schedule_edit_meta_title() }]

/**
 * « Modifier le planning »: one schedule's structure on its own page, the event's editor narrowed to it. The
 * editor refuses whoever may not change that schedule (« Gérer » or its template's responsible), sending them to
 * the event page.
 */
export async function loader(args: Route.LoaderArgs) {
  const scheduleId = requireParamId(args.params.scheduleId, '/programs')
  const proposing = new URL(args.request.url).searchParams.get(WORKBOOK_PROPOSAL_PARAM) === '1'
  const data = await loadEditor(args as never, scheduleId, proposing)
  const schedule = data.event.schedules.find(candidate => candidate.id === scheduleId)
  if (schedule == null) throw redirect(`/programs/events/${data.event.id}`)
  return { ...data, focus: { id: schedule.id, kind: schedule.kind as ScheduleKind, name: schedule.name } }
}

/** The editor's own action: filling and changing the schedule each intent writes, changing the event for its fields. */
export function action(args: Route.ActionArgs) {
  return editAction(args as never)
}
export default function ScheduleEditPage({ loaderData }: Route.ComponentProps) {
  return <EventEditor {...loaderData} />
}
