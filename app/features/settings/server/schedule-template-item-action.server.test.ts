import { beforeEach, describe, expect, it, vi } from 'vitest'

// « Modèles de planning » writes a template's items as its own (6a-1c-2), filed under its first kind when one uses it:
// the parts of a programme template and the services of a duties one only; a template not there has nothing.

const { calls, items, outcome, who } = vi.hoisted(() => ({
  /** An owner as the calls record it: « schedule template:kind ». */
  who: (owner: { scheduleTemplateId: number; templateId: number | null }) =>
    `${owner.scheduleTemplateId}:${owner.templateId}`,
  calls: [] as unknown[],
  outcome: { current: 'saved' as 'saved' | 'refused' },
  items: {
    current: null as {
      kind: string
      kindId: number | null
      parts?: { id: number; templateItemId: number }[]
      services?: { id: number; templateItemId: number }[]
      rooms?: { id: number }[]
    } | null,
  },
}))

type Owner = { scheduleTemplateId: number; templateId: number | null }

vi.mock('./schedule-template-items.queries', () => ({
  getScheduleTemplateItems: vi.fn(async () => items.current),
}))
vi.mock('./template-item-action.server', async importOriginal => ({
  ...(await importOriginal<typeof import('./template-item-action.server')>()),
  handleTemplateItemAction: vi.fn(async (_db: unknown, owner: Owner, formData: FormData) => {
    calls.push([who(owner), formData.get('intent')])
    if (formData.get('intent') === 'upsert-part') calls.push(['track', formData.get('partTrack')])
    return outcome.current === 'saved' ? { kind: 'saved', message: 'ok' } : { kind: 'refused', response: null }
  }),
}))

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  auditInTransaction: vi.fn(
    async (_db: unknown, entry: { entityType: string; entityId: number; metadata: unknown }) => {
      calls.push(['audit', entry.entityType, entry.entityId, entry.metadata])
    },
  ),
}))

