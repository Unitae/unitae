import {
  type EventViewer,
  findUpcomingAbsencesForMember,
  findUpcomingAssignmentsForMember,
} from '~/features/events/index.server'
import { toRecordEnrolments } from '~/features/publishers/model/publisher-record'
import type { PublisherRecordRights } from '~/features/publishers/model/publisher-record-access'
import { withAbsences } from '~/features/publishers/model/record-engagements'
import { getEmergencyInfoForMember } from '~/features/publishers/server/emergency.queries'
import { listTheocraticYearsWithActivity } from '~/features/publishers/server/list-theocratic-years-with-activity.server'
import { getPioneerActivityForMember } from '~/features/publishers/server/pioneer-activity.queries'
import { getEnrolmentsForMember } from '~/features/publishers/server/pioneer-enrolment.queries'
import { getEnrolmentOptions, getRecordReportMonths } from '~/features/publishers/server/publisher-record.queries'
import { findActiveAttributionsForPublisher } from '~/features/territories/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { CongregationId, MemberId } from '~/shared/types/branded'
import { dayStartIn } from '~/shared/utils/date.server'

const skip = <T>(value: T) => Promise.resolve(value)

export interface BlockScope {
  publisherId: MemberId
  congregationId: number
  pioneerYear: number
  serviceYear: number
  timeZone: string
  /** The reader sees the activity of someone who files reports: their year's reports are read. */
  withReports: boolean
  /** Now on the congregation's calendar, for months and service years. */
  now: Date
  /** The real instant, for what is still to come. */
  clock: Date
  /** The reader, for the assignments of events they may see. */
  viewer: EventViewer
}

/** Each of the record's blocks, read only when the reader may see it, and handed over without what they may not. */
export async function loadRecordBlocks(db: TransactionClient, rights: PublisherRecordRights, scope: BlockScope) {
  const { publisherId, congregationId, pioneerYear, serviceYear, timeZone, now, clock } = scope
  const congregation = congregationId as CongregationId
  // One query at a time: the transaction client runs one query at a time.
  const activity = rights.canViewActivity
    ? await getPioneerActivityForMember(db, publisherId, congregationId, pioneerYear, now)
    : await skip(null)
  const enrolments = rights.canSeeEnrolments
    ? await getEnrolmentsForMember(db, publisherId, congregationId)
    : await skip([])
  const enrolmentOptions = rights.canManageEnrolments
    ? await getEnrolmentOptions(db, congregationId, now, publisherId)
    : await skip(null)
  const attributions = rights.canViewAttributions
    ? await findActiveAttributionsForPublisher(db, publisherId, congregationId)
    : await skip([])
  const assignments = rights.canViewPrograms
    ? await findUpcomingAssignmentsForMember(db, publisherId, congregation, scope.viewer, clock)
    : await skip(null)
  const absences = rights.canViewAbsences
    ? await findUpcomingAbsencesForMember(db, publisherId, congregation, clock)
    : await skip(null)
  const s21Years = rights.canDownloadS21
    ? await listTheocraticYearsWithActivity(db, congregationId, { publisherId })
    : await skip([])
  const emergency = rights.canViewEmergency
    ? await getEmergencyInfoForMember(db, publisherId, congregation)
    : await skip(null)
  const reportMonths = scope.withReports
    ? await getRecordReportMonths(db, publisherId, congregationId, { serviceYear, today: now, timeZone })
    : await skip([])

  return {
    activity,
    reportMonths,
    enrolments: toRecordEnrolments(enrolments, { month: now.getMonth(), year: now.getFullYear() }),
    enrolmentOptions,
    // The territory's own row stays behind: its notes are the territory managers'.
    territories: attributions.map(attribution => ({
      id: attribution.id,
      territoryId: attribution.territoryId,
      number: attribution.territory.number,
      type: attribution.territory.type,
      startDate: dayStartIn(attribution.startDate, timeZone),
      lateDate: dayStartIn(attribution.lateDate, timeZone),
      pausedAt: attribution.pausedAt,
    })),
    assignments: assignments && withAbsences(assignments, absences),
    absences,
    s21Years,
    emergency: emergency && {
      dpaCardUpToDate: emergency.dpaCardUpToDate,
      survivalBackpackReady: emergency.survivalBackpackReady,
      emergencyContacts: emergency.emergencyContacts,
    },
  }
}
