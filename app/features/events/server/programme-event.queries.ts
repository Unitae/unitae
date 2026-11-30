import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * An event of the congregation by its id; null for an unknown id or another congregation's. Every event is a programme
 * now that absences have a table of their own.
 */
export function findProgrammeEvent(db: TransactionClient, eventId: number, congregationId: number) {
  return db.event.findFirst({ where: { id: eventId, congregationId } })
}

/** Whether an event's kind counts in attendance: its events then last one day (D23). */
export async function eventKindCounts(db: TransactionClient, templateId: number | null, congregationId: number) {
  if (templateId == null) return false
  const kind = await db.eventTemplate.findFirst({
    where: { id: templateId, congregationId },
    select: { attendanceKind: true },
  })
  return kind != null && kind.attendanceKind !== 'none'
}
