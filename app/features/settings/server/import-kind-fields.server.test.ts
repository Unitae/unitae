import { beforeEach, describe, expect, it, vi } from 'vitest'

// A restore's kind questions and event answers (archive 2.27; spec D15, D60): re-pointed through the restored kinds,
// events and members, matched to a kind's own question of the same name and sort.

const files = vi.hoisted(() => ({ content: {} as Record<string, unknown[]> }))
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (_zip: unknown, name: string) => files.content[name] ?? [] }))

const { importKindFields, importEventFieldValues } = await import('./import-kind-fields.server')
const { EntityIdMap } = await import('./data-transfer.type')

const created: unknown[] = []
const upserted: unknown[] = []
const db = {
  eventKindField: {
    findMany: vi.fn(() => Promise.resolve([{ id: 50, eventKindId: 300, name: 'Lieu', type: 'text' }])),
    create: vi.fn(({ data }: { data: unknown }) => {
      created.push(data)
      return Promise.resolve({ id: 60 + created.length })
    }),
  },
  eventFieldValue: {
    upsert: vi.fn((args: unknown) => {
      upserted.push(args)
      return Promise.resolve()
    }),
  },
}

beforeEach(() => {
  created.length = 0
  upserted.length = 0
  files.content = {}
})

describe('importKindFields', () => {
  it('maps a question onto the kind’s own of the same name and sort, and creates the others', async () => {
    const idMap = new EntityIdMap()
    idMap.set('programme-templates', 3, 300)
    files.content['event-kind-fields'] = [
      { id: 1, eventKindId: 3, name: 'Lieu', type: 'text', options: [], order: 0, showOnDocuments: true },
      { id: 2, eventKindId: 3, name: 'Format', type: 'choice', options: ['Hybride'], order: 1, showOnDocuments: false },
      { id: 3, eventKindId: 9, name: 'Perdu', type: 'text', options: [], order: 0, showOnDocuments: true },
      { id: 4, eventKindId: 3, name: 'Bizarre', type: 'number', options: [], order: 2, showOnDocuments: true },
    ]
    await importKindFields({} as never, db as never, idMap, 7)
    expect(idMap.getOptional('event-kind-fields', 1)).toBe(50)
    expect(created).toEqual([
      {
        eventKindId: 300,
        name: 'Format',
        type: 'choice',
        options: ['Hybride'],
        order: 1,
        showOnDocuments: false,
        congregationId: 7,
      },
    ])
    expect(idMap.getOptional('event-kind-fields', 2)).toBe(61)
    // A kind that did not come back, or a sort the app does not know, is left out.
    expect(idMap.getOptional('event-kind-fields', 3)).toBeNull()
    expect(idMap.getOptional('event-kind-fields', 4)).toBeNull()
  })
})

describe('importEventFieldValues', () => {
  it('restores each answer through the restored event, question and member; drops one that cannot point', async () => {
    const idMap = new EntityIdMap()
    idMap.set('events', 10, 1000)
    idMap.set('event-kind-fields', 1, 50)
    idMap.set('event-kind-fields', 2, 61)
    idMap.set('members', 5, 500)
    files.content['event-field-values'] = [
      { eventId: 10, fieldId: 1, value: 'Annexe', memberId: null },
      { eventId: 10, fieldId: 2, value: '', memberId: 5 },
      { eventId: 11, fieldId: 1, value: 'x', memberId: null },
      { eventId: 10, fieldId: 2, value: '', memberId: 6 },
    ]
    await importEventFieldValues({} as never, db as never, idMap, 7)
    expect(upserted.map(each => (each as { create: unknown }).create)).toEqual([
      { eventId: 1000, fieldId: 50, value: 'Annexe', memberId: null, congregationId: 7 },
      { eventId: 1000, fieldId: 61, value: '', memberId: 500, congregationId: 7 },
    ])
  })
})
