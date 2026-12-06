import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateItemRow } from '~/features/events/server/template-item-reads.server'

vi.mock('~/features/events/index.server', async () => ({
  ...(await import('~/features/events/server/template-item-reads.server')),
  listPartPresets: vi.fn(),
  ownerWhere: (await import('~/features/events/server/template-owner')).ownerWhere,
}))
vi.mock('~/shared/domain/roles.server', () => ({ listRoles: vi.fn() }))

const { listPartPresets } = await import('~/features/events/index.server')
const { listRoles } = await import('~/shared/domain/roles.server')
const { getScheduleTemplateItems } = await import('./schedule-template-items.queries')

const findFirst = vi.fn()
const items = vi.fn()
const db = {
  scheduleTemplate: { findFirst },
  templateItem: { findMany: items },
  scheduleTemplateRoom: { findMany: vi.fn() },
}

/** A template item as the read gives it (TEMPLATE_ITEM_SELECT): its legacy key, its kind and its allowed roles. */
function item(overrides: Partial<TemplateItemRow> & { id: number }): TemplateItemRow {
  return {
    legacyPartId: null,
    legacyServiceId: null,
    name: 'Item',
    key: null,
    section: '',
    track: '',
    trackOrder: null,
    order: 0,
    durationMin: null,
    allowExternalSpeaker: false,
    speakerLabel: null,
    readerLabel: null,
    allowsGroup: false,
    allowsText: false,
    templateId: 270,
    scheduleTemplateId: 30,
    presetId: null,
    scheduleTemplate: null,
    allowedRoles: [],
    ...overrides,
  }
}

const PARTS = [
  item({
    id: 101,
    legacyPartId: 1,
    section: 'Joyaux',
    allowedRoles: [
      { roleId: 30, slot: 'main' },
      { roleId: 31, slot: 'second' },
    ],
  }),
  item({ id: 102, legacyPartId: 2, section: 'Vie chrétienne' }),
]

const ROOMS_OF_ITEMS = [
  { id: 101, rooms: [{ roomId: 50, room: { name: null, key: 'main', order: 0 } }] },
  {
    id: 102,
    rooms: [
      { roomId: 50, room: { name: null, key: 'main', order: 0 } },
      { roomId: 51, room: { name: 'Salle B', key: null, order: 1 } },
    ],
  },
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(listRoles).mockResolvedValue([{ id: 5, key: 'elder', name: null, isBuiltIn: true, extra: 1 }] as never)
  vi.mocked(listPartPresets).mockResolvedValue([{ id: 6 }] as never)
  // The items' rooms are read with `rooms` selected, the items with their own select.
  items.mockImplementation(async (args: { select?: Record<string, unknown> }) =>
    args.select && 'rooms' in args.select ? ROOMS_OF_ITEMS : PARTS,
  )
  db.scheduleTemplateRoom.findMany.mockResolvedValue([
    { id: 50, name: null, key: 'main' },
    { id: 51, name: 'Salle B', key: null },
  ])
})

describe('getScheduleTemplateItems', () => {
  it('reads a programme template’s parts: its first kind’s in it or not yet placed, and its own, with who may take each', async () => {
    findFirst.mockResolvedValue({ kind: 'programme', eventKinds: [{ eventKindId: 270 }] })

    const read = await getScheduleTemplateItems(db as never, 30, 3)

    expect(items).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { templateId: 270, scheduleTemplateId: 30 },
            { templateId: 270, scheduleTemplateId: null },
            { templateId: null, scheduleTemplateId: 30 },
          ],
          congregationId: 3,
        },
      }),
    )
    expect(read).toMatchObject({
      kind: 'programme',
      kindId: 270,
      roles: [{ id: 5, key: 'elder', name: null, isBuiltIn: true }],
      presets: [{ id: 6 }],
    })
    // The part is handed out by its item's id, the id the page keys its forms by.
    expect(read?.parts[0]).toMatchObject({
      id: 1,
      templateItemId: 101,
      allowedSpeakerRoleIds: [30],
      allowedReaderRoleIds: [31],
    })
    expect(read?.services).toEqual([])
    expect(read?.sectionSuggestions).toEqual(['Joyaux', 'Vie chrétienne'])
  })

  it('gives a programme template’s rooms, the main room’s name unset, and each part’s rooms', async () => {
    findFirst.mockResolvedValue({ kind: 'programme', eventKinds: [{ eventKindId: 270 }] })

    const read = await getScheduleTemplateItems(db as never, 30, 3)

    expect(read?.rooms).toEqual([
      { id: 50, name: null, isMain: true, partCount: 2 },
      { id: 51, name: 'Salle B', isMain: false, partCount: 1 },
    ])
    expect(read?.parts.map(part => [part.templateItemId, part.roomIds])).toEqual([
      [101, [50]],
      [102, [50, 51]],
    ])
  })

  it('reads a duties template’s services only, with who may take each', async () => {
    items.mockResolvedValue([
      item({
        id: 107,
        legacyServiceId: 7,
        key: 'sound',
        scheduleTemplateId: 31,
        allowsGroup: true,
        scheduleTemplate: { kind: 'duty' },
        allowedRoles: [{ roleId: 40, slot: 'main' }],
      }),
    ])
    findFirst.mockResolvedValue({ kind: 'duty', eventKinds: [{ eventKindId: 270 }] })

    const read = await getScheduleTemplateItems(db as never, 31, 3)

    expect(read?.services).toEqual([
      expect.objectContaining({
        id: 7,
        templateItemId: 107,
        allowedRoleIds: [40],
        allowsGroup: true,
        allowsText: false,
      }),
    ])
    expect(read?.parts).toEqual([])
    expect(read?.rooms).toEqual([])
    expect(db.scheduleTemplateRoom.findMany).not.toHaveBeenCalled()
  })

  it('reads the items of a template no kind uses by it alone, and has nothing for one not there', async () => {
    items.mockResolvedValue([
      item({
        id: 107,
        legacyServiceId: 7,
        scheduleTemplateId: 40,
        templateId: null,
        scheduleTemplate: { kind: 'duty' },
      }),
    ])
    findFirst.mockResolvedValueOnce({ kind: 'duty', eventKinds: [] }).mockResolvedValueOnce(null)

    expect(await getScheduleTemplateItems(db as never, 40, 3)).toMatchObject({
      kindId: null,
      services: [{ id: 7, templateItemId: 107 }],
    })
    expect(items).toHaveBeenCalledWith(
      expect.objectContaining({ where: { scheduleTemplateId: 40, congregationId: 3 } }),
    )
    expect(await getScheduleTemplateItems(db as never, 41, 3)).toBeNull()
  })
})
