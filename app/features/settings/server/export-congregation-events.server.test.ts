import { describe, expect, it, vi } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { eventSteps } from './export-congregation-events.server'

describe('eventSteps', () => {
  // An event's format (null when not set) is written with the event's own columns.
  it('selects each event’s format with its other columns', async () => {
    const findMany = vi.fn(() => Promise.resolve([]))
    const steps = eventSteps({ event: { findMany } } as unknown as TransactionClient, 1)
    await steps.find(step => step.name === 'events')!.export()

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ format: true }) }),
    )
  })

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
