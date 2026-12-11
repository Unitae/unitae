// Public server-only surface of the publishers feature.

export { type BranchReport, getBranchReport } from './server/branch-report.queries'
export { getGroups } from './server/groups.server'
export * as memberAggregate from './server/member.aggregate'
export { markInactiveSince } from './server/member-inactivity.aggregate'
export { activeMemberNames, activeMembers, memberProfile } from './server/member-reads.queries'
export { getPioneerActivitySummary } from './server/pioneer-activity.queries'
export * as pioneerEnrolmentAggregate from './server/pioneer-enrolment.aggregate'
export {
  getEnrolmentsForMember,
  getEnrolmentsForServiceYear,
  getMonthEnrolment,
  listOngoingEnrolleesOfType,
  resolveEnrolmentMonthlyGoal,
} from './server/pioneer-enrolment.queries'
export {
  endOngoingEnrolmentsOfType,
  endPioneerEnrolment,
  enrolPioneer,
  removePioneerEnrolment,
  updatePioneerEnrolment,
} from './server/pioneer-enrolment.workflow'
export { backfillCongregationEnrolments } from './server/pioneer-enrolment-backfill.server'
export { listPioneerGoalsForYear, type PioneerGoalRow, resolvePioneerGoal } from './server/pioneer-goals.queries'
export { getPublishers } from './server/publishers.server'
export { savePioneerGoals } from './server/save-pioneer-goals.server'
export { setPioneerGoal } from './server/set-pioneer-goal.server'
