import { manifest } from '~/features/notifications'
import { programmeAssignmentAssigned, programmeAssignmentUnassigned } from './programme-assignment-notifications.server'
import { programmeAssignmentsCancelled } from './programme-cancelled-notification.server'
import { programmeAssignmentMoved } from './programme-moved-notification.server'
import { programmeAssignmentReminder, programmeGroupDutyReminder } from './reminder-notifications.server'

export {
  ASSIGNMENT_DELAY_MINUTES,
  type AssignmentChangeType,
  PROGRAMME_ASSIGNMENT_TYPE,
} from './programme-assignment-type'
export { type CancelledNotice, readCancelledPayload } from './programme-cancelled-notification.server'
export { type MovedAssignment, readMovedPayload } from './programme-moved-notification.server'

// `manifest` erases the payload generic so the central registry can iterate
// definitions without narrowing to a union. See defineNotificationType docs.
export const eventsNotifications = manifest(
  programmeAssignmentAssigned,
  programmeAssignmentUnassigned,
  programmeAssignmentMoved,
  programmeAssignmentsCancelled,
  programmeAssignmentReminder,
  programmeGroupDutyReminder,
)
