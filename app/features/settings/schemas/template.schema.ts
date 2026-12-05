import { z } from 'zod'
import {
  ATTENDANCE_KINDS,
  type AttendanceKind,
  dutyHoldersFields,
  MANAGED_ROLE_SLOTS_FIELD,
  MAX_KIND_DAYS,
  readDutyHolders,
} from '~/features/events'
import * as m from '~/i18n/paraglide/messages'

/** The new-template dialog: the name; the key is made from it. Its day and hours are its repetitions' (D77). */
export const createTemplateSchema = z.object({
  name: z
    .string({ error: () => m.settings_templates_name_required() })
    .trim()
    .min(1, { error: () => m.settings_templates_name_required() }),
})

// System templates (freeform) render a read-only info card whose
// only editable field is the colour swatch; the form only submits intent +
// color. Requiring the name here would 400 that submission and
// silently drop the colour save. The service layer treats undefined as
// "no change" and enforces the system-template stripping.
export const updateTemplateSchema = z.object({
  intent: z.literal('update-template'),
  name: z.string().min(1).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  /** How its meetings count in attendance: sent by the managers' form only. */
  attendanceKind: z.enum(ATTENDANCE_KINDS as [AttendanceKind, ...AttendanceKind[]]).optional(),
  /** Its length (D14, D59): « true » for whole days, then how many by default. Left out: unchanged. */
  wholeDays: z.enum(['true', 'false']).optional(),
  durationDays: z.coerce
    .number()
    .int()
    .min(1, { error: () => m.settings_template_duration_days({ max: MAX_KIND_DAYS }) })
    .max(MAX_KIND_DAYS, { error: () => m.settings_template_duration_days({ max: MAX_KIND_DAYS }) })
    .optional(),
})

const roleIdsField = z.preprocess(
  v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]),
  z.array(z.coerce.number().int().positive()),
)

// Which role pickers the part sheet drew — same rules as the program-edit
// equivalent, and the shared field name is imported rather than retyped so the
// two cannot drift. See partAllowedRolesToWrite.
const managedRoleSlotsField = z.preprocess(
  v => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]),
  z.array(z.string()),
)

// Same rules as the program-edit.schema equivalent — kept local to avoid a
// cross-feature import from settings to events. Change both together.
const partRoleLabelField = z
  .string()
  .trim()
  .max(50)
  .optional()
  .transform(v => (v == null || v === '' ? undefined : v))

// Same rules as the program-edit.schema equivalent — kept local for the same
// reason as the label field above. Change both together.
// Radix's Select forbids an empty-string item value, so the "no kind" option
// carries this sentinel instead. It means exactly what '' and an absent field
// mean: no preset.
export const NO_PRESET_VALUE = 'none'

const partPresetField = z.preprocess(
  v => (v == null || v === '' || v === NO_PRESET_VALUE ? null : v),
  z.coerce.number().int().positive().nullable(),
)

// The template item's id (`templateItemId`, plan 9c) names the part; `partId` is the old row's id, which a page of the
// previous image still posts during a rollout (translated by templateOfItem).
export const upsertPartSchema = z.object({
  intent: z.literal('upsert-part'),
  templateItemId: z.coerce.number().optional(),
  partId: z.coerce.number().optional(),
  partName: z.string().min(1),
  partSection: z.string().optional().default(''),
  partTrack: z.string().optional().default(''),
  partTrackOrder: z.coerce.number().optional(),
  // « Où » on « Modèles de planning »: the rooms ticked (one field per room, so one value or several), sent with
  // `partRoomsManaged` so none ticked tells « toute l’assemblée » from a form without the field (the meeting type's).
  partRooms: z.preprocess(
    value => (value == null ? [] : Array.isArray(value) ? value : [value]),
    z.array(z.coerce.number().int().positive()),
  ),
  partRoomsManaged: z
    .string()
    .optional()
    .transform(v => v === 'on'),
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
})

export const deletePartSchema = z.object({
  intent: z.literal('delete-part'),
  templateItemId: z.coerce.number().optional(),
  partId: z.coerce.number().optional(),
})

export const upsertServicePartSchema = z
  .object({
    intent: z.literal('upsert-service-role'),
    templateItemId: z.coerce.number().optional(),
    roleId: z.coerce.number().optional(),
    roleName: z.string().min(1),
    roleKey: z.string().optional().default(''),
    allowedRoleIds: roleIdsField.default([]),
    ...dutyHoldersFields,
  })
  .transform(readDutyHolders)

export const deleteServicePartSchema = z.object({
  intent: z.literal('delete-service-role'),
  templateItemId: z.coerce.number().optional(),
  roleId: z.coerce.number().optional(),
})

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>
