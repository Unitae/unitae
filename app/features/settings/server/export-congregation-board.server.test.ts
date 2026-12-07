import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { boardSteps } from './export-congregation-board.server'

describe('boardSteps', () => {
  it('lists the archive files of board documents and consent in the order the export writes them', () => {
    // Builders only build closures: the database is read when an export runs, so none is needed to list them.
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
