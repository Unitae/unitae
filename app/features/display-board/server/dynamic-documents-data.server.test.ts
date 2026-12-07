import { describe, expect, it } from 'vitest'
import type { EventViewer } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getDynamicDocumentData } from './dynamic-documents-data.server'

const VIEWER: EventViewer = { prepares: false, memberId: null, groupIds: [], roleIds: [] }

describe('getDynamicDocumentData', () => {
  it('has no data for a type it does not know, without reading the database', async () => {
    const data = await getDynamicDocumentData({} as TransactionClient, 'unknown-type', null, 7, VIEWER)

    expect(data).toBeNull()
  })

  it('has no data for an events list whose stored config does not parse', async () => {
    const data = await getDynamicDocumentData({} as TransactionClient, 'events-list', null, 7, VIEWER, {
      dynamicConfig: { broken: true },
    })

    expect(data).toBeNull()
  })
})
