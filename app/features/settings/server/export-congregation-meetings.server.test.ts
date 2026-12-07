import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { meetingTemplateSteps } from './export-congregation-meetings.server'

describe('meetingTemplateSteps', () => {
  it('lists the archive files of meeting templates and recurrence rules in the order a restore reads them', () => {
    // The builder only builds closures: it must not touch the database until an export runs.
    const names = meetingTemplateSteps({} as TransactionClient).map(step => step.name)
    expect(names).toEqual([
      'part-presets',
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
