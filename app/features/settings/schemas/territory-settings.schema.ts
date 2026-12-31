import { z } from 'zod'
import * as m from '~/i18n/paraglide/messages'

function isEmptyOrHttpsUrl(value: string): boolean {
  if (value === '') return true
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** A whole number of `unit` from 1 to `max`; anything else, a blank included, says what to type. */
const count = (max: number, message: () => string) =>
  z.coerce.number({ error: message }).int({ error: message }).min(1, { error: message }).max(max, { error: message })

export const territorySettingsSchema = z.object({
  zips: z.string().default(''),
  'bano-url': z
    .string()
    .default('')
    .refine(isEmptyOrHttpsUrl, { error: () => m.settings_bano_url_invalid() }),
  'prospection-validity': count(120, () => m.settings_validity_months_required()),
  'map-tab-active': z
    .string()
    .optional()
    .transform(v => v === 'on' || v === 'true'),
  'zone-list-active': z
    .string()
    .optional()
    .transform(v => v === 'on' || v === 'true'),
  'zone-card-list-active': z
    .string()
    .optional()
    .transform(v => v === 'on' || v === 'true'),
  'pmr-active': z
    .string()
    .optional()
    .transform(v => v === 'on' || v === 'true'),
})

export type TerritorySettingsInput = z.infer<typeof territorySettingsSchema>
