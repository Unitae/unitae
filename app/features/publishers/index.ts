// Public client-safe surface of the publishers feature.

export { type ActivityMonth, formatActivityMonth, reportWindow } from './model/activity-months'
export { canEnterPublishersArea } from './model/area-access'
export { reportsExpectedFrom } from './model/expected-reports'
export { canRecordAnyActivity } from './model/group-activity-access'

export { PERSON_KINDS, type PersonKind } from './model/person-kind'

export {
  coversMonth,
  type EnrolmentPeriod,
  enrolledMonthsInServiceYear,
  isOngoing,
  isSingleMonth,
  resolveEnrolmentGoal,
  standingTypeFromEnrolments,
} from './model/pioneer-enrolment'
export {
  isEditableServiceYear,
  type PioneerPace,
  type ReportingStatus,
  type RiskBucket,
  serviceYearMonths,
  toServiceYear,
} from './model/pioneer-pace'
export type {
  PioneerActivity,
  PioneerActivitySummary,
  PioneerActivityTotals,
  PioneerAnnualRow,
  PioneerAuxiliaryRow,
} from './model/pioneer-roster.type'
export { type PioneerEnrolmentInput, pioneerEnrolmentSchema } from './schemas/pioneer-enrolment.schema'
export { calendarDay, hasBaptismDate } from './schemas/publisher.schema'
export { PersonKindField } from './ui/PersonKindField'
