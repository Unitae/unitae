import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { congregationPeopleSteps } from './export-congregation-people.server'

describe('congregationPeopleSteps', () => {
  it('lists the archive files of people and settings in the order a restore reads them', () => {
    // The builder only builds closures: it must not touch the database until an export runs.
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
