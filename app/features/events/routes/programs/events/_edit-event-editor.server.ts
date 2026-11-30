import { redirect } from 'react-router'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import {
  getPartAssignmentAllowedRoleIdsForParts,
  getServicePartAssignmentAllowedRoleIdsForParts,
} from '~/features/events/server/allowed-roles.queries'
import { getEventProgramme } from '~/features/events/server/event-part-assignments.server'
import { meetingPartPlaces } from '~/features/events/server/event-part-rooms.queries'
import { eventFieldForm } from '~/features/events/server/kind-fields.queries'
import { listPartPresets } from '~/features/events/server/part-presets.queries'
import { canChangeSchedule } from '~/features/events/server/schedule-changes.server'
import { canChangeEvent } from '~/features/events/server/schedule-rights.server'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { listRoles } from '~/shared/domain/roles.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import { distinct } from '~/shared/utils/distinct'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/edit'

// The event editor's data, for « Modifier la réunion » (edit.tsx) and « Modifier le planning » (schedule-edit.tsx):
// server-only, so a route exports nothing that would pull it into the client bundle.

const logger = createLogger('event-editor')

/**
 * The editor's data. « Modifier la réunion » (no focus) edits the event's own fields, for whoever may change the event
 * (its kind's responsible, D54): it gets no schedule and no item, whose drafts the caller may not see (D45).
 * « Modifier le planning » (`focusId`, D38) edits one schedule's structure, for « Gérer » or its template's
 * responsible: it gets that schedule and its items alone, and the programme's rooms when it is the programme.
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
    const event = { ...whole, schedules: focused == null ? [] : [focused], ...itemsOf(whole, focused) }
    const isProgramme = focused?.kind === ScheduleKind.Programme
    // « Modifier la réunion » asks its kind's questions (D15, D60); a schedule's own page asks none.
    const fieldForm = focused == null ? await eventFieldForm(db, whole, congregationId) : null

    const [allRoles, partRoles, serviceRoles, presets] = await Promise.all([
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

    // « Où » on each part (design « TourA-Salles-Planning »): the programme's rooms and each part's, for its own page.
    const places = isProgramme ? await meetingPartPlaces(db, focused.id, congregationId) : null
    const partsWithRoles = event.eventParts.map(part => ({
      ...part,
      inRooms: (places?.parts[part.id]?.roomIds.length ?? 0) > 1,
      place: places?.parts[part.id] ?? null,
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
      ...(places == null ? {} : { meetingRooms: { rooms: places.rooms, published: places.published } }),
      timezone: context.get(congregationContext).timezone,
      ...(fieldForm == null ? {} : { fieldForm }),
      // Changing a schedule's structure fills it too: its own section is the one shown and editable.
      canFillParts: isProgramme,
      canFillServices: focused != null && !isProgramme,
      // A template responsible may edit an event without being allowed to read the programmes.
      canViewPrograms: permissions.has(Permission.CanViewPrograms),
    }
  })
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
): Promise<EventProgramme['schedules'][number] | null> {
  if (focusId == null) {
    if (!(await canChangeEvent(db, can, asked.userId, event, asked.congregationId))) {
      logger.warn('editor refused: may not change the event', { eventId: event.id, ...asked })
      throw redirect('/programs')
    }
    return null
  }
  const focused = event.schedules.find(schedule => schedule.id === focusId)
  const changes = focused != null && (await canChangeSchedule(db, can, asked.userId, focused.id, asked.congregationId))
  if (!changes || focused == null) {
    logger.warn('editor refused: may not change the schedule', { eventId: event.id, focusId, ...asked })
    throw redirect(`/programs/events/${event.id}`)
  }
  return focused
}
