import { z } from 'zod'
import { MANAGED_ROLE_SLOTS_FIELD } from '~/features/events/model/allowed-roles-write'
import * as m from '~/i18n/paraglide/messages'
import { isCalendarDay } from '~/shared/utils/calendar-day'
import { dutyHoldersFields, readDutyHolders } from './duty-holders.schema'

const roleIdsField = z.preprocess(
  v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]),
  z.array(z.coerce.number().int().positive()),
)

// Which role pickers the editor actually drew. Absent means it drew none, so
// every stored row is left alone — never "it drew both and they were empty".
// See partAllowedRolesToWrite for why the two must stay distinguishable.
const managedRoleSlotsField = z.preprocess(
  v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]),
  z.array(z.string()),
)

// Free-text per-part display labels — capped at 50 to keep DB rows sensible
// and prevent accidental novellas. Blank/empty admin input yields undefined so
// the fallback default (i18n key) surfaces via the part-labels helper.
const partRoleLabelField = z
  .string()
  .trim()
  .max(50)
  .optional()
  .transform(v => (v == null || v === '' ? undefined : v))

// Which kind of part this is. The <select> submits '' for the blank "no kind"
// option and the field is absent when the form omits it; both mean "no preset",
// and both must land as an explicit null. Letting z.coerce.number() see '' would
// produce 0 — a dangling foreign key — and letting it stay undefined would leave
// a previously chosen preset silently in place.
// Radix's Select forbids an empty-string item value, so the "no kind" option
// carries this sentinel instead. It means exactly what '' and an absent field
// mean: no preset.
export const NO_PRESET_VALUE = 'none'

const partPresetField = z.preprocess(
  v => (v == null || v === '' || v === NO_PRESET_VALUE ? null : v),
  z.coerce.number().int().positive().nullable(),
)

const calendarDay = z
  .string()
  .min(1)
  .refine(value => isCalendarDay(value), { error: () => m.programs_new_error_day() })

/**
 * « Modifier la réunion »: a moment at its hours on its date, or whole days from its date to `lastDay`, no hours (D14,
 * D59). Which one the event is comes from the event as stored (updateEventRefusals' `allDay`), never from the fields a
 * form sends; an event of a counted kind stays one day (D23).
 */
export const updateEventSchema = z.object({
  intent: z.literal('update-event'),
  name: z.string().min(1),
  date: calendarDay,
  startTime: z.string().min(1).optional(),
  endTime: z.string().min(1).optional(),
  lastDay: calendarDay.optional(),
})

/**
 * The last day of whole days, as the edit form and « Créer un nouvel évènement » both refuse it: named, never missing,
 * never before the first day, and one day only for a kind counted in attendance (D23, user 2026-11-30). Null when it is right.
 */
export function lastDayRefusal(date: string, lastDay: string | undefined, counted: boolean): string | null {
  if (lastDay == null) return m.programs_edit_last_day_required()
  if (lastDay < date) return m.programs_edit_last_day_before()
  if (counted && lastDay !== date) return m.programs_edit_last_day_counted()
  return null
}

/** The fields a moment or whole days need, as the event is stored; the refused ones by name, or none. */
export function updateEventRefusals(
  value: { date: string; startTime?: string; endTime?: string; lastDay?: string },
  allDay: boolean,
  counted = false,
): Record<string, string[]> | null {
  const refused: Record<string, string[]> = {}
  if (allDay) {
    const lastDay = lastDayRefusal(value.date, value.lastDay, counted)
    if (lastDay != null) refused.lastDay = [lastDay]
  } else {
    if (value.startTime == null) refused.startTime = [m.programs_edit_hours_required()]
    if (value.endTime == null) refused.endTime = [m.programs_edit_hours_required()]
  }
  return Object.keys(refused).length > 0 ? refused : null
}

