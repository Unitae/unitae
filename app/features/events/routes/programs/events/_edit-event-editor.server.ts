import { redirect } from 'react-router'
import { countsInAverages, parseAttendanceKind } from '~/features/events/model/attendance-kind.type'
import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import { dutyRepetitionMark } from '~/features/events/model/duty-repetition-mark'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import {
  getPartAssignmentAllowedRoleIdsForParts,
  getServicePartAssignmentAllowedRoleIdsForParts,
} from '~/features/events/server/allowed-roles.queries'
import { buildAssignmentCandidates } from '~/features/events/server/assignment-candidates.server'
import { audienceChoices } from '~/features/events/server/audience-choices.queries'
import { dutyGroupsFor } from '~/features/events/server/duty-holder-kinds.server'
import { audienceOf } from '~/features/events/server/event-audience.server'
import { type RepetitionOrigin, repetitionOriginOf } from '~/features/events/server/event-own-values.queries'
import { getEventProgramme } from '~/features/events/server/event-part-assignments.server'
import { meetingPartPlaces } from '~/features/events/server/event-part-rooms.queries'
import { inFormSchedules } from '~/features/events/server/in-form-schedules.queries'
import { eventFieldForm } from '~/features/events/server/kind-fields.queries'
import { listPartPresets } from '~/features/events/server/part-presets.queries'
import { canChangeSchedule } from '~/features/events/server/schedule-changes.server'
import { canChangeEvent } from '~/features/events/server/schedule-rights.server'
import { workbookPanelFor } from '~/features/events/server/workbook-planning.server'
import { activeMemberNames } from '~/features/publishers/index.server'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { listRoles } from '~/shared/domain/roles.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { Permission } from '~/shared/types/permission'
import { distinct } from '~/shared/utils/distinct'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { requireParamId } from '~/shared/utils/params.server'
import type { Route } from './+types/edit'

// The event editor's data, for « Modifier la réunion » (edit.tsx) and « Modifier le planning » (schedule-edit.tsx):
// server-only, so a route exports nothing that would pull it into the client bundle.

const logger = createLogger('event-editor')

/**
 * The editor's data. « Modifier la réunion » (no focus) edits the event's own fields, for whoever may change the event
 * (its kind's responsible): it gets no schedule and no item, whose drafts the caller may not see, but the
 * duties of the in-form schedules the caller fills, apart (`inForm`).
 * « Modifier le planning » (`focusId`) edits one schedule's structure, for « Gérer » or its template's
 * responsible: it gets that schedule and its items alone, and the programme's rooms when it is the programme.
 */
