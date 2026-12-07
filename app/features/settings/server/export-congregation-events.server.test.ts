import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { eventSteps } from './export-congregation-events.server'

describe('eventSteps', () => {
  it('lists the archive files of events, absences and schedules in the order the export writes them', () => {
    // Builders only build closures: the database is read when an export runs, so none is needed to list them.
    const names = eventSteps({} as TransactionClient, 1).map(step => step.name)
    expect(names).toEqual([
      'events',
      'event-audiences',
      'event-field-values',
      'absences',
      'attendance',
      'schedules',
      'schedule-rooms',
      'programme-part-assignments',
      'programme-part-rooms',
      'programme-part-assignment-allowed-roles',
      'programme-service-role-assignments',
      'programme-service-role-assignment-allowed-roles',
    ])
  })
})
