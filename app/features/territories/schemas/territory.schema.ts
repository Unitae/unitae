import { z } from 'zod'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import type { ZonePoint } from '~/features/territories/model/territory-zone'
import { ZONE_UNCHANGED } from '~/features/territories/model/zone-drawing'
import * as m from '~/i18n/paraglide/messages'

const zoneSchema = z.array(z.object({ lat: z.number(), lng: z.number() }))

function parseZone(value: string): ZonePoint[] {
  try {
    return zoneSchema.safeParse(JSON.parse(value)).data ?? []
  } catch {
    return []
  }
}

const numberField = z
  .string({ error: () => m.territory_editor_number_required() })
  .trim()
  .min(1, { error: () => m.territory_editor_number_required() })
  .max(40, { error: () => m.territory_editor_number_too_long() })

const entrancesField = z
  .array(z.coerce.number().int().positive())
  .or(
    z.coerce
      .number()
      .int()
      .positive()
      .transform(v => [v]),
  )
  .optional()
  .default([])

const reassignmentsField = z
  .array(
    z.object({
      entranceId: z.coerce.number().int().positive(),
      fromTerritoryId: z.coerce.number().int().positive(),
    }),
  )
  .optional()
  .default([])

/**
 * The corners of a drawn zone, as JSON, or `ZONE_UNCHANGED` (`null`). The field is there only where the type is made by
 * zone. What can't be read is no zone at all, and is refused as such (`zoneProblem`).
 */
const zoneField = z
  .string()
  .transform((value): ZonePoint[] | null => (value === ZONE_UNCHANGED ? null : parseZone(value)))
  .optional()

export const createTerritorySchema = z.object({
  number: numberField,
  type: z.enum(TerritoryKindKey),
  entrances: entrancesField,
  reassignments: reassignmentsField,
  zone: zoneField,
})

export const updateTerritorySchema = z.object({
  /** Left out, the number stays. */
  number: numberField.optional(),
  entrances: entrancesField,
  reassignments: reassignmentsField,
  zone: zoneField,
  notes: z.string().optional().default(''),
})

export type CreateTerritoryInput = z.infer<typeof createTerritorySchema>
export type UpdateTerritoryInput = z.infer<typeof updateTerritorySchema>