export function loadEditor(
  { params, context }: Pick<Route.LoaderArgs, 'params' | 'context'>,
  focusId: number | null,
  /** The request asks for the workbook's proposal (`?cahier=1`): « Modifier le planning » only. */
  workbookProposing = false,
) {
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
    const { timezone, locale } = context.get(congregationContext)
    const workbook = await workbookPanelFor(db, {
      event: whole,
      schedule: focused,
      congregationId,
      timezone,
      locale,
      userId: currentUser.id,
      can,
      proposing: workbookProposing,
    })
    // What its repetition says of it, so the form marks what is its own.
    const origin =
      focused == null
        ? await repetitionOriginOf(db, eventId, congregationId, context.get(congregationContext).timezone)
        : null
    const { fieldForm, inForm } =
      focused == null
        ? await meetingForm(db, can, { userId: currentUser.id, congregationId }, whole, origin)
        : { fieldForm: null, inForm: null }
    // Who it is for, on the meeting's own form; none on a kind counted for the averages.
    const audienceForm =
      focused == null && !countsInAverages(parseAttendanceKind(whole.template?.attendanceKind ?? ''))
        ? await audienceFormOf(db, eventId, congregationId, origin?.audience)
        : null

    // One query at a time: the transaction client runs one query at a time.
    const allRoles = await listRoles(db, congregationId)
    const partRoles = await getPartAssignmentAllowedRoleIdsForParts(
      db,
      event.eventParts.map(part => part.id),
      congregationId,
    )
    const serviceRoles = await getServicePartAssignmentAllowedRoleIdsForParts(
      db,
      event.eventServiceParts.map(service => service.id),
      congregationId,
    )
    const presets = await listPartPresets(db, congregationId)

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
      timezone,
      // The workbook beside the programme, « Modifier le planning » only (hidden otherwise).
      workbook,
      ...(fieldForm == null ? {} : { fieldForm }),
      ...(inForm == null ? {} : { inForm }),
      ...(origin == null ? {} : { origin }),
      ...(audienceForm == null ? {} : { audienceForm }),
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

/**
 * What « Modifier la réunion » asks besides the event's own fields: its kind's questions and its in-form
 * schedules the reader fills, assigned in place as on the event page. A schedule's own page asks neither.
 */
async function meetingForm(
  db: Parameters<typeof inFormSchedules>[0],
  can: Can,
  asked: Asked,
  event: EventProgramme,
  origin: RepetitionOrigin | null,
) {
  // One query at a time: the transaction client runs one query at a time.
  const fieldForm = await eventFieldForm(db, event, asked.congregationId)
  const inForm = await inFormOf(db, can, asked, event, origin)
  return { fieldForm, inForm }
}

/**
 * The schedules « Modifier la réunion » fills in place: those inFormSchedules names, each with its duties, the
 * members who may be picked and who may take each duty, as the event page has them. A duty carries what the form shows,
 * its assignee's name and nothing else of the member. Null when there is none.
 */
async function inFormOf(
  db: Parameters<typeof inFormSchedules>[0],
  can: Can,
  asked: Asked,
  event: EventProgramme,
  origin: RepetitionOrigin | null,
) {
  const schedules = await inFormSchedules(db, can, asked.userId, event, asked.congregationId)
  if (schedules.length === 0) return null
  const ids = schedules.map(schedule => schedule.id)
  // A duty of no schedule (written before schedules) is the first duties schedule's.
  const firstDuties = event.schedules.find(schedule => schedule.kind === ScheduleKind.Duty)?.id ?? null
  const services = event.eventServiceParts
    .map(service => ({
      id: service.id,
      templateItemId: service.servicePartId,
      name: service.name,
      scheduleId: service.scheduleId ?? firstDuties,
      assigneeId: service.assigneeId,
      hasConflict: service.hasConflict,
      assignee: service.assignee && { firstname: service.assignee.firstname, lastname: service.assignee.lastname },
      ...(service.holder && { holder: service.holder }),
      ...(service.allowsGroup && { allowsGroup: service.allowsGroup }),
      ...(service.allowsText && { allowsText: service.allowsText }),
    }))
    .filter(service => service.scheduleId != null && ids.includes(service.scheduleId))
  const users = await activeMemberNames(db, asked.congregationId)
  const { serviceCandidates } = await buildAssignmentCandidates(
    db,
    { eventParts: [], eventServiceParts: services },
    users,
    asked.congregationId,
  )
  const dutyGroups = await dutyGroupsFor(db, services, asked.congregationId)
  // What the repetition holds for each duty, beside what the event holds: « revenir à … » reads it.
  const peopleNames = new Map(users.map(user => [user.id, formatPersonName(user)]))
  const groupNames = new Map(dutyGroups.map(group => [group.id, formatGroupName(group.name)]))
  const repetition = (templateItemId: number | null) =>
    origin == null || templateItemId == null
      ? undefined
      : { templateItemId, ...dutyRepetitionMark(templateItemId, origin.assignees, peopleNames, groupNames) }
  return {
    schedules,
    services: services.map(service => ({ ...service, repetition: repetition(service.templateItemId) })),
    users,
    serviceCandidates,
    dutyGroups,
  }
}
type Can = (permission: Permission) => boolean

/**
 * What the editor edits, refused otherwise: the event's own fields (no focus) for whoever may change the event (its
 * kind's responsible); a schedule's structure (`focusId`) for « Gérer » or its template's responsible, who fill it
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

/**
 * What « Pour qui » holds on the event and what it offers, someone it or its repetition names who has left included:
 * « revenir à … » names them too.
 */
async function audienceFormOf(db: TransactionClient, eventId: number, congregationId: number, origin?: Audience) {
  const value = (await audienceOf(db, { eventId }, congregationId)) ?? FOR_EVERYONE
  const named = { ...value, members: [...value.members, ...(origin?.members ?? [])] }
  return { value, choices: await audienceChoices(db, congregationId, named) }
}
