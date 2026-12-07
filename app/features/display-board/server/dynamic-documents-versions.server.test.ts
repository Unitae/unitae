import { describe, expect, it } from 'vitest'
import type { EventViewer } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getContentVersion } from './dynamic-documents-versions.server'

const VIEWER: EventViewer = { prepares: false, memberId: null, groupIds: [], roleIds: [] }

describe('getContentVersion', () => {
  it('has no version for a week agenda whose stored config does not parse', async () => {
    const version = await getContentVersion({} as TransactionClient, 'week', null, 7, VIEWER, { not: 'a config' })

    expect(version).toBeNull()
  })
})
