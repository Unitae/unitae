import type { Prisma } from '~/database/generated/client'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import {
  giveProgramme,
  kindTemplate,
  lockTemplates,
  TEMPLATE_INCLUDE,
} from '~/features/events/server/give-programme.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { dayOf, startOfDay } from '~/shared/utils/calendar-day'

const logger = createLogger('give-kind-schedules')

/**
 * The recurring-events job's meetings receive their kind's schedules (D65), those it made before this step too (D71),
 * as the system (asSystemContent): they stay untouched (spec §5.1a), so they still move and go with their kind. Run by
 * the job after it creates its meetings, in the same transaction.
 *
 * Only a meeting the job made with no author, never given them (`schedulesGivenAt`, so one whose schedules were removed
 * on purpose is never refilled), nothing a person changed (`contentChangedAt`), no counts, holding no schedule, from
 * today on. A kind with nothing to give leaves its meetings bare and unmarked, so they receive its schedules once it has
 * some. Each kind's row is locked first, as every writer of a kind's events does, then its meetings, read again under
 * the lock: one a person changed meanwhile is left alone. Returns how many meetings received them.
 */
export async function giveKindSchedules(
  db: TransactionClient,
  { congregationId, timeZone, today }: { congregationId: number; timeZone: string; today: string },
): Promise<number> {
  const waiting = {
    congregationId,
    origin: EventOrigin.Job,
    createdById: null,
    schedulesGivenAt: null,
    contentChangedAt: null,
    attendance: { is: null },
    schedules: { none: {} },
    startDate: { gte: startOfDay(today, timeZone) },
  } satisfies Prisma.EventWhereInput
  const kindIds = (
    await db.event.findMany({
      where: { ...waiting, templateId: { not: null } },
      distinct: ['templateId'],
      select: { templateId: true },
      orderBy: { templateId: 'asc' },
    })
  ).flatMap(event => (event.templateId == null ? [] : [event.templateId]))

  let given = 0
  for (const kindId of kindIds) {
    const loaded = await db.eventTemplate.findFirst({
      where: { id: kindId, congregationId },
      include: TEMPLATE_INCLUDE,
    })
    if (loaded == null) continue
    const kind = kindTemplate(loaded)
    if (kind.parts.length === 0 && kind.serviceParts.length === 0) continue
    await lockTemplates(db, [kindId], congregationId)
    const candidates = await db.event.findMany({ where: { ...waiting, templateId: kindId }, select: { id: true } })
    const candidateIds = candidates.map(event => event.id)
    await db.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ANY(${candidateIds}) AND "congregationId" = ${congregationId} ORDER BY "id" FOR UPDATE`
    const meetings = await db.event.findMany({
      where: { ...waiting, templateId: kindId, id: { in: candidateIds } },
      select: { id: true, startDate: true },
      orderBy: { startDate: 'asc' },
    })
    await asSystemContent(db, async () => {
      for (const meeting of meetings) {
        await giveProgramme(db, kind, meeting.id, dayOf(meeting.startDate, timeZone), { congregationId, actorId: null })
      }
    })
    given += meetings.length
  }
  if (given > 0) logger.info('Meetings given their kind’s schedules', { congregationId, given })
  return given
}
