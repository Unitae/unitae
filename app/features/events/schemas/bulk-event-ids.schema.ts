import { z } from 'zod'

// Postgres tops out around 65k parameters per query and Prisma builds
// IN clauses positionally. 500 is a generous cap for a UI selection while
// staying well below any planner limit; the cap is enforced at the route
// boundary so a malformed client cannot force a huge IN.
export const BULK_EVENT_IDS_MAX = 500

const ids = z.array(z.number().int().positive())

export const bulkEventIdsSchema = z.object({
  ids: ids.min(1).max(BULK_EVENT_IDS_MAX),
  /**
   * What the list's confirmation announced (D42): the schedules it named. Absent, each event acts as « Tout publier » /
   * « Tout retirer ». An event holding no schedule has nothing to publish or withdraw (D64).
   */
  announced: z.object({ scheduleIds: ids.max(BULK_EVENT_IDS_MAX * 8) }).optional(),
})

export type BulkEventIdsPayload = z.infer<typeof bulkEventIdsSchema>

/** The announced ids as the bulk services take them; undefined without an announcement. */
export function announcedOf(
  announced: BulkEventIdsPayload['announced'],
): { scheduleIds: ReadonlySet<number> } | undefined {
  return announced && { scheduleIds: new Set(announced.scheduleIds) }
}
