import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MemberId } from '~/shared/types/branded'
import { formatEventDate } from '~/shared/utils/event-time'
import { formatPersonName } from '~/shared/utils/format-person-name'
import {
  type CalendarMonth,
  type InactiveMonthRefusal,
  inactiveMonthRefusal,
  inactiveSinceDate,
  type LifeDates,
  monthOfDay,
  monthOfInactivity,
} from '../model/inactive-month'
import { GROUP_LISTING_SELECT, touchGroupsOnListingChange } from './group-listing.server'

// Inactivity's own Member write, apart from member.aggregate.ts.

const REFUSAL: Record<InactiveMonthRefusal, (dates: LifeDates) => string> = {
  invalid: () => m.publishers_form_error_date(),
  future: () => m.publishers_inactive_error_future(),
  'not-after-baptism': ({ baptismDate }) =>
    m.publishers_inactive_error_baptism({ month: baptismDate ? monthLabel(monthOfDay(baptismDate)) : '' }),
  'before-birth': () => m.publishers_inactive_error_before_birth(),
}

/** `2026-03` for March 2026: how the audit trail records a month. */
function monthKey({ year, month }: CalendarMonth): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

function monthLabel({ year, month }: CalendarMonth): string {
  return formatEventDate(new Date(Date.UTC(year, month, 15, 12)), 'UTC', undefined, { month: 'long', year: 'numeric' })
}

/**
 * Marks a publisher inactive from `since`, a month up to `current` (the congregation's), or corrects the month of
 * someone already inactive; a correction to the month they already have changes nothing. Refused before anything is
 * written, with a message saying why: someone who left, was anonymised or is not a publisher, a month still to come,
 * one not after their baptism or before their birth, and one at or before a report saying they preached, since they
 * cannot have been inactive then. The automatic rule (evaluateInactiveStatus) keeps marking and clearing inactivity
 * from the reports on its own.
 */
export async function markInactiveSince(
  db: TransactionClient,
  memberId: MemberId,
  congregationId: number,
  actorId: number,
  since: CalendarMonth,
  current: CalendarMonth,
): Promise<void> {
  const before = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: { ...GROUP_LISTING_SELECT, birthDate: true, baptismDate: true },
  })
  if (!before) throw new NotFoundError('Member')
  if (before.leftAt != null || before.anonymizedAt != null || !before.isPublisher) {
    throw new ConflictError(m.publishers_inactive_error_not_publisher())
  }
  const was = before.inactiveAt ? monthOfInactivity(before.inactiveAt) : null
  if (was && was.year === since.year && was.month === since.month) return
  const refused = inactiveMonthRefusal(since, current, before)
  if (refused) throw new ValidationError('since', REFUSAL[refused](before))

  const preached = await db.publisherActivity.findFirst({
    where: {
      publisherId: memberId,
      congregationId,
      isPublisher: true,
      OR: [{ year: { gt: since.year } }, { year: since.year, month: { gte: since.month } }],
    },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    select: { year: true, month: true },
  })
  if (preached) {
    throw new ConflictError(
      m.publishers_inactive_error_preached({ name: formatPersonName(before), month: monthLabel(preached) }),
    )
  }

  const after = await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: { inactiveAt: inactiveSinceDate(since) },
  })
  await touchGroupsOnListingChange(db, congregationId, memberId, before, after)

  audit({
    action: was ? AuditAction.PublisherInactiveMonthChanged : AuditAction.PublisherInactivated,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: memberId,
    metadata: was ? { from: monthKey(was), since: monthKey(since) } : { trigger: 'manual', since: monthKey(since) },
  })
}
