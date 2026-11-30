import { beforeEach, describe, expect, it, vi } from 'vitest'

// A restore's kind questions and event answers (archive 2.27; spec D15, D60): re-pointed through the restored kinds,
// events and members, matched to a kind's own question of the same name (as the form cleans it) and sort. A restore
// keeps what the app keeps: a row no form could have saved, or whose person did not come back, is left out and logged
// with its ids; a choice no longer offered and an answer to the event's former kind come back as they were.

const files = vi.hoisted(() => ({ content: {} as Record<string, unknown[]> }))
const logged = vi.hoisted(() => [] as { message: string; meta: unknown }[])
vi.mock('./ndjson-archive', () => ({ readNdjsonFile: (_zip: unknown, name: string) => files.content[name] ?? [] }))
vi.mock('~/shared/infra/logger.server', () => ({
  createLogger: () => ({
    warn: (message: string, meta: unknown) => logged.push({ message, meta }),
    info: () => undefined,
  }),
}))

const { importKindFields, importEventFieldValues } = await import('./import-kind-fields.server')
const { EntityIdMap } = await import('./data-transfer.type')

const created: unknown[] = []
const upserted: unknown[] = []
// The congregation's kinds: 300 and 301 its own, 310 the built-in « Autre évènement ».
const KINDS = [
  { id: 300, key: 'midweek-meeting' },
  { id: 301, key: 'weekend-meeting' },
  { id: 310, key: 'freeform' },
]
const OWN_FIELDS = [{ id: 50, eventKindId: 300, name: 'Lieu', type: 'text', options: [] as string[] }]
const db = {
  eventTemplate: { findMany: vi.fn(() => Promise.resolve(KINDS)) },
  eventKindField: {
    // The kind's own questions, and those this restore created.
    findMany: vi.fn(() =>
      Promise.resolve([...OWN_FIELDS, ...created.map((data, index) => ({ id: 61 + index, ...(data as object) }))]),
    ),
    create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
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

const question = (overrides: Record<string, unknown>) => ({
  eventKindId: 3,
  type: 'text',
  options: [],
  order: 0,
  showOnDocuments: true,
  ...overrides,
})

beforeEach(() => {
  created.length = 0
  upserted.length = 0
  logged.length = 0
  files.content = {}
})

describe('importKindFields', () => {
  it('maps a question onto the kind’s own of the same name and sort, and creates the others', async () => {
    const idMap = new EntityIdMap()
    idMap.set('programme-templates', 3, 300)
    files.content['event-kind-fields'] = [
      question({ id: 1, name: 'Lieu' }),
      question({ id: 2, name: 'Format', type: 'choice', options: ['Hybride'], order: 1, showOnDocuments: false }),
      question({ id: 3, eventKindId: 9, name: 'Perdu' }),
      question({ id: 4, name: 'Bizarre', type: 'number', order: 2 }),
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

  it('keeps apart the same name of another sort, another name of the same sort, and the same in another kind', async () => {
    const idMap = new EntityIdMap()
    idMap.set('programme-templates', 3, 300)
    idMap.set('programme-templates', 4, 301)
    files.content['event-kind-fields'] = [
      question({ id: 1, name: 'Lieu', type: 'link' }),
      question({ id: 2, name: 'Salle' }),
      question({ id: 3, eventKindId: 4, name: 'Lieu' }),
    ]
    await importKindFields({} as never, db as never, idMap, 7)
    expect(
      created.map(each => [(each as { eventKindId: number }).eventKindId, (each as { name: string }).name]),
    ).toEqual([
      [300, 'Lieu'],
      [300, 'Salle'],
      [301, 'Lieu'],
    ])
    expect([1, 2, 3].map(id => idMap.getOptional('event-kind-fields', id))).not.toContain(50)
  })

  it('cleans a question as the form does, and leaves out one the form would refuse, logging its id', async () => {
    const idMap = new EntityIdMap()
    idMap.set('programme-templates', 3, 300)
    idMap.set('programme-templates', 5, 310)
    files.content['event-kind-fields'] = [
      question({ id: 1, name: ' Format  ', type: 'choice', options: ['Sur place', 'Sur place', ' '] }),
      question({ id: 2, name: 'Lien', type: 'link', options: ['parasite'] }),
      question({ id: 3, name: '  ' }),
      question({ id: 4, name: 'Vide', type: 'choice', options: [' '] }),
      question({ id: 5, eventKindId: 5, name: 'Motif' }),
      question({ id: 6, name: 'Long', type: 'choice', options: ['x'.repeat(201)] }),
    ]
    await importKindFields({} as never, db as never, idMap, 7)
    expect(created.map(each => [(each as { name: string }).name, (each as { options: string[] }).options])).toEqual([
      ['Format', ['Sur place']],
      ['Lien', []],
    ])
    expect([3, 4, 5, 6].map(id => idMap.getOptional('event-kind-fields', id))).toEqual([null, null, null, null])
    expect(logged).toEqual([{ message: expect.any(String), meta: { congregationId: 7, ids: [3, 4, 5, 6] } }])
  })

  it('matches the kind’s own question on the name as the form cleans it', async () => {
    const idMap = new EntityIdMap()
    idMap.set('programme-templates', 3, 300)
    files.content['event-kind-fields'] = [question({ id: 1, name: ' Lieu\u00a0' })]
    await importKindFields({} as never, db as never, idMap, 7)
    expect(idMap.getOptional('event-kind-fields', 1)).toBe(50)
    expect(created).toEqual([])
  })
})

describe('importEventFieldValues', () => {
  async function restore(records: unknown[]) {
    const idMap = new EntityIdMap()
    idMap.set('events', 10, 1000)
    idMap.set('events', 11, 1001)
    idMap.set('members', 5, 500)
    idMap.set('programme-templates', 3, 300)
    files.content['event-kind-fields'] = [
      question({ id: 1, name: 'Lieu' }),
      question({ id: 2, name: 'Contact', type: 'person' }),
      question({ id: 3, name: 'Format', type: 'choice', options: ['Hybride'] }),
      question({ id: 4, name: 'Lien', type: 'link' }),
      question({ id: 5, name: 'Jusqu’au', type: 'date' }),
    ]
    await importKindFields({} as never, db as never, idMap, 7)
    files.content['event-field-values'] = records
    await importEventFieldValues({} as never, db as never, idMap, 7)
    return upserted.map(each => (each as { create: unknown }).create)
  }

  it('restores each answer through the restored event, question and member; logs one whose person did not come back', async () => {
    expect(
      await restore([
        { eventId: 10, fieldId: 1, value: 'Annexe', memberId: null },
        { eventId: 10, fieldId: 2, value: '', memberId: 5 },
        { eventId: 12, fieldId: 1, value: 'x', memberId: null },
        { eventId: 10, fieldId: 2, value: '', memberId: 6 },
      ]),
    ).toEqual([
      { eventId: 1000, fieldId: 50, value: 'Annexe', memberId: null, congregationId: 7 },
      { eventId: 1000, fieldId: 61, value: '', memberId: 500, congregationId: 7 },
    ])
    // An event that did not come back took its answers with it; a person who did not is a row left out.
    expect(logged.at(-1)?.meta).toEqual({ congregationId: 7, answers: [[10, 2]] })
  })

  it('leaves out a value that is not text, logging it', async () => {
    expect(
      await restore([
        { eventId: 10, fieldId: 1, value: 42, memberId: null },
        { eventId: 10, fieldId: 3, value: { option: 'Hybride' }, memberId: null },
      ]),
    ).toEqual([])
    expect(logged.at(-1)?.meta).toEqual({
      congregationId: 7,
      answers: [
        [10, 1],
        [10, 3],
      ],
    })
  })

  it('keeps what the app keeps: a choice no longer offered, and an answer to the event’s former kind', async () => {
    expect(
      await restore([
        { eventId: 10, fieldId: 3, value: ' Visio ', memberId: null },
        { eventId: 11, fieldId: 1, value: 'Annexe', memberId: null },
      ]),
    ).toEqual([
      { eventId: 1000, fieldId: 62, value: 'Visio', memberId: null, congregationId: 7 },
      { eventId: 1001, fieldId: 50, value: 'Annexe', memberId: null, congregationId: 7 },
    ])
    expect(logged).toEqual([])
  })

  it('leaves out an answer no form could have saved, logging its ids', async () => {
    expect(
      await restore([
        { eventId: 10, fieldId: 3, value: 'x'.repeat(201), memberId: null },
        { eventId: 10, fieldId: 4, value: 'javascript:alert(1)', memberId: null },
        { eventId: 10, fieldId: 5, value: '2027-02-30', memberId: null },
        { eventId: 10, fieldId: 1, value: 'x'.repeat(501), memberId: null },
        { eventId: 10, fieldId: 2, value: 'Paul', memberId: null },
        { eventId: 10, fieldId: 1, value: ' Salle\u00a0A ', memberId: 5 },
      ]),
    ).toEqual([{ eventId: 1000, fieldId: 50, value: 'Salle A', memberId: null, congregationId: 7 }])
    expect(logged.at(-1)?.meta).toEqual({
      congregationId: 7,
      answers: [
        [10, 3],
        [10, 4],
        [10, 5],
        [10, 1],
        [10, 2],
      ],
    })
  })
})
