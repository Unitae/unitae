import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modèles de planning » writes a template's items as its own (plan 9e: a schedule template owns the items it holds,
// whatever kind uses it): the parts of a programme template and the services of a duties one only; a template not there
// has nothing. The forms name an item by its id; the old names are not read.

const { calls, items, outcome } = vi.hoisted(() => ({
  calls: [] as unknown[],
  outcome: { current: 'saved' as 'saved' | 'refused' },
  items: {
    current: null as {
      kind: string
      parts?: { id: number }[]
      services?: { id: number }[]
      rooms?: { id: number }[]
    } | null,
  },
}))

type Owner = { scheduleTemplateId: number }
const who = (owner: Owner) => `${owner.scheduleTemplateId}`

vi.mock('./schedule-template-items.queries', () => ({
  getScheduleTemplateItems: vi.fn(() => items.current),
}))
vi.mock('./template-item-action.server', async importOriginal => ({
  ...(await importOriginal<typeof import('./template-item-action.server')>()),
  handleTemplateItemAction: vi.fn((_db: unknown, owner: Owner, formData: FormData) => {
    calls.push([who(owner), formData.get('intent')])
    if (formData.get('intent') === 'upsert-part') calls.push(['track', formData.get('partTrack')])
    return outcome.current === 'saved' ? { kind: 'saved', message: 'ok' } : { kind: 'refused', response: null }
  }),
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  auditInTransaction: vi.fn((_db: unknown, entry: { entityType: string; entityId: number; metadata: unknown }) => {
    calls.push(['audit', entry.entityType, entry.entityId, entry.metadata])
  }),
}))

// The items the template holds: the writers find an item of it, or refuse one it does not hold.
const heldIds = () => [...(items.current?.parts ?? []), ...(items.current?.services ?? [])].map(item => item.id)

vi.mock('~/features/events/index.server', () => ({
  // The real reading of a posted id (events-auth.server): a non-positive one is kept, so the handler refuses it.
  postedIdOf: (value: FormDataEntryValue | null) => (value == null || value === '' ? null : Number(value)),
  reorderTemplateServices: vi.fn((_db: unknown, _congregationId: number, owner: Owner, ids: number[]) => {
    calls.push(['reorder-services', who(owner), ids])
    return true
  }),
  renameTemplateSection: vi.fn((_db: unknown, target: Owner, from: string, to: string) => {
    calls.push(['rename-section', target.scheduleTemplateId, from, to])
    return from === 'Absente' ? 'gone' : to === 'Ministère' ? 'taken' : 'renamed'
  }),
  // A write the service itself refuses: an order starting with item 199.
  reorderTemplateParts: vi.fn((_db: unknown, _congregationId: number, owner: Owner, ids: number[]) => {
    calls.push(['reorder', who(owner), ids])
    return ids[0] !== 199
  }),
  makeRoomAtTemplateOrder: vi.fn((_db: unknown, owner: Owner, order: number) => {
    calls.push(['room', who(owner), order])
  }),
  templateOfItem: vi.fn((_db: unknown, id: number | null | undefined) =>
    id != null && heldIds().includes(id) ? { id } : null,
  ),
  // Part 11 sits in « Ministère » at order 33; any other id is not the template's place.
  templatePartPlace: vi.fn((_db: unknown, _owner: Owner, partId: number) =>
    partId === 11 ? { section: 'Ministère', order: 33 } : null,
  ),
  // « Absente » was renamed or emptied elsewhere.
  placeExists: vi.fn((_db: unknown, _owner: Owner, section: string) => section !== 'Absente'),
  orderAtEndOf: vi.fn((_db: unknown, owner: Owner, section: string, partId: number | null) => {
    calls.push(['end', who(owner), section, partId])
    return 40
  }),
}))

const { handleScheduleTemplateItem } = await import('./schedule-template-item-action.server')

const ACTOR = { id: 7, congregationId: 1 }
const form = (intent: string, fields: Record<string, string> = {}) => {
  const formData = new FormData()
  formData.set('intent', intent)
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}

beforeEach(() => {
  calls.length = 0
  outcome.current = 'saved'
})