vi.mock('~/features/events/index.server', () => ({
  // The real reading of a posted id (events-auth.server): a non-positive one is kept, so the handler refuses it.
  postedIdOf: (value: FormDataEntryValue | null) => (value == null || value === '' ? null : Number(value)),
  reorderTemplateServices: vi.fn(async (_db: unknown, _congregationId: number, owner: Owner, ids: number[]) => {
    calls.push(['reorder-services', who(owner), ids])
    return true
  }),
  renameTemplateSection: vi.fn(async (_db: unknown, target: Owner, from: string, to: string) => {
    calls.push(['rename-section', target.templateId, target.scheduleTemplateId, from, to])
    return from === 'Absente' ? 'gone' : to === 'Ministère' ? 'taken' : 'renamed'
  }),
  // A write the service itself refuses: an order starting with item 199 (old row 99).
  reorderTemplateParts: vi.fn(async (_db: unknown, _congregationId: number, owner: Owner, ids: number[]) => {
    calls.push(['reorder', who(owner), ids])
    return ids[0] !== 199
  }),
  makeRoomAtTemplateOrder: vi.fn(async (_db: unknown, owner: Owner, order: number) => {
    calls.push(['room', who(owner), order])
  }),
  // The writers take the item's own id (plan 9c): the id a form names, or the old row's id of a previous image
  // (the one legacy path), whose item the fixtures number 100 more (old row 1 is item 101).
  templateOfItem: vi.fn(async (_db: unknown, posted: { templateItemId?: number | null; legacyId?: number | null }) => {
    // A non-positive id is refused, as the real reader does (plan 9c).
    if (posted.templateItemId != null && posted.templateItemId <= 0) return null
    if (posted.templateItemId == null && posted.legacyId != null && posted.legacyId <= 0) return null
    const id = posted.templateItemId ?? (posted.legacyId == null ? null : posted.legacyId + 100)
    if (id == null || id <= 100) return null
    return { id }
  }),
  // Part 111 (old row 11) sits in « Ministère » at order 33; any other id is not the template's.
  templatePartPlace: vi.fn(async (_db: unknown, _owner: Owner, partId: number) =>
    partId === 111 ? { section: 'Ministère', order: 33 } : null,
  ),
  // « Absente » was renamed or emptied elsewhere.
  placeExists: vi.fn(async (_db: unknown, _owner: Owner, section: string) => section !== 'Absente'),
  orderAtEndOf: vi.fn(async (_db: unknown, owner: Owner, section: string, partId: number | null) => {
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
  it('writes a programme template’s parts as its own, filed under its first kind', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    expect(await handleScheduleTemplateItem({} as never, 3, form('upsert-part'), ACTOR)).toMatchObject({
      kind: 'saved',
    })
    expect(calls).toEqual([
      ['3:270', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('places an edited part by the item the form names, whatever the old id beside it says', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 11, templateItemId: 111 },
        { id: 2, templateItemId: 102 },
      ],
    }
    // Item 111 mirrors old row 11 (in « Ministère », at order 33); the old id 2 names another part, not in that place.
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { templateItemId: '111', partId: '2', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(calls).toContainEqual(['end', '3:270', 'Joyaux', 111])
  })

  it('takes an old page’s old row id when no item id is sent (the previous image)', async () => {
    items.current = { kind: 'programme', kindId: 270, parts: [{ id: 11, templateItemId: 111 }] }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partId: '11', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(calls).toContainEqual(['end', '3:270', 'Joyaux', 111])
  })

  it('reorders by the new list when both lists come, and by the old one alone from a previous image', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 1, templateItemId: 101 },
        { id: 2, templateItemId: 102 },
        { id: 3, templateItemId: 103 },
      ],
    }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedItemIds: '[103,101,102]', orderedIds: '[1,2,3]' }),
      ACTOR,
    )
    await handleScheduleTemplateItem({} as never, 3, form('reorder-parts', { orderedIds: '[1,2,3]' }), ACTOR)
    expect((calls as unknown[][]).filter(call => call[0] === 'reorder')).toEqual([
      ['reorder', '3:270', [103, 101, 102]],
      ['reorder', '3:270', [101, 102, 103]],
    ])
  })

  it('reorders by the items’ ids, and hands the writer the items’ ids', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 1, templateItemId: 101 },
        { id: 2, templateItemId: 102 },
        { id: 3, templateItemId: 103 },
      ],
    }
    await handleScheduleTemplateItem({} as never, 3, form('reorder-parts', { orderedItemIds: '[103,101,102]' }), ACTOR)
    expect(calls).toContainEqual(['reorder', '3:270', [103, 101, 102]])
  })

  it('refuses a negative old id before any write: a direct item’s page id never reads as a new part', async () => {
    items.current = { kind: 'programme', kindId: 270, parts: [{ id: -5, templateItemId: 5 }] }
    // The form of a direct part, sent to a page that reads no item id: no room is made, no order moves, nothing saved.
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partId: '-5', partName: 'X', partSection: 'Joyaux', partOrder: '4' }),
      ACTOR,
    )
    expect(result?.kind).toBe('refused')
    expect(calls).toEqual([])
  })

  it('refuses a non-positive item id even beside a valid old id, before any write', async () => {
    items.current = { kind: 'programme', kindId: 270, parts: [{ id: 11, templateItemId: 111 }] }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', {
        templateItemId: '-111',
        partId: '11',
        partName: 'X',
        partSection: 'Joyaux',
        partOrder: '4',
      }),
      ACTOR,
    )
    expect(result?.kind).toBe('refused')
    expect(calls).toEqual([])
  })

  it('refuses a service intent on a programme template, and a part intent on a duties one', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    const onProgramme = await handleScheduleTemplateItem({} as never, 3, form('upsert-service-role'), ACTOR)
    items.current = { kind: 'duty', kindId: 270 }
    const onDuties = await handleScheduleTemplateItem({} as never, 4, form('delete-part'), ACTOR)
    expect([onProgramme?.kind, onDuties?.kind]).toEqual(['refused', 'refused'])
    expect(calls).toEqual([])
  })

  it('writes the items of a template no kind uses, under no kind, and has nothing for one not there', async () => {
    items.current = { kind: 'duty', kindId: null }
    expect(await handleScheduleTemplateItem({} as never, 4, form('upsert-service-role'), ACTOR)).toMatchObject({
      kind: 'saved',
    })
    items.current = null
    expect(await handleScheduleTemplateItem({} as never, 5, form('upsert-service-role'), ACTOR)).toBeNull()
    expect(calls).toEqual([['4:null', 'upsert-service-role']])
  })

  it('renames a section of a programme template, as its own; a hall is no longer renamed', async () => {
    items.current = { kind: 'programme', kindId: 270 }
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
    expect(calls).toEqual([['rename-section', 270, 3, 'Joyaux', 'Joyaux de la Parole']])
  })

  it('refuses a rename on a duties template, and answers a section no longer there', async () => {
    items.current = { kind: 'duty', kindId: 270 }
    const onDuties = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('rename-section', { from: 'A', to: 'B' }),
      ACTOR,
    )
    items.current = { kind: 'programme', kindId: 270 }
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
    const status = (result: typeof gone) =>
      result?.kind === 'refused' ? (result.response as { init: ResponseInit | null }).init?.status : null
    expect([status(gone), status(taken)]).toEqual([409, 400])
    expect(JSON.stringify(taken)).toContain('Une autre section porte déjà ce nom')
  })

  it('makes room for a new part where it was added, and writes no track whatever the form sent', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partName: 'Visite', partSection: 'Joyaux', partTrack: 'Salle B', partOrder: '11' }),
      ACTOR,
    )
    expect(calls).toEqual([
      ['room', '3:270', 11],
      ['3:270', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('moves nothing for a part edited in its place, or a new one the form refuses', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partId: '11', partName: 'X', partSection: 'Ministère', partOrder: '4' }),
      ACTOR,
    )
    await handleScheduleTemplateItem({} as never, 3, form('upsert-part', { partOrder: '4' }), ACTOR)
    expect(calls).toEqual([
      ['3:270', 'upsert-part'],
      ['track', ''],
      ['3:270', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('puts a part moved to another section at the end of it, whatever order the form sent', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    const formData = form('upsert-part', { partId: '11', partName: 'X', partSection: 'Joyaux', partOrder: '4' })
    await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)
    expect(formData.get('partOrder')).toBe('40')
    expect(calls).toEqual([
      ['end', '3:270', 'Joyaux', 111],
      ['room', '3:270', 40],
      ['3:270', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('keeps the stored order of a part edited in place, whatever order the form sent', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    const formData = form('upsert-part', {
      partId: '11',
      partName: 'X',
      partSection: 'Ministère',
      partOrder: '',
      partTrackOrder: '9',
    })
    await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)
    expect([formData.get('partOrder'), formData.get('partTrackOrder')]).toEqual(['33', null])
  })

  it('refuses to move a part to a section no longer there, or into a room no longer there, before writing', async () => {
    items.current = { kind: 'programme', kindId: 270, rooms: [{ id: 50 }, { id: 51 }] }
    const section = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partId: '11', partName: 'X', partSection: 'Absente' }),
      ACTOR,
    )
    const rooms = form('upsert-part', { partId: '11', partName: 'X', partSection: 'Ministère', partRoomsManaged: 'on' })
    rooms.append('partRooms', '51')
    rooms.append('partRooms', '52')
    const room = await handleScheduleTemplateItem({} as never, 3, rooms, ACTOR)
    expect([section?.kind, room?.kind]).toEqual(['refused', 'refused'])
    expect(JSON.stringify(section)).toContain('Cette section n’existe plus')
    expect(JSON.stringify(room)).toContain('Cette salle n’existe plus')
    expect(calls).toEqual([])
  })

  it('saves a part with the template’s rooms', async () => {
    items.current = { kind: 'programme', kindId: 270, rooms: [{ id: 50 }, { id: 51 }] }
    const formData = form('upsert-part', {
      partId: '11',
      partName: 'X',
      partSection: 'Ministère',
      partRoomsManaged: 'on',
    })
    formData.append('partRooms', '51')
    expect(await handleScheduleTemplateItem({} as never, 3, formData, ACTOR)).toMatchObject({ kind: 'saved' })
  })

  it('puts a new part sent without a place at the end of its section', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    await handleScheduleTemplateItem(
      {} as never,
      3,
      form('upsert-part', { partName: 'Visite', partSection: 'Joyaux', partOrder: '' }),
      ACTOR,
    )
    expect(calls).toEqual([
      ['end', '3:270', 'Joyaux', null],
      ['room', '3:270', 40],
      ['3:270', 'upsert-part'],
      ['track', ''],
    ])
  })

  it('deletes a part as its own', async () => {
    items.current = { kind: 'programme', kindId: 270 }
    await handleScheduleTemplateItem({} as never, 3, form('delete-part', { partId: '11' }), ACTOR)
    expect(calls).toEqual([['3:270', 'delete-part']])
  })

  it('writes a new order of the programme’s parts as its own, without a toast', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 1, templateItemId: 101 },
        { id: 2, templateItemId: 102 },
        { id: 3, templateItemId: 103 },
      ],
    }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedIds: '[3,1,2]' }),
      ACTOR,
    )
    expect(result).toEqual({ kind: 'reordered' })
    expect(calls).toEqual([
      ['reorder', '3:270', [103, 101, 102]],
      ['audit', 'ScheduleTemplate', 3, { reordered: 'parts', count: 3 }],
    ])
  })

  it('refuses an order that is not exactly the programme’s parts (one added or gone meanwhile), and a duties one', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 1, templateItemId: 101 },
        { id: 2, templateItemId: 102 },
        { id: 3, templateItemId: 103 },
      ],
    }
    const outcomes = []
    for (const orderedIds of ['[3,1]', '[3,1,2,9]', '[3,1,1]', '[3,1,9]', 'not json', '']) {
      outcomes.push(
        (await handleScheduleTemplateItem({} as never, 3, form('reorder-parts', { orderedIds }), ACTOR))?.kind,
      )
    }
    items.current = { kind: 'duty', kindId: 270, parts: [] }
    outcomes.push(
      (await handleScheduleTemplateItem({} as never, 4, form('reorder-parts', { orderedIds: '[]' }), ACTOR))?.kind,
    )
    expect(outcomes).toEqual(Array(7).fill('refused'))
    expect(calls).toEqual([])
  })

  it('answers an incomplete order 409 with « la liste a changé », so the page reloads; an unreadable one 400', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 1, templateItemId: 101 },
        { id: 2, templateItemId: 102 },
      ],
    }
    const incomplete = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedIds: '[2]' }),
      ACTOR,
    )
    const unreadable = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedIds: 'x' }),
      ACTOR,
    )
    expect([statusOf(incomplete), statusOf(unreadable)]).toEqual([409, 400])
    expect(JSON.stringify(incomplete)).toContain('La liste a changé entre-temps')
  })

  it('answers 409 when the write itself is refused', async () => {
    items.current = {
      kind: 'programme',
      kindId: 270,
      parts: [
        { id: 99, templateItemId: 199 },
        { id: 2, templateItemId: 102 },
      ],
    }
    const result = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-parts', { orderedIds: '[99,2]' }),
      ACTOR,
    )
    expect([result?.kind, statusOf(result)]).toEqual(['refused', 409])
  })

  it('writes a duties template’s new services order as its own, and audits it', async () => {
    items.current = {
      kind: 'duty',
      kindId: 270,
      services: [
        { id: 5, templateItemId: 105 },
        { id: 6, templateItemId: 106 },
      ],
    }
    const result = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('reorder-services', { orderedIds: '[6,5]' }),
      ACTOR,
    )
    expect(result).toEqual({ kind: 'reordered' })
    expect(calls).toEqual([
      ['reorder-services', '4:270', [106, 105]],
      ['audit', 'ScheduleTemplate', 4, { reordered: 'services', count: 2 }],
    ])
  })

  it('refuses a services order that is not exactly the template’s services, and one on a programme', async () => {
    items.current = {
      kind: 'duty',
      kindId: 270,
      services: [
        { id: 5, templateItemId: 105 },
        { id: 6, templateItemId: 106 },
      ],
    }
    const incomplete = await handleScheduleTemplateItem(
      {} as never,
      4,
      form('reorder-services', { orderedIds: '[6]' }),
      ACTOR,
    )
    items.current = { kind: 'programme', kindId: 270, parts: [{ id: 1, templateItemId: 101 }] }
    const onProgramme = await handleScheduleTemplateItem(
      {} as never,
      3,
      form('reorder-services', { orderedIds: '[1]' }),
      ACTOR,
    )
    expect([incomplete?.kind, statusOf(incomplete), onProgramme?.kind]).toEqual(['refused', 409, 'refused'])
    expect(calls).toEqual([])
  })
})

function statusOf(result: Awaited<ReturnType<typeof handleScheduleTemplateItem>>) {
  return result?.kind === 'refused' ? (result.response as { init: ResponseInit | null }).init?.status : null
}