// « Où » on a meeting's part (design « TourA-Salles-Planning »): the rooms ticked besides the main one (one field per
// room, so one value or several), sent with `partRoomsManaged` so none ticked tells « toute l’assemblée » from a form
// without the field (an older meeting's copy); and the rooms named for this meeting.
const meetingRoomsFields = {
  partRooms: z.preprocess(
    value => (value == null ? [] : Array.isArray(value) ? value : [value]),
    z.array(z.coerce.number().int().positive()),
  ),
  partRoomsManaged: z
    .string()
    .optional()
    .transform(v => v === 'on'),
  partNewRooms: z.preprocess(
    value => (value == null ? [] : Array.isArray(value) ? value : [value]),
    z.array(z.string().max(80)),
  ),
}

export const addPartSchema = z.object({
  intent: z.literal('add-part'),
  partName: z.string().min(1),
  partSection: z.string().optional().default(''),
  partTrack: z.string().optional().default(''),
  partTrackOrder: z.coerce.number().optional(),
  partOrder: z.coerce.number().default(0),
  partDuration: z.coerce.number().optional(),
  partAllowExternalSpeaker: z
    .string()
    .optional()
    .transform(v => v === 'on'),
  partSpeakerLabel: partRoleLabelField,
  partReaderLabel: partRoleLabelField,
  partPresetId: partPresetField,
  allowedSpeakerRoleIds: roleIdsField.default([]),
  allowedReaderRoleIds: roleIdsField.default([]),
  [MANAGED_ROLE_SLOTS_FIELD]: managedRoleSlotsField.default([]),
  ...meetingRoomsFields,
})

export const deletePartSchema = z.object({
  intent: z.literal('delete-part'),
  // The item's id (plan T12); `partAssignmentId` is the old row's, from a form the previous image rendered.
  partItemId: z.string().optional(),
  partAssignmentId: z.string().optional(),
})

export const addServiceSchema = z
  .object({
    intent: z.literal('add-service'),
    serviceName: z.string().min(1),
    allowedRoleIds: roleIdsField.default([]),
    // The duties schedule the service goes into, for a meeting holding several; the first one without it.
    scheduleId: z.coerce.number().int().positive().optional(),
    ...dutyHoldersFields,
  })
  .transform(readDutyHolders)

export const deleteServiceSchema = z.object({
  intent: z.literal('delete-service'),
  // The item's id (plan T12); `serviceAssignmentId` is the old row's, from a form the previous image rendered.
  serviceItemId: z.string().optional(),
  serviceAssignmentId: z.string().optional(),
})

export const updatePartSchema = z.object({
  intent: z.literal('update-part'),
  // The item's id (plan T12); `partAssignmentId` is the old row's, from a form the previous image rendered.
  partItemId: z.string().optional(),
  partAssignmentId: z.string().optional(),
  partName: z.string().min(1),
  partSection: z.string().optional().default(''),
  partTrack: z.string().optional().default(''),
  partTrackOrder: z.coerce.number().optional(),
  partOrder: z.coerce.number().default(0),
  partDuration: z.coerce.number().optional(),
  partAllowExternalSpeaker: z
    .string()
    .optional()
    .transform(v => v === 'on'),
  partSpeakerLabel: partRoleLabelField,
  partReaderLabel: partRoleLabelField,
  partPresetId: partPresetField,
  allowedSpeakerRoleIds: roleIdsField.default([]),
  allowedReaderRoleIds: roleIdsField.default([]),
  [MANAGED_ROLE_SLOTS_FIELD]: managedRoleSlotsField.default([]),
  ...meetingRoomsFields,
})

export const updateServiceSchema = z
  .object({
    intent: z.literal('update-service'),
    // The item's id (plan T12); `serviceAssignmentId` is the old row's, from a form the previous image rendered.
    serviceItemId: z.string().optional(),
    serviceAssignmentId: z.string().optional(),
    serviceName: z.string().min(1),
    allowedRoleIds: roleIdsField.default([]),
    ...dutyHoldersFields,
  })
  .transform(readDutyHolders)
