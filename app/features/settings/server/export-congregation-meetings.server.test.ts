import { describe, expect, it, vi } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { meetingTemplateSteps } from './export-congregation-meetings.server'

describe('meetingTemplateSteps', () => {
  // A repetition's format (null when not set) is written with the repetition's own columns.
  it('selects each repetition’s format', async () => {
    const findMany = vi.fn(() => Promise.resolve([]))
    const steps = meetingTemplateSteps({ recurrenceRule: { findMany } } as unknown as TransactionClient)
    await steps.find(step => step.name === 'recurrence-rules')!.export()

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ format: true }) }),
    )
  })

  it('lists the archive files of meeting templates and recurrence rules in the order the export writes them', () => {
    // Builders only build closures: the database is read when an export runs, so none is needed to list them.
    const names = meetingTemplateSteps({} as TransactionClient).map(step => step.name)
    expect(names).toEqual([
      'part-presets',
      'workbooks',
      'programme-templates',
      'schedule-templates',
      'kind-schedule-templates',
      'event-kind-fields',
      'programme-template-parts',
      'schedule-template-rooms',
      'programme-template-part-rooms',
      'programme-template-part-allowed-roles',
      'programme-template-service-roles',
      'programme-template-service-role-allowed-roles',
      'recurrence-rules',
    ])
  })
})
