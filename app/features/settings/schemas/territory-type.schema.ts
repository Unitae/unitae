import { z } from 'zod'
import { KIND_LETTER } from '~/features/territories'
import * as m from '~/i18n/paraglide/messages'

// Names, as people write them in a menu.
export const NAME_LENGTH = 40

const ticked = z
  .string()
  .optional()
  .transform(value => value === 'on' || value === 'true')

/** A group of chosen roles posts nothing when none is chosen: that is "any publisher", not "as it was". */
const rolesField = z.preprocess(
  value => (Array.isArray(value) ? value : value == null || value === '' ? [] : [value]),
  z.array(z.coerce.number().int().positive()),
)

const days = () => m.settings_duration_days_required()

const rules = {
  mode: z.enum(['Entrance', 'Zone']),
  duration: z.coerce.number({ error: days }).int({ error: days }).min(1, { error: days }).max(365, { error: days }),
  roles: rolesField.default([]),
}

/** What the panel posts for a built-in type; `phone-active` only for the Phone type. */
export const builtInTypeSchema = z.object({ ...rules, 'phone-active': ticked })

const nameField = (required: () => string) =>
  z
    .string({ error: required })
    .trim()
    .min(1, { error: required })
    .max(NAME_LENGTH, { error: () => m.settings_territory_types_name_too_long({ max: NAME_LENGTH }) })

/** What the panel posts for a type of the congregation. */
export const ownTypeSchema = z
  .object({
    ...rules,
    name: nameField(() => m.settings_territory_types_name_required()),
    letter: z
      .string({ error: () => m.settings_territory_types_letter_invalid() })
      .trim()
      .toUpperCase()
      .regex(KIND_LETTER, { error: () => m.settings_territory_types_letter_invalid() }),
    survey: ticked,
    'entrance-name': z
      .string()
      .trim()
      .max(NAME_LENGTH, { error: () => m.settings_territory_types_name_too_long({ max: NAME_LENGTH }) })
      .default(''),
  })
  .refine(type => (type.mode === 'Zone' && !type.survey) || type['entrance-name'] !== '', {
    path: ['entrance-name'],
    error: () => m.settings_territory_types_entrance_name_required(),
  })
