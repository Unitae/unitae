import { describe, expect, it, vi } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { currentPioneerWhere, fetchPioneers } from './dynamic-documents-roster.server'

function dbWithTimezone(timezone: string) {
  return {
    congregation: { findFirstOrThrow: vi.fn().mockResolvedValue({ timezone }) },
  } as unknown as TransactionClient
}

describe('currentPioneerWhere', () => {
  it('scopes the stints to the congregation and to active publishers', async () => {
    const where = await currentPioneerWhere(dbWithTimezone('Europe/Paris'), 7)

    expect(where).toMatchObject({
      congregationId: 7,
      member: { leftAt: null, inactiveAt: null, anonymizedAt: null },
    })
  })
})

describe('fetchPioneers', () => {
  it('lists auxiliaries before standing pioneers, then by last name before first name', async () => {
    const db = {
      congregation: { findFirstOrThrow: vi.fn().mockResolvedValue({ timezone: 'UTC' }) },
      pioneerEnrolment: {
        findMany: vi.fn().mockResolvedValue([
          { type: 'PionnierPermanant', member: { id: 1, firstname: 'Léa', lastname: 'Martin', anonymizedAt: null } },
          { type: 'PionnierAuxiliaires', member: { id: 2, firstname: 'Paul', lastname: 'Dupont', anonymizedAt: null } },
          { type: 'PionnierAuxiliaires', member: { id: 3, firstname: 'Anne', lastname: 'Zola', anonymizedAt: null } },
        ]),
      },
    } as unknown as TransactionClient

    const pioneers = await fetchPioneers(db, 7)

    expect(pioneers.map(pioneer => pioneer.id)).toEqual([2, 3, 1])
    expect(pioneers[0]).toMatchObject({ type: 'PionnierAuxiliaires', firstname: 'Paul', lastname: 'Dupont' })
  })
})
