import { describe, expect, it } from 'vitest'
import { remindTomorrowsAssignments } from '~/features/events/server/assignment-reminders.server'
import { remindTerritoriesDue } from '~/features/territories/server/territory-reminders.server'
import { REMINDER_SWEEPS } from './reminder-sweeps.server'

// The worker runs these and nothing else: a reminder dropped from the list would stop with every job green.
describe('REMINDER_SWEEPS', () => {
  it('runs the assignments’ and the territories’ reminders', () => {
    expect(REMINDER_SWEEPS.map(sweep => [sweep.name, sweep.run])).toEqual([
      ['assignments', remindTomorrowsAssignments],
      ['territories', remindTerritoriesDue],
    ])
  })
})
