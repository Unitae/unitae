import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { boardSteps } from './export-congregation-board.server'

describe('boardSteps', () => {
  it('lists the archive files of board documents and consent in the order a restore reads them', () => {
    // The builder only builds closures: it must not touch the database until an export runs.
    const names = boardSteps({} as TransactionClient).map(step => step.name)
    expect(names).toEqual([
      'board-sections',
      'board-section-visibility-roles',
      'board-documents',
      'board-document-versions',
      'board-dynamic-document-settings',
      'consent-records',
    ])
  })
})
