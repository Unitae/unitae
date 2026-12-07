import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { territorySteps } from './export-congregation-territories.server'

describe('territorySteps', () => {
  it('lists the archive files of territories and buildings in the order a restore reads them', () => {
    // The builder only builds closures: it must not touch the database until an export runs.
    const names = territorySteps({} as TransactionClient).map(step => step.name)
    expect(names).toEqual([
      'territories',
      'territory-kinds',
      'territory-kind-allowed-roles',
      'territory-card-overlays',
      'territory-perimeter',
      'buildings',
      'building-entrances',
      'building-accesses',
      'building-residential-data',
      'territory-entrance-links',
      'building-entrance-links',
      'attributions',
    ])
  })
})
