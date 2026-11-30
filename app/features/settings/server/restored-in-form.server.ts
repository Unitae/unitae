import { ScheduleKind } from '~/features/events'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * A 2.30 archive says whether a link's duties are filled in the event form (D59): carried onto the congregation's own
 * duties template the archive's merged into. An older archive, or a programme template, leaves the link as it is.
 */
export async function carryInForm(
  db: TransactionClient,
  link: { eventKindId: number; inForm?: boolean },
  own: { id: number; kind: string },
  congregationId: number,
) {
  if (link.inForm === undefined || own.kind !== ScheduleKind.Duty) return
  await db.eventKindScheduleTemplate.updateMany({
    where: { eventKindId: link.eventKindId, scheduleTemplateId: own.id, congregationId },
    data: { inForm: link.inForm === true },
  })
}