describe('handleScheduleTemplateItem', () => {
  it('writes a programme template’s parts as its own, under its schedule template alone', async () => {
    items.current = { kind: 'programme', parts: [] }
    expect(await handleScheduleTemplateItem({} as never, 3, form('upsert-part'), ACTOR)).toMatchObject({
      kind: 'saved',
    })
    expect(calls).toEqual([
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('places an edited part by the item the form names', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }, { id: 2 }] }
    // Item 11 sits in « Ministère » at order 33; the form names it and moves it to « Joyaux ».
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '11', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(calls).toContainEqual(['end', '3', 'Joyaux', 11])
  })

  it('reads no old name: a part posted under « partId » alone is written as a new one', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partId: '11', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(calls).toEqual([
      ['room', '3', 4],
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('reorders by the items’ ids, and hands the writer the items’ ids', async () => {
    items.current = { kind: 'programme', parts: [{ id: 101 }, { id: 102 }, { id: 103 }] }
    await handleScheduleTemplateItem({} as never, 3, form('reorder-parts', { orderedItemIds: '[103,101,102]' }), ACTOR)
    expect(calls).toContainEqual(['reorder', '3', [103, 101, 102]])
  })

  it('refuses an item id that is not positive, before any write', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '-11', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(result?.kind).toBe('refused')
    expect(calls).toEqual([])
  })

  it('refuses a part the template does not hold, before any write', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '1111', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(result?.kind).toBe('refused')
    expect(calls).toEqual([])
  })

  it('refuses a service intent on a programme template, and a part intent on a duties one', async () => {
    items.current = { kind: 'programme', parts: [] }
    const onProgramme = await handleScheduleTemplateItem({} as never, 3, form('upsert-service-role'), ACTOR)
    items.current = { kind: 'duty', services: [] }
    const onDuties = await handleScheduleTemplateItem({} as never, 4, form('delete-part'), ACTOR)
    expect([onProgramme?.kind, onDuties?.kind]).toEqual(['refused', 'refused'])
    expect(calls).toEqual([])
  })

  it('writes a duties template’s services under it alone, and has nothing for a template not there', async () => {
    items.current = { kind: 'duty', services: [] }
    expect(await handleScheduleTemplateItem({} as never, 4, form('upsert-service-role'), ACTOR)).toMatchObject({
      kind: 'saved',
    })
    items.current = null
    expect(await handleScheduleTemplateItem({} as never, 5, form('upsert-service-role'), ACTOR)).toBeNull()
    expect(calls).toEqual([['4', 'upsert-service-role']])
  })

  it('renames a section of a programme template, as its own; a hall is no longer renamed', async () => {
    items.current = { kind: 'programme', parts: [] }
    const section = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('rename-section', { from: 'Joyaux', to: 'Joyaux de la Parole' }),
      ACTOR,
    )
    const hall = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('rename-hall', { section: 'Ministère', from: 'Salle B', to: 'Deuxième salle' }),
      ACTOR,
    )
    expect(section).toMatchObject({ kind: 'saved', message: 'Section renommée.' })
    expect(hall?.kind).toBe('refused')
    expect(calls).toEqual([['rename-section', 3, 'Joyaux', 'Joyaux de la Parole']])
  })

  it('refuses a rename on a duties template, and answers a section no longer there', async () => {
    items.current = { kind: 'duty', services: [] }
    const onDuties = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('rename-section', { from: 'A', to: 'B' }),
      ACTOR,
    )
    items.current = { kind: 'programme', parts: [] }
    const gone = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('rename-section', { from: 'Absente', to: 'B' }),
      ACTOR,
    )
    const taken = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('rename-section', { from: 'Joyaux', to: 'Ministère' }),
      ACTOR,
    )
    expect([onDuties?.kind, gone?.kind, taken?.kind]).toEqual(['refused', 'refused', 'refused'])
    expect([statusOf(gone), statusOf(taken)]).toEqual([409, 400])
    expect(JSON.stringify(taken)).toContain('Une autre section porte déjà ce nom')
  })

  it('makes room for a new part where it was added, and writes no track whatever the form sent', async () => {
    items.current = { kind: 'programme', parts: [] }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partName: 'Visite', partSection: 'Joyaux', partTrack: 'Salle B', partOrder: '11' }),
      ACTOR,
    )
    expect(calls).toEqual([
      ['room', '3', 11],
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('moves nothing for a part edited in its place, or a new one the form refuses', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '11', partName: 'X', partSection: 'Ministère', partOrder: '4' }),
      ACTOR,
    )
    await handleScheduleTemplateItem({} as never, 3, form('upsert-part', { partOrder: '4' }), ACTOR)
    expect(calls).toEqual([
      ['3', 'upsert-part'],
      ['track', ''],
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('puts a part moved to another section at the end of it, whatever order the form sent', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    const formData = form('upsert-part', { templateItemId: '11', partName: 'X', partSection: 'Joyaux', partOrder: '4' })
    await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)
    expect(formData.get('partOrder')).toBe('40')
    expect(calls).toEqual([
      ['end', '3', 'Joyaux', 11],
      ['room', '3', 40],
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('keeps the stored order of a part edited in place, whatever order the form sent', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    const formData = form('upsert-part', {
      templateItemId: '11',
      partName: 'X',
      partSection: 'Ministère',
      partOrder: '',
      partTrackOrder: '9',
    })
    await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)
    expect([formData.get('partOrder'), formData.get('partTrackOrder')]).toEqual(['33', null])
  })

  it('refuses to move a part to a section no longer there, or into a room no longer there, before writing', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }], rooms: [{ id: 50 }, { id: 51 }] }
    const section = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '11', partName: 'X', partSection: 'Absente' }),
      ACTOR,
    )
    const rooms = form('upsert-part', {
      templateItemId: '11',
      partName: 'X',
      partSection: 'Ministère',
      partRoomsManaged: 'on',
    })
    rooms.append('partRooms', '51')
    rooms.append('partRooms', '52')
    const room = await handleScheduleTemplateItem({} as never, 3, rooms, ACTOR)
    expect([section?.kind, room?.kind]).toEqual(['refused', 'refused'])
    expect(JSON.stringify(section)).toContain('Cette section n’existe plus')
    expect(JSON.stringify(room)).toContain('Cette salle n’existe plus')
    expect(calls).toEqual([])
  })

  it('saves a part with the template’s rooms', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }], rooms: [{ id: 50 }, { id: 51 }] }
    const formData = form('upsert-part', {
      templateItemId: '11',
      partName: 'X',
      partSection: 'Ministère',
      partRoomsManaged: 'on',
    })
    formData.append('partRooms', '51')
    expect(await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)).toMatchObject({ kind: 'saved' })
  })

  it('puts a new part sent without a place at the end of its section', async () => {
    items.current = { kind: 'programme', parts: [] }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partName: 'Visite', partSection: 'Joyaux', partOrder: '' }),
      ACTOR,
    )
    expect(calls).toEqual([
      ['end', '3', 'Joyaux', null],
      ['room', '3', 40],
      ['3', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('deletes a part as its own', async () => {
    items.current = { kind: 'programme', parts: [{ id: 11 }] }
    await handleScheduleTemplateItem({} as never, 3, form('delete-part', { templateItemId: '11' }), ACTOR)
    expect(calls).toEqual([['3', 'delete-part']])
  })

  it('writes a new order of the programme’s parts as its own, without a toast', async () => {
    items.current = { kind: 'programme', parts: [{ id: 101 }, { id: 102 }, { id: 103 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedItemIds: '[103,101,102]' }),
      ACTOR,
    )
    expect(result).toEqual({ kind: 'reordered' })
    expect(calls).toEqual([
      ['reorder', '3', [103, 101, 102]],
      ['audit', 'ScheduleTemplate', 3, { reordered: 'parts', count: 3 }],
    ])
  })

  it('refuses an order that is not exactly the programme’s parts, and a duties one', async () => {
    items.current = { kind: 'programme', parts: [{ id: 101 }, { id: 102 }, { id: 103 }] }
    const outcomes = []
    for (const orderedItemIds of ['[103,101]', '[103,101,102,9]', '[103,101,101]', '[103,101,9]', 'not json', '']) {
      outcomes.push(
        (await handleScheduleTemplateItem({} as never, 3, form('reorder-parts', { orderedItemIds }), ACTOR))?.kind,
      )
    }
    items.current = { kind: 'duty', services: [] }
    outcomes.push(
      (await handleScheduleTemplateItem({} as never, 4, form('reorder-parts', { orderedItemIds: '[]' }), ACTOR))?.kind,
    )
    expect(outcomes).toEqual(Array(7).fill('refused'))
    expect(calls).toEqual([])
  })

  it('answers an incomplete order 409 with « la liste a changé », so the page reloads; an unreadable one 400', async () => {
    items.current = { kind: 'programme', parts: [{ id: 101 }, { id: 102 }] }
    const incomplete = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedItemIds: '[101]' }),
      ACTOR,
    )
    const unreadable = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedItemIds: 'x' }),
      ACTOR,
    )
    expect([statusOf(incomplete), statusOf(unreadable)]).toEqual([409, 400])
    expect(JSON.stringify(incomplete)).toContain('La liste a changé entre-temps')
  })

  it('answers 409 when the write itself is refused', async () => {
    items.current = { kind: 'programme', parts: [{ id: 199 }, { id: 102 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedItemIds: '[199,102]' }),
      ACTOR,
    )
    expect([result?.kind, statusOf(result)]).toEqual(['refused', 409])
  })

  it('writes a duties template’s new services order as its own, and audits it', async () => {
    items.current = { kind: 'duty', services: [{ id: 105 }, { id: 106 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('reorder-services', { orderedItemIds: '[106,105]' }),
      ACTOR,
    )
    expect(result).toEqual({ kind: 'reordered' })
    expect(calls).toEqual([
      ['reorder-services', '4', [106, 105]],
      ['audit', 'ScheduleTemplate', 4, { reordered: 'services', count: 2 }],
    ])
  })

  it('refuses a services order that is not exactly the template’s services, and one on a programme', async () => {
    items.current = { kind: 'duty', services: [{ id: 105 }, { id: 106 }] }
    const incomplete = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('reorder-services', { orderedItemIds: '[106]' }),
      ACTOR,
    )
    items.current = { kind: 'programme', parts: [{ id: 101 }] }
    const onProgramme = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-services', { orderedItemIds: '[101]' }),
      ACTOR,
    )
    expect([incomplete?.kind, statusOf(incomplete), onProgramme?.kind]).toEqual(['refused', 409, 'refused'])
    expect(calls).toEqual([])
  })
})

function statusOf(result: Awaited<ReturnType<typeof handleScheduleTemplateItem>>) {
  return result?.kind === 'refused' ? (result.response as { init: ResponseInit | null }).init?.status : null
}
