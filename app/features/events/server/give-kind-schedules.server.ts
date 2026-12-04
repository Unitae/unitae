import type { Prisma } from '~/database/generated/client'
import { EventOrigin } from '~/features/events/model/event-origin.type'
import {
  kindTemplate,
  lockTemplates,
  TEMPLATE_INCLUDE,
  writeKindSchedules,
} from '~/features/events/server/give-programme.server'
import { giveRuleAssignees } from '~/features/events/server/rule-values.server'
import { asSystemContent } from '~/features/events/server/system-content.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { startOfDay } from '~/shared/utils/calendar-day'

const logger = createLogger('give-kind-schedules')

type GivingContext = { congregationId: number; timeZone: string; today: string }

/**
 * A meeting still waiting for its kind's schedules: one the job made with no author, never given them
 * (`schedulesGivenAt`, so one whose schedules were removed on purpose is never refilled), nothing a person changed
 * (`contentChangedAt`), no counts, holding no schedule, from today on. One changed on its own (`changedOnce`, D21) is
 * given them too: its day or hours moved, it is still the job's empty meeting (D71 « existing job-made empty
 * meetings »), and giving them as the system changes neither.
 */
function waitingFor({ congregationId, timeZone, today }: GivingContext) {
  return {
    congregationId,
    origin: EventOrigin.Job,
    createdById: null,
    schedulesGivenAt: null,
    contentChangedAt: null,
    attendance: { is: null },
    schedules: { none: {} },
    startDate: { gte: startOfDay(today, timeZone) },
  } satisfies Prisma.EventWhereInput
}

/** The kinds holding a meeting waiting for its schedules, in id order: the job locks them with the kinds it extends. */
export async function waitingKindIds(db: TransactionClient, ctx: GivingContext): Promise<number[]> {
  const rows = await db.event.findMany({
    where: { ...waitingFor(ctx), templateId: { not: null } },
    distinct: ['templateId'],
    select: { templateId: true },
    orderBy: { templateId: 'asc' },
  })
  return rows.flatMap(event => (event.templateId == null ? [] : [event.templateId]))
}

/**
 * The recurring-events job's meetings receive their kind's schedules (D65), those it made before this step too (D71),
 * as the system (asSystemContent): the giving leaves them unmarked, so one untouched still moves and goes with its kind
 * (spec §5.1a). Run by the job after it creates its meetings, in the same transaction; which meetings, waitingFor says.
 * A kind with nothing to give leaves its meetings bare, `schedulesGivenAt` unset, so they receive its schedules once it
 * has some.
 *
 * Each kind's row is locked before it is read (the job took them all already, in id order with the kinds it extends),
 * then its meetings, read again under their lock: one a person gave a schedule or changed meanwhile is left alone.
 * Returns how many meetings received them, and the schedules published as they were given.
 */
export async function giveKindSchedules(
  db: TransactionClient,
  ctx: GivingContext,
): Promise<{ given: number; published: number[] }> {
  const { congregationId } = ctx
  const waiting = waitingFor(ctx)
  let given = 0
  const published: number[] = []
  for (const kindId of await waitingKindIds(db, ctx)) {
    await lockTemplates(db, [kindId], congregationId)
    const loaded = await db.eventTemplate.findFirst({
      where: { id: kindId, congregationId },
      include: TEMPLATE_INCLUDE,
    })
    if (loaded == null) continue
    const kind = kindTemplate(loaded)
    if (kind.parts.length === 0 && kind.serviceParts.length === 0) continue
    const candidates = await db.event.findMany({ where: { ...waiting, templateId: kindId }, select: { id: true } })
    const candidateIds = candidates.map(event => event.id)
    await db.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ANY(${candidateIds}) AND "congregationId" = ${congregationId} ORDER BY "id" FOR UPDATE`
    const meetings = await db.event.findMany({
      where: { ...waiting, templateId: kindId, id: { in: candidateIds } },
      select: { id: true },
      orderBy: { startDate: 'asc' },
    })
    await asSystemContent(db, async () => {
      for (const meeting of meetings) {
        await writeKindSchedules(db, kind, meeting.id, congregationId)
        // Its repetition's people in its in-form duties, a schedule they fill entirely published (D55, D68, D72).
        published.push(...(await giveRuleAssignees(db, meeting.id, congregationId)))
      }
    })
    given += meetings.length
  }
  if (given > 0) logger.info('Meetings given their kind’s schedules', { congregationId, given })
  return { given, published }
}
