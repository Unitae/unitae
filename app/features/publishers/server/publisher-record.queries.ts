import { type ReportStatus, reportStatus } from '~/features/publishers/model/member-signals'
import {
  ENROLMENT_MODES,
  enrolmentMonthOptions,
  enrolmentTypeOf,
  enrolmentYears,
} from '~/features/publishers/model/pioneer-enrolment-form'
import { serviceYearMonths, toServiceYear } from '~/features/publishers/model/pioneer-pace'
import type { EnrolmentOptions } from '~/features/publishers/model/publisher-record.type'
import { getBoolSetting } from '~/shared/domain/settings.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { CongregationSettingKey } from '~/shared/types/congregation-setting-key'
import { PublisherType } from '~/shared/types/publisher-type'
import { reportsExpectedFrom } from '../model/expected-reports'
import { type CalendarMonth, monthOfInactivity } from '../model/inactive-month'

import { listAuxiliaryRates, listPioneerGoalsForYear } from './pioneer-goals.queries'

const PERSON_NAME = { select: { id: true, firstname: true, lastname: true } } as const

export interface PersonName {
  id: number
  firstname: string
  lastname: string
}

/** What the publisher record shows about the person, whatever the reader's other rights. */
export interface PublisherRecord {
  id: number
  firstname: string
  lastname: string
  isMale: boolean | null
  birthDate: Date | null
  baptismDate: Date | null
  arrivedAt: Date | null
  lastPastoralVisitAt: Date | null
  phone: string
  email: string
  address: string
  isAnointed: boolean
  isHelder: boolean
  isServant: boolean
  isPublisher: boolean
  leftAt: Date | null
  inactiveAt: Date | null
  /** The month they became inactive, read on the server as the S-1 reads it; null when active. */
  inactiveSince: CalendarMonth | null
  group: { id: number; name: string; responsible: PersonName; deputy: PersonName | null } | null
  /** Their login, for those who manage publishers; null for everyone else, and for someone without one. */
  login: { email: string } | null
}

/**
 * The publisher record's person, by name of every column it reads: reports, emergency flags and enrolments each have
 * their own read behind their own right, so none of them travels with the record. The group's leaders come by name
 * only. Null when nobody by that id belongs to the congregation.
 */
export async function getPublisherRecord(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  { withLogin }: { withLogin: boolean },
): Promise<PublisherRecord | null> {
  const row = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: {
      id: true,
      firstname: true,
      lastname: true,
      isMale: true,
      birthDate: true,
      baptismDate: true,
      arrivedAt: true,
      lastPastoralVisitAt: true,
      phone: true,
      email: true,
      address: true,
      isAnointed: true,
      isHelder: true,
      isServant: true,
      isPublisher: true,
      leftAt: true,
      inactiveAt: true,
      publisherGroup: { select: { id: true, name: true, responsible: PERSON_NAME, deputy: PERSON_NAME } },
      account: withLogin ? { select: { email: true } } : false,
    },
  })
  if (row == null) return null

  const { publisherGroup, account, ...person } = row
  return {
    ...person,
    inactiveSince: person.inactiveAt ? monthOfInactivity(person.inactiveAt) : null,
    group: publisherGroup ?? null,
    login: account ?? null,
  }
}

/**
 * What the record's enrolment dialogs offer: this month and the next, each with the congregation's auxiliary rate for
 * its own service year (the two can straddle September), the year's rate for every service, the years from the
 * publisher's baptism to two years ahead (`enrolmentYears`), and whether the congregation uses permanent auxiliary
 * pioneers. `now` is read on the congregation's calendar.
 */
export async function getEnrolmentOptions(
  db: TransactionClient,
  congregationId: number,
  now: Date,
  publisherId: number,
): Promise<EnrolmentOptions> {
  const months = enrolmentMonthOptions(now)
  const current = toServiceYear(now.getMonth(), now.getFullYear())
  const serviceYears = [...new Set([current, ...months.map(option => toServiceYear(option.month, option.year))])]
  // One query at a time: the transaction client runs one query at a time.
  const goals = new Map<number, Awaited<ReturnType<typeof listPioneerGoalsForYear>>>()
  for (const year of serviceYears) goals.set(year, await listPioneerGoalsForYear(db, year))
  const rate = (serviceYear: number, type: PublisherType) =>
    goals.get(serviceYear)?.find(goal => goal.type === type)?.effectiveRate ?? 0
  const member = await db.member.findFirst({
    where: { id: publisherId, congregationId },
    select: { baptismDate: true },
  })
  const auxiliaryRates = await listAuxiliaryRates(db)
  const permanentAuxiliary = await getBoolSetting(
    db,
    CongregationSettingKey.PermanentAuxiliaryPioneerProfileActivated,
    congregationId,
  )

  return {
    months: months.map(option => ({
      ...option,
      auxiliaryGoal: rate(toServiceYear(option.month, option.year), PublisherType.PionnierAuxiliaires),
    })),
    years: enrolmentYears(now, member?.baptismDate ?? null),
    rates: Object.fromEntries(ENROLMENT_MODES.map(mode => [mode, rate(current, enrolmentTypeOf(mode))])) as Record<
      (typeof ENROLMENT_MODES)[number],
      number
    >,
    auxiliaryRates,
    hidePermanentAuxiliary: !permanentAuxiliary,
  }
}

export interface RecordReportMonth {
  month: number
  year: number
  status: ReportStatus
  id: number | null
}

/**
 * The person's reports over a service year, month by month, as the group page reads them: filed, filed without
 * preaching, missing, or not expected (before they were added, or not over yet). The latest report counts when a month
 * was filed twice. `today` is read on the congregation's calendar.
 */
export async function getRecordReportMonths(
  db: TransactionClient,
  memberId: number,
  congregationId: number,
  { serviceYear, today, timeZone }: { serviceYear: number; today: Date; timeZone: string },
): Promise<RecordReportMonth[]> {
  const months = serviceYearMonths(serviceYear)
  // One query at a time: the transaction client runs one query at a time.
  const member = await db.member.findFirst({
    where: { id: memberId, congregationId },
    select: { createdAt: true, publisherSince: true },
  })
  const reports = await db.publisherActivity.findMany({
    where: { publisherId: memberId, congregationId, OR: months.map(({ month, year }) => ({ month, year })) },
    select: { id: true, month: true, year: true, isPublisher: true },
    orderBy: { id: 'desc' },
  })
  const expectedFrom = member
    ? reportsExpectedFrom(member, timeZone)
    : { month: today.getMonth(), year: today.getFullYear() }
  const current = today.getFullYear() * 12 + today.getMonth()

  return months.map(({ month, year }) => {
    const report = reports.find(each => each.month === month && each.year === year)
    // A month still running, or to come, is not due yet; a report already filed for it still shows.
    const due = year * 12 + month < current
    const status = report || due ? reportStatus(report, { month, year }, expectedFrom) : 'not-expected'
    return { month, year, status, id: report?.id ?? null }
  })
}
