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
import logger from '~/shared/infra/logger.server'
import { inSavepoint } from '~/shared/infra/savepoint.server'
import { Permission } from '~/shared/types/permission'
import { distinct } from '~/shared/utils/distinct'
import { requireParamId } from '~/shared/utils/params.server'
import { handleEditIntent } from './_edit-event-intents.server'
import { fillsWhatIntentWrites } from './_edit-event-rights.server'

import type { Route } from './+types/edit'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.programs_edit_meta_title() }]
}

export function loader({ params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  const eventId = requireParamId(params.eventId, '/programs')

  return withScopeFromContext(context, async db => {
    const { congregationId } = currentUser
    const can = (role: Permission) => permissions.has(role)
    const event = await getEventProgramme(db, eventId, congregationId)
    if (!event) throw redirect('/programs')

    if (!(await canChangeEvent(db, can, currentUser.id, event, congregationId))) {
      throw redirect('/programs')
    }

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

    if (!(await canChangeEvent(db, can, currentUser.id, event, congregationId))) {
      throw redirect('/programs')
    }
    // On top of the event right above, an intent that writes items must also be allowed to fill their schedule (plan
    // §10, D31: a programme responsible no longer fills the duties of a template that names another).
    const checks = {
      itemInEvent: (kind: ItemKind, { itemId, legacyId }: { itemId?: string; legacyId?: string }) =>
        resolveEventItem(db, { itemId: itemId ?? null, legacyId: legacyId ?? null }, kind, eventId, congregationId),
    }
    const asked = { userId: currentUser.id, congregationId }
    if (!(await fillsWhatIntentWrites(db, can, asked, event, { intent, formData }, checks))) {
      throw redirect('/programs')
    }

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
      // Best-effort, in a savepoint: a notice that fails never undoes the save.
      const notice = { event, congregationId, actorId: currentUser.id, locale, timezone }
      await inSavepoint(db, () => notifyFreedRooms(db, notice, freed)).catch(err =>
        logger.error('Failed to notify the people a room change freed', { err, eventId, congregationId }),
      )
    }
    if (result?.message) session.flash('success', result.message)

    return data({ ok: true }, { headers: { 'Set-Cookie': await commitSession(session) } })
  })
}

export default function EditEventPage({ loaderData }: Route.ComponentProps) {
  return <EventEditor {...loaderData} />
}
