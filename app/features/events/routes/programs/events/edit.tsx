import { data, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import {
  getPartAssignmentAllowedRoleIdsForParts,
  getServicePartAssignmentAllowedRoleIdsForParts,
} from '~/features/events/server/allowed-roles.queries'
import { getEventProgramme } from '~/features/events/server/event-part-assignments.server'
import { meetingPartPlaces } from '~/features/events/server/event-part-rooms.queries'
import { resolveEventItem } from '~/features/events/server/events-auth.server'
import type { ItemKind } from '~/features/events/server/item-projection.server'
import { notifyFreedRooms } from '~/features/events/server/notify-assignment.server'
import { listPartPresets } from '~/features/events/server/part-presets.queries'
import { findProgrammeEvent } from '~/features/events/server/programme-event.queries'
import { canChangeSchedule } from '~/features/events/server/schedule-changes.server'
import { canChangeEvent, canFillSchedule } from '~/features/events/server/schedule-rights.server'
import { EventEditor } from '~/features/events/ui/EventEditor'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { listRoles } from '~/shared/domain/roles.server'
import { Permission } from '~/shared/types/permission'
import { distinct } from '~/shared/utils/distinct'
import { requireParamId } from '~/shared/utils/params.server'
import { handleEditIntent, kindsFilledBy } from './_edit-event-intents.server'
import { changesWhatIntentWrites, fillsWhatIntentWrites } from './_edit-event-rights.server'

import type { Route } from './+types/edit'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.programs_edit_meta_title() }]
}

export function loader(args: Route.LoaderArgs) {
  return loadEditor(args, null)
}

/**
 * The editor's data. « Modifier la réunion » (no focus) edits the event's own fields: changing the event (its kind's
 * responsible, D54), and no item of any schedule, whose drafts the caller may not see (D45). « Modifier le planning »
 * (`focusId`, D38) edits one schedule's structure: filling that schedule, whoever changes the event, and that
 * schedule's items alone.
 */
