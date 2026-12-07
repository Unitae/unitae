import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { congregationPeopleSteps } from './export-congregation-people.server'

describe('congregationPeopleSteps', () => {
  it('lists the archive files of people and settings in the order the export writes them', () => {
    // Builders only build closures: the database is read when an export runs, so none is needed to list them.
    const names = congregationPeopleSteps({} as TransactionClient, 1).map(step => step.name)
    expect(names).toEqual([
      'congregation',
      'settings',
      'roles',
      'role-permissions',
      'members',
      'user-accounts',
      'user-role-assignments',
      'member-role-assignments',
      'publisher-groups',
      'publisher-activities',
      'pioneer-enrolments',
      'emergency-contacts',
      'pioneer-goals',
      'speaker-congregations',
      'external-speakers',
      'our-speakers',
    ])
  })
})
