import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventViewer } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { fetchProgrammeByKey, startOfCurrentMonth } from './dynamic-documents-programme.server'

const VIEWER: EventViewer = { prepares: false, memberId: null, groupIds: [], roleIds: [] }

describe('startOfCurrentMonth', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 4, 17, 12) })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is the first day of the current month, at midnight', () => {
    expect(startOfCurrentMonth()).toEqual(new Date(2026, 4, 1))
  })
})

describe('fetchProgrammeByKey', () => {
  it('returns no event when none of the template is ahead of this month', async () => {
    const db = {
      event: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as TransactionClient

    await expect(fetchProgrammeByKey(db, 7, 'midweek', false, VIEWER)).resolves.toEqual([])
  })
})
