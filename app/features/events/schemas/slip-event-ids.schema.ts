import { z } from 'zod'
import { BULK_EVENT_IDS_MAX } from './bulk-event-ids.schema'

/** The selection whose S-89 slips are asked for, as its address carries it: `?events=12,15`. */
export const slipEventIdsSchema = z
  .string()
  .transform(value => value.split(',').map(Number))
  .pipe(z.array(z.number().int().positive()).min(1).max(BULK_EVENT_IDS_MAX))
