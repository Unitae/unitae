import { MAX_KIND_DAYS, MAX_WEEKLY_KIND_DAYS } from '~/features/events/model/event-days'
import { isSystemTemplate } from '~/features/events/model/event-template.type'
import { lockTemplates } from '~/features/events/server/give-programme.server'
import { kindComesBack } from '~/features/events/server/kind-habit.queries'
import { AuditAction, auditInTransaction } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'

/** The most days a kind may last by default. */
export { MAX_KIND_DAYS, MAX_WEEKLY_KIND_DAYS } from '~/features/events/model/event-days'

/** A kind's length (D14, D59): a moment in the day, or whole days, this many by default. */
export interface KindDuration {
  wholeDays: boolean
  durationDays: number
}

/**
 * Why a length is refused: several days on a kind counted in attendance (D23), out of range, more than a week on a kind
 * coming back every week, or a built-in kind.
 */
export type KindDurationRefusal = 'counted' | 'days' | 'week' | 'system'

/**
 * Sets an event kind's length (spec D14, D23, D59): a moment in the day, which is one day, or whole days. A kind
 * counted in attendance never lasts several days: it is set « Non comptée » first. A kind with a repetition in force or
 * to come lasts 7 days at most, its row locked as a new repetition's is. Logged when it changes; null for a kind of another congregation.
 * Events already created keep their dates (D53).
 */
export async function setKindDuration(
  db: TransactionClient,
  kindId: number,
  duration: KindDuration,
  { congregationId, actorId, today }: { congregationId: number; actorId: number; today: string },
): Promise<{ ok: true } | { ok: false; reason: KindDurationRefusal } | null> {
  await lockTemplates(db, [kindId], congregationId)
  const kind = await db.eventTemplate.findFirst({
    where: { id: kindId, congregationId },
    select: { key: true, wholeDays: true, durationDays: true, attendanceKind: true },
  })
  if (kind == null) return null
  const to: KindDuration = duration.wholeDays
    ? { wholeDays: true, durationDays: duration.durationDays }
    : { wholeDays: false, durationDays: 1 }
  if (to.wholeDays === kind.wholeDays && to.durationDays === kind.durationDays) return { ok: true }
  if (isSystemTemplate(kind.key)) return { ok: false, reason: 'system' }
  if (!Number.isInteger(to.durationDays) || to.durationDays < 1 || to.durationDays > MAX_KIND_DAYS) {
    return { ok: false, reason: 'days' }
  }
  if (to.durationDays > MAX_WEEKLY_KIND_DAYS && (await kindComesBack(db, kindId, { congregationId, today }))) {
    return { ok: false, reason: 'week' }
  }
  if (to.durationDays > 1 && kind.attendanceKind !== 'none') return { ok: false, reason: 'counted' }
  await db.eventTemplate.update({ where: { id_congregationId: { id: kindId, congregationId } }, data: to })
  await auditInTransaction(db, {
    action: AuditAction.TemplateUpdated,
    congregationId,
    actorId,
    entityType: 'EventTemplate',
    entityId: kindId,
    metadata: { duration: { from: { wholeDays: kind.wholeDays, durationDays: kind.durationDays }, to } },
  })
  return { ok: true }
}
