import { describe, expect, it } from 'vitest'
import {
  programmeCountsOf,
  type TemplateItemRow,
  templateItemKind,
  templatePartsOf,
  templateServicesOf,
  withItemsPartsAndDuties,
  withPartsAndDuties,
  withProgrammeCounts,
} from '~/features/events/server/template-item-reads.server'

function item(overrides: Partial<TemplateItemRow> & { id: number }): TemplateItemRow {
  return {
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
    scheduleTemplateId: 1,
    presetId: null,
    scheduleTemplate: { kind: 'programme' },
    allowedRoles: [],
    ...overrides,
  }
}

describe('templateItemKind', () => {
  it('takes the kind of the schedule template the item is in', () => {
    expect(templateItemKind({ scheduleTemplate: { kind: 'programme' }, key: null })).toBe('part')
    expect(templateItemKind({ scheduleTemplate: { kind: 'duty' }, key: null })).toBe('service')
  })

  it('takes the catalogue key of an item no schedule template holds: a duty has one, a part none', () => {
    expect(templateItemKind({ scheduleTemplate: null, key: null })).toBe('part')
    expect(templateItemKind({ scheduleTemplate: null, key: 'sono' })).toBe('service')
  })
})

describe('templatePartsOf', () => {
  it('hands out the item’s own id as `id`, ordered by position then item id (D6)', () => {
    const parts = templatePartsOf([item({ id: 30, order: 1 }), item({ id: 10, order: 1 }), item({ id: 20, order: 0 })])
    expect(parts.map(part => [part.id, part.order])).toEqual([
      [20, 0],
      [10, 1],
      [30, 1],
    ])
  })

  it('never hands out a negative page id: an item is its own id (plan 9e)', () => {
    const [part] = templatePartsOf([item({ id: 9 })])
    expect(part).toMatchObject({ id: 9 })
    expect(part).not.toHaveProperty('templateItemId')
  })

  it('reads the slot back as the kind of the role: main is a speaker, second a reader', () => {
    const [part] = templatePartsOf([
      item({
        id: 1,
        allowedRoles: [
          { roleId: 11, slot: 'second' },
          { roleId: 12, slot: 'main' },
        ],
      }),
    ])
    expect(part?.allowedRoles).toEqual([
      { roleId: 11, asKind: 'reader' },
      { roleId: 12, asKind: 'speaker' },
    ])
  })

  it('leaves out a duty', () => {
    const parts = templatePartsOf([
      item({ id: 1, key: 'sono', scheduleTemplate: { kind: 'duty' } }),
      item({ id: 2, scheduleTemplate: { kind: 'programme' } }),
    ])
    expect(parts.map(part => part.id)).toEqual([2])
  })
})

describe('templateServicesOf', () => {
  it('projects the duties with the item’s own id, holders and roles without a slot', () => {
    const [service] = templateServicesOf([
      item({
        id: 40,
        key: 'reader-duty',
        order: 2,
        allowsGroup: true,
        allowedRoles: [{ roleId: 5, slot: 'main' }],
        scheduleTemplateId: 3,
        scheduleTemplate: { kind: 'duty' },
      }),
    ])
    expect(service).toEqual({
      id: 40,
      name: 'Item',
      key: 'reader-duty',
      order: 2,
      scheduleTemplateId: 3,
      presetId: null,
      allowsGroup: true,
      allowsText: false,
      allowedRoles: [{ roleId: 5 }],
    })
  })
})

describe('withProgrammeCounts', () => {
  it('counts each schedule template’s items by its kind, and keeps the row’s own count of events', () => {
    const row = withProgrammeCounts({
      key: 'midweek',
      _count: { events: 2 },
      scheduleTemplates: [
        { scheduleTemplate: { kind: 'programme', _count: { items: 4 } } },
        { scheduleTemplate: { kind: 'duty', _count: { items: 3 } } },
      ],
    })
    expect(row._count).toEqual({ events: 2 })
    expect(row.scheduleTemplates).toEqual([
      { scheduleTemplate: { kind: 'programme', _count: { parts: 4, serviceParts: 0 } } },
      { scheduleTemplate: { kind: 'duty', _count: { parts: 0, serviceParts: 3 } } },
    ])
  })
})

describe('withPartsAndDuties', () => {
  it('projects the items of a kind’s schedule templates as its parts and duties, keeping the rest of the row', () => {
    const row = withPartsAndDuties({
      id: 3,
      name: 'Semaine',
      scheduleTemplates: [
        { scheduleTemplate: { items: [item({ id: 1 })] } },
        { scheduleTemplate: { items: [item({ id: 2, key: 'sono', scheduleTemplate: { kind: 'duty' } })] } },
      ],
    })
    expect(row).toMatchObject({
      id: 3,
      name: 'Semaine',
      parts: [{ id: 1 }],
      serviceParts: [{ id: 2 }],
    })
    expect(row).not.toHaveProperty('scheduleTemplates')
  })
})

describe('withItemsPartsAndDuties', () => {
  it('projects a schedule template’s own items as its parts or duties, by their sort', () => {
    const row = withItemsPartsAndDuties({
      id: 9,
      kind: 'duty',
      items: [item({ id: 4, key: 'sono', scheduleTemplate: { kind: 'duty' } })],
    })
    expect(row).toMatchObject({ id: 9, kind: 'duty', parts: [], serviceParts: [{ id: 4 }] })
    expect(row).not.toHaveProperty('items')
  })
})

describe('programmeCountsOf', () => {
  it('answers null for a kind that is not there', () => {
    expect(programmeCountsOf(null)).toBeNull()
  })
})
