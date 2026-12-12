import * as m from '~/i18n/paraglide/messages'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MemberId } from '~/shared/types/branded'
import { formatEventDate } from '~/shared/utils/event-time'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { zonedNow } from '~/shared/utils/zoned-now'
import {
  addMonths,
  type CalendarMonth,
  compareMonths,
  earliestInactiveAfter,
  INACTIVITY_MONTHS,
  type InactiveMonthRefusal,
  inactiveMonthRefusal,
  inactiveSinceDate,
  type LifeDates,
  monthOfDay,
  monthOfInactivity,
} from '../model/inactive-month'
import { GROUP_LISTING_SELECT, touchGroupsOnListingChange } from './group-listing.server'
import * as memberAggregate from './member.aggregate'

// Inactivity's own Member write, apart from member.aggregate.ts.

const REFUSAL: Record<InactiveMonthRefusal, (dates: LifeDates) => string> = {
  invalid: () => m.publishers_form_error_date(),
  future: () => m.publishers_inactive_error_future(),
  'too-soon-after-baptism': ({ baptismDate }) => {
    const baptism = baptismDate ? monthOfDay(baptismDate) : null
    return baptism
      ? m.publishers_inactive_error_baptism({
          month: monthLabel(baptism),
          earliest: monthLabel(earliestInactiveAfter(baptism)),
        })
      : m.publishers_form_error_date()
  },
  'before-birth': () => m.publishers_inactive_error_before_birth(),
}

/** `2026-03` for March 2026: how the audit trail records a month. */
function monthKey({ year, month }: CalendarMonth): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

function monthLabel({ year, month }: CalendarMonth): string {
  return formatEventDate(new Date(Date.UTC(year, month, 15, 12)), 'UTC', undefined, { month: 'long', year: 'numeric' })
}

/** The latest month from `from` on in which a report says the person preached, if any. */
function latestPreachingFrom(db: TransactionClient, memberId: number, congregationId: number, from: CalendarMonth) {
  return db.publisherActivity.findFirst({
    where: {
      publisherId: memberId,
      congregationId,
      isPublisher: true,
      OR: [{ year: { gt: from.year } }, { year: from.year, month: { gte: from.month } }],
    },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
    select: { year: true, month: true },
  })
}

/**
 * Marks a publisher inactive from `since`, a month up to `current` (the congregation's), or corrects the month of
 * someone already inactive; a correction to the month they already have changes nothing. Refused before anything is
 * written, with a message saying why: someone who left, was anonymised or is not a publisher, a month still to come,
 * one less than seven months after their baptism or before their birth, and one less than seven months after a report
 * saying they preached: inactivity means six months in a row without preaching (INACTIVITY_MONTHS), recorded here
 * without the reports. The automatic rule (evaluateInactiveStatus) keeps marking it from the reports on its own.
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

  // Inactive from `since`, they did not preach in the six months before it, nor since.
  const preached = await latestPreachingFrom(db, memberId, congregationId, addMonths(since, -INACTIVITY_MONTHS))
  if (preached) {
    throw new ConflictError(
      m.publishers_inactive_error_preached({
        name: formatPersonName(before),
        month: monthLabel(preached),
        earliest: monthLabel(earliestInactiveAfter(preached)),
      }),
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

/**
 * Reviews the inactivity of someone inactive from `inactiveAt` after a report saying they preached in `reported`,
 * entered late or corrected. Inactivity means six months in a row without preaching: a report older than the six
 * months before it changes nothing; any other moves it to the 7th month after their latest report where they
 * preached, or lifts it when that month is still to come in the congregation (a report for a recent month, as when
 * they preach again).
 */
export async function reviewInactivityAfterPreaching(
  db: TransactionClient,
  memberId: MemberId,
  congregationId: number,
  actorId: number,
  inactiveAt: Date,
  reported: CalendarMonth,
  trigger: string,
): Promise<void> {
  const inactive = monthOfInactivity(inactiveAt)
  const sixBefore = addMonths(inactive, -INACTIVITY_MONTHS)
  if (compareMonths(reported, sixBefore) < 0) return
  const latest = await latestPreachingFrom(db, memberId, congregationId, sixBefore)
  if (!latest) return

  const from = earliestInactiveAfter(latest)
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  const now = zonedNow(timezone)
  if (compareMonths(from, { year: now.getFullYear(), month: now.getMonth() }) > 0) {
    await memberAggregate.setLifecycle(db, memberId, congregationId, actorId, 'active', trigger)
    return
  }
  if (compareMonths(from, inactive) === 0) return

  await db.member.update({
    // biome-ignore lint/style/useNamingConvention: Prisma compound-key naming
    where: { id_congregationId: { id: memberId, congregationId } },
    data: { inactiveAt: inactiveSinceDate(from) },
  })
  audit({
    action: AuditAction.PublisherInactiveMonthChanged,
    congregationId,
    actorId,
    entityType: 'Member',
    entityId: memberId,
    metadata: { from: monthKey(inactive), since: monthKey(from), trigger },
  })
}
