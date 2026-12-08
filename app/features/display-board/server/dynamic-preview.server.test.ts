import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { previewForForm } from './dynamic-preview.server'

const readDocument = vi.fn()

vi.mock('~/features/display-board/server/dynamic-documents.server', () => ({
  getDynamicDocumentData: (...args: unknown[]) => readDocument(...args),
}))
vi.mock('~/features/display-board/server/programme-schedules.server', () => ({
  withServiceSchedules: async (_db: unknown, data: unknown) => data,
}))

const CONGREGATION = 7
const saved = { dynamicType: DynamicType.Table, dynamicRef: null, showServices: false, id: 12, congregationId: 7 }

// A database that answers as the scoped query would: only the document of the given congregation and id is found.
function fakeDb(row: (typeof saved & { id?: number; congregationId?: number }) | null) {
  return {
    boardDynamicDocumentSettings: {
      findFirst: async ({ where }: { where: { id?: number; congregationId?: number } }) =>
        row != null && where.congregationId === row.congregationId && where.id === (row.id ?? where.id) ? row : null,
    },
  } as unknown as TransactionClient
}

const TABLE_CHOICE = JSON.stringify({
  kindId: 3,
  scheduleTemplateId: 5,
  orientation: 'duties',
  rowLabel: 'week',
  range: 'next-12-weeks',
  text: '',
})

describe('previewForForm', () => {
  beforeEach(() => {
    readDocument.mockReset()
    readDocument.mockImplementation(async (_db, type: string) => ({ type, events: [] }))
  })

  it('reads the unsaved choice of a document not added yet, for its type', async () => {
    const result = await previewForForm(fakeDb(null), CONGREGATION, {
      documentId: null,
      type: DynamicType.Table,
      ref: null,
      dynamicConfig: TABLE_CHOICE,
    })

    expect(result).toEqual({ ok: true, data: { type: DynamicType.Table, events: [] } })
    expect(readDocument).toHaveBeenCalledWith(
      expect.anything(),
      DynamicType.Table,
      null,
      CONGREGATION,
      expect.anything(),
      expect.objectContaining({ dynamicConfig: expect.objectContaining({ kindId: 3, scheduleTemplateId: 5 }) }),
    )
  })

  it('reads a saved document through its own type, not the one the form posts', async () => {
    const result = await previewForForm(fakeDb(saved), CONGREGATION, {
      documentId: 12,
      type: DynamicType.Week,
      ref: null,
      dynamicConfig: TABLE_CHOICE,
    })

    expect(result.ok).toBe(true)
    expect(readDocument.mock.calls[0][1]).toBe(DynamicType.Table)
  })

  it('refuses a saved document of another congregation, even when its id is known', async () => {
    expect(
      await previewForForm(fakeDb({ ...saved, congregationId: 99 }), CONGREGATION, {
        documentId: 12,
        type: DynamicType.Table,
        ref: null,
        dynamicConfig: TABLE_CHOICE,
      }),
    ).toEqual({ ok: false, reason: 'unknown-document' })
    expect(readDocument).not.toHaveBeenCalled()
  })

  it('reads nothing when the document is not this congregation’s or its type is unknown', async () => {
    expect(
      await previewForForm(fakeDb(null), CONGREGATION, {
        documentId: 99,
        type: '',
        ref: null,
        dynamicConfig: TABLE_CHOICE,
      }),
    ).toEqual({ ok: false, reason: 'unknown-document' })
    expect(
      await previewForForm(fakeDb(null), CONGREGATION, {
        documentId: null,
        type: 'nope',
        ref: null,
        dynamicConfig: '',
      }),
    ).toEqual({ ok: false, reason: 'unknown-document' })
    expect(readDocument).not.toHaveBeenCalled()
  })

  it('says what is missing, and reads nothing, while the form has no type chosen', async () => {
    expect(
      await previewForForm(fakeDb(null), CONGREGATION, {
        documentId: null,
        type: DynamicType.Table,
        ref: null,
        dynamicConfig: '',
      }),
    ).toEqual({ ok: false, reason: 'nothing-chosen' })
    expect(readDocument).not.toHaveBeenCalled()
  })

  it('refuses a choice the save would refuse, rather than previewing it', async () => {
    expect(
      await previewForForm(fakeDb(null), CONGREGATION, {
        documentId: null,
        type: DynamicType.Table,
        ref: null,
        dynamicConfig: '{}',
      }),
    ).toEqual({ ok: false, reason: 'unreadable' })
    expect(readDocument).not.toHaveBeenCalled()
  })
})