export function loadEditor({ params, context }: Pick<Route.LoaderArgs, 'params' | 'context'>, focusId: number | null) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  const eventId = requireParamId(params.eventId, '/programs')

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const whole = await getEventProgramme(db, eventId, congregationId)
    if (!whole) throw redirect('/programs')
    const focused = await editedPart(db, can, { userId: currentUser.id, congregationId }, whole, focusId)
    const event = { ...whole, ...itemsOf(whole, focused) }

    const [canFillParts, canFillServices, allRoles, partRoles, serviceRoles, presets] = await Promise.all([
      // Each schedule's section is editable by whoever may fill it (plan §10, D31): the action refuses the others.
      canFillSchedule(db, can, currentUser.id, event, 'part', congregationId),
      canFillSchedule(db, can, currentUser.id, event, 'service', congregationId),
      listRoles(db, congregationId),
      getPartAssignmentAllowedRoleIdsForParts(
        db,
        event.eventParts.map(part => part.id),
        congregationId,
      ),
      getServicePartAssignmentAllowedRoleIdsForParts(
        db,
        event.eventServiceParts.map(service => service.id),
        congregationId,
      ),
      listPartPresets(db, congregationId),
    ])

    // Each duties schedule is filled by its own responsible (a meeting may hold several): « Modifier le planning » of
    // one asks for that one.
    const fillableSchedules = (
      await Promise.all(
        event.schedules
          .filter(schedule => schedule.kind === ScheduleKind.Duty)
          .map(async schedule =>
            (await canFillSchedule(db, can, currentUser.id, event, 'service', congregationId, schedule.id))
              ? [schedule.id]
              : [],
          ),
      )
    ).flat()

    // « Où » on each part (design « TourA-Salles-Planning »): the programme's rooms and each part's.
    const programmeId = event.schedules.find(schedule => schedule.kind === ScheduleKind.Programme)?.id ?? null
    const places = await meetingPartPlaces(db, programmeId, congregationId)
    const partsWithRoles = event.eventParts.map(part => ({
      ...part,
      inRooms: (places.parts[part.id]?.roomIds.length ?? 0) > 1,
      place: places.parts[part.id] ?? null,
      allowedSpeakerRoleIds: partRoles.get(part.id)?.speaker ?? [],
      allowedReaderRoleIds: partRoles.get(part.id)?.reader ?? [],
    }))
    const serviceAssignmentsWithRoles = event.eventServiceParts.map(service => ({
      ...service,
      allowedRoleIds: serviceRoles.get(service.id) ?? [],
    }))

    const roles = allRoles.map(r => ({ id: r.id, key: r.key, name: r.name, isBuiltIn: r.isBuiltIn }))
    const sectionSuggestions = distinct(event.eventParts.map(p => p.section))
    const trackSuggestions = distinct(event.eventParts.map(p => p.track))

    return {
      event: {
        ...event,
        eventParts: partsWithRoles,
        eventServiceParts: serviceAssignmentsWithRoles,
      },
      roles,
      presets,
      sectionSuggestions,
      trackSuggestions,
      meetingRooms: { rooms: places.rooms, published: places.published },
      timezone: context.get(congregationContext).timezone,
      canFillParts,
      canFillServices,
      fillableSchedules,
      // A template responsible may edit an event without being allowed to read the programmes.
      canViewPrograms: permissions.has(Permission.CanViewPrograms),
    }
  })
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const session = await getSession(request.headers.get('Cookie'))
  const eventId = requireParamId(params.eventId, '/programs')
  const formData = await request.formData()
  const intent = formData.get('intent')

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await findProgrammeEvent(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    const checks = {
      itemInEvent: (kind: ItemKind, { itemId, legacyId }: { itemId?: string; legacyId?: string }) =>
        resolveEventItem(db, { itemId: itemId ?? null, legacyId: legacyId ?? null }, kind, eventId, congregationId),
    }
    const asked = { userId: currentUser.id, congregationId }
    // An intent writing no item changes the event itself: its kind's responsible's (D54). One writing items asks for
    // filling and changing their schedule (plan §10, D31, D38), never the event's right.
    const allowed =
      kindsFilledBy(intent).length === 0
        ? await canChangeEvent(db, can, currentUser.id, event, congregationId)
        : await writesItems(db, can, asked, event, { intent, formData }, checks)
    if (!allowed) throw redirect('/programs')

    const { timezone, locale } = context.get(congregationContext)
    const result = await handleEditIntent(
      intent,
      formData,
      db,
      eventId,
      congregationId,
      currentUser.id,
      timezone,
      checks,
    )
    if (result && 'reply' in result) return data(result.reply(), { status: 400 })
    const freed = result?.freed
    if (freed != null && freed.rooms.length > 0) {
      // Best-effort (dispatchAssignmentDiffs): a notice that fails is logged and never undoes the change.
      const notice = { event, congregationId, actorId: currentUser.id, locale, timezone }
      await notifyFreedRooms(db, notice, freed)
    }
    if (result?.message) session.flash('success', result.message)

    return data({ ok: true }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}

export default function EditEventPage({ loaderData }: Route.ComponentProps) {
  return <EventEditor {...loaderData} />
}

type EventProgramme = NonNullable<Awaited<ReturnType<typeof getEventProgramme>>>

/**
 * The items the editor receives: none for the event's own fields, the focused schedule's alone otherwise (a meeting may
 * hold several duties schedules, each its own responsible's; an item of the first duties schedule may carry none).
 */
function itemsOf(event: EventProgramme, focused: { id: number; kind: string } | null) {
  if (focused == null) return { eventParts: [], eventServiceParts: [] }
  if (focused.kind === ScheduleKind.Programme) return { eventParts: event.eventParts, eventServiceParts: [] }
  const firstDuties = event.schedules.find(schedule => schedule.kind === ScheduleKind.Duty)?.id
  return {
    eventParts: [],
    eventServiceParts: event.eventServiceParts.filter(service => (service.scheduleId ?? firstDuties) === focused.id),
  }
}

type Asked = { userId: number; congregationId: number }
type Can = (permission: Permission) => boolean

/**
 * What the editor edits, refused otherwise: the event's own fields (no focus) for whoever may change the event (its
 * kind's responsible, D54); a schedule's structure (`focusId`) for « Gérer » or its template's responsible, who fill it
 * too: assigning alone never changes it. Null for the event's own fields, the schedule otherwise.
 */
async function editedPart(
  db: Parameters<typeof canChangeEvent>[0],
  can: Can,
  asked: Asked,
  event: EventProgramme,
  focusId: number | null,
): Promise<{ id: number; kind: string } | null> {
  if (focusId == null) {
    if (!(await canChangeEvent(db, can, asked.userId, event, asked.congregationId))) throw redirect('/programs')
    return null
  }
  const focused = event.schedules.find(schedule => schedule.id === focusId)
  const changes = focused != null && (await canChangeSchedule(db, can, asked.userId, focused.id, asked.congregationId))
  if (!changes || focused == null) throw redirect(`/programs/events/${event.id}`)
  return focused
}

/** Whether the caller may fill and change every schedule an item intent writes (plan §10, D31, D38). */
async function writesItems(
  db: Parameters<typeof canChangeEvent>[0],
  can: Can,
  asked: Asked,
  event: { id: number; templateId: number | null },
  posted: { intent: FormDataEntryValue | null; formData: FormData },
  checks: Parameters<typeof fillsWhatIntentWrites>[5],
): Promise<boolean> {
  return (
    (await fillsWhatIntentWrites(db, can, asked, event, posted, checks)) &&
    (await changesWhatIntentWrites(db, can, asked, event, posted, checks))
  )
}
