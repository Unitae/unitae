import { describe, expect, it } from 'vitest'
import {
  programmeCountsOf,
  type TemplateItemRow,
  templateItemKind,
  templatePartsOf,
  templateServicesOf,
  withPartsAndDuties,
  withProgrammeCounts,
} from '~/features/events/server/template-item-reads.server'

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
    templateId: 1,
    scheduleTemplateId: null,
    presetId: null,
    scheduleTemplate: null,
    allowedRoles: [],
    ...overrides,
  }
}

describe('templateItemKind', () => {
  it('takes the kind of the schedule template the item is in', () => {
    expect(
      templateItemKind({ scheduleTemplate: { kind: 'programme' }, legacyPartId: null, legacyServiceId: null }),
    ).toBe('part')
    expect(templateItemKind({ scheduleTemplate: { kind: 'duty' }, legacyPartId: null, legacyServiceId: null })).toBe(
      'service',
    )
  })

  it('takes the legacy key of an item no schedule template holds', () => {
    expect(templateItemKind({ scheduleTemplate: null, legacyPartId: 4, legacyServiceId: null })).toBe('part')
    expect(templateItemKind({ scheduleTemplate: null, legacyPartId: null, legacyServiceId: 9 })).toBe('service')
  })

  it('takes neither for an item with no kind at all', () => {
    expect(templateItemKind({ scheduleTemplate: null, legacyPartId: null, legacyServiceId: null })).toBeNull()
  })
})

describe('templatePartsOf', () => {
  it('hands out the item’s own id, and orders by position, then old row, then item', () => {
    const parts = templatePartsOf([
      item({ id: 30, legacyPartId: 7, order: 1 }),
      item({ id: 10, legacyPartId: 5, order: 1 }),
      item({ id: 20, legacyPartId: 2, order: 0 }),
    ])
    expect(parts.map(part => [part.id, part.order, part.legacyId])).toEqual([
      [20, 0, 2],
      [10, 1, 5],
      [30, 1, 7],
    ])
  })

  it('keeps an item with no old row, after the ones that have one at its position, then by item id', () => {
    const parts = templatePartsOf([
      item({ id: 9, scheduleTemplate: { kind: 'programme' }, order: 1 }),
      item({ id: 4, legacyPartId: 6, order: 1 }),
      item({ id: 3, scheduleTemplate: { kind: 'programme' }, order: 1 }),
      item({ id: 8, legacyPartId: 2, order: 0 }),
    ])
    expect(parts.map(part => part.id)).toEqual([8, 4, 3, 9])
  })

  it('reads the slot back as the kind of the role: main is a speaker, second a reader', () => {
    const [part] = templatePartsOf([
      item({
        id: 1,
        legacyPartId: 1,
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
    const parts = templatePartsOf([item({ id: 1, legacyServiceId: 3 }), item({ id: 2, legacyPartId: 4 })])
    expect(parts.map(part => part.id)).toEqual([2])
  })
})

describe('templateServicesOf', () => {
  it('projects the duties with their legacy id and holders, roles without a slot', () => {
    const [service] = templateServicesOf([
      item({
        id: 40,
        legacyServiceId: 8,
        key: 'reader-duty',
        order: 2,
        allowsGroup: true,
        allowedRoles: [{ roleId: 5, slot: 'main' }],
        scheduleTemplateId: 3,
      }),
    ])
    expect(service).toEqual({
      id: 40,
      legacyId: 8,
      name: 'Item',
      key: 'reader-duty',
      order: 2,
      templateId: 1,
      scheduleTemplateId: 3,
      presetId: null,
      allowsGroup: true,
      allowsText: false,
      allowedRoles: [{ roleId: 5 }],
    })
  })
})

describe('withProgrammeCounts', () => {
  it('counts a kind’s own items by kind, and each schedule template’s items by its kind', () => {
    const row = withProgrammeCounts({
      key: 'midweek',
      _count: { events: 2 },
      items: [
        { legacyPartId: 1, legacyServiceId: null, scheduleTemplate: null },
        { legacyPartId: 2, legacyServiceId: null, scheduleTemplate: null },
        { legacyPartId: null, legacyServiceId: 3, scheduleTemplate: null },
      ],
      scheduleTemplates: [
        { scheduleTemplate: { kind: 'programme', _count: { items: 4 } } },
        { scheduleTemplate: { kind: 'duty', _count: { items: 3 } } },
      ],
    })
    expect(row._count).toEqual({ events: 2, parts: 2, serviceParts: 1 })
    expect(row.scheduleTemplates).toEqual([
      { scheduleTemplate: { kind: 'programme', _count: { parts: 4, serviceParts: 0 } } },
      { scheduleTemplate: { kind: 'duty', _count: { parts: 0, serviceParts: 3 } } },
    ])
    expect(row).not.toHaveProperty('items')
  })
})

describe('withPartsAndDuties', () => {
  it('projects the items of a row as its parts and duties, keeping the rest of the row', () => {
    const row = withPartsAndDuties({
      id: 3,
      name: 'Semaine',
      items: [item({ id: 1, legacyPartId: 4 }), item({ id: 2, legacyServiceId: 6 })],
    })
    expect(row).toMatchObject({ id: 3, name: 'Semaine', parts: [{ id: 1 }], serviceParts: [{ id: 2 }] })
    expect(row).not.toHaveProperty('items')
  })
})

describe('programmeCountsOf', () => {
  it('answers null for a kind that is not there', () => {
    expect(programmeCountsOf(null)).toBeNull()
  })
})
