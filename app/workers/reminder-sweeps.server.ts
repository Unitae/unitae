import { ASSIGNMENT_SWEEP, type ReminderSweep } from '~/features/events/jobs/handle-reminders-work.server'
import { remindTerritoriesDue } from '~/features/territories/server/territory-reminders.server'

/**
 * Every kind of reminder the hourly job writes, each congregation in its own zone: the evening's assignments and group
 * duties, the morning's territories due. A sweep left out of this list is never run, so the list is tested.
 */
export const REMINDER_SWEEPS: readonly ReminderSweep[] = [
  ASSIGNMENT_SWEEP,
  { name: 'territories', run: remindTerritoriesDue },
]
