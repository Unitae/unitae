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
    expect(templateItemKind({ scheduleTemplate: { kind: 'programme' }, key: null })).toBe('part')
    expect(templateItemKind({ scheduleTemplate: { kind: 'duty' }, key: null })).toBe('service')
  })

  it('takes the catalogue key of an item no schedule template holds: a duty has one, a part none', () => {
    expect(templateItemKind({ scheduleTemplate: null, key: null })).toBe('part')
    expect(templateItemKind({ scheduleTemplate: null, key: 'sono' })).toBe('service')
  })
})

describe('templatePartsOf', () => {
  it('hands out the old row’s id as `id`, and the item’s own as `templateItemId`, ordered by position then old row', () => {
    const parts = templatePartsOf([
      item({ id: 30, legacyPartId: 7, order: 1 }),
      item({ id: 10, legacyPartId: 5, order: 1 }),
      item({ id: 20, legacyPartId: 2, order: 0 }),
    ])
    expect(parts.map(part => [part.id, part.templateItemId, part.order])).toEqual([
      [2, 20, 0],
      [5, 10, 1],
      [7, 30, 1],
    ])
  })

  it('hands out an item with no old row a negative id: no legacy lookup can match it (plan 9c, round 4)', () => {
    const [part] = templatePartsOf([item({ id: 9, scheduleTemplate: { kind: 'programme' } })])
    expect(part).toMatchObject({ id: -9, templateItemId: 9 })
  })

  it('never hands out an old row’s id that another item of the template holds as its own id', () => {
    // Item 5 is direct (id -5 on the page); item 9 mirrors old row 5. The page ids must not collide with item ids.
    const parts = templatePartsOf([
      item({ id: 5, scheduleTemplate: { kind: 'programme' }, order: 0 }),
      item({ id: 9, legacyPartId: 5, order: 1 }),
    ])
    expect(parts.map(part => [part.id, part.templateItemId])).toEqual([
      [-5, 5],
      [5, 9],
    ])
  })

  it('keeps an item with no old row after the ones that have one at its position, then by item id', () => {
    const parts = templatePartsOf([
      item({ id: 9, scheduleTemplate: { kind: 'programme' }, order: 1 }),
      item({ id: 4, legacyPartId: 6, order: 1 }),
      item({ id: 3, scheduleTemplate: { kind: 'programme' }, order: 1 }),
      item({ id: 8, legacyPartId: 2, order: 0 }),
    ])
    expect(parts.map(part => part.templateItemId)).toEqual([8, 4, 3, 9])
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
    const parts = templatePartsOf([item({ id: 1, legacyServiceId: 3, key: 'sono' }), item({ id: 2, legacyPartId: 4 })])
    expect(parts.map(part => part.templateItemId)).toEqual([2])
  })
})

describe('templateServicesOf', () => {
  it('projects the duties with the old row’s id and the item’s own, holders, roles without a slot', () => {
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
      id: 8,
      templateItemId: 40,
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
        { key: null, scheduleTemplate: null },
        { key: null, scheduleTemplate: null },
        { key: 'sono', scheduleTemplate: null },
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
      items: [item({ id: 1, legacyPartId: 4 }), item({ id: 2, legacyServiceId: 6, key: 'sono' })],
    })
    expect(row).toMatchObject({
      id: 3,
      name: 'Semaine',
      parts: [{ id: 4, templateItemId: 1 }],
      serviceParts: [{ id: 6, templateItemId: 2 }],
    })
    expect(row).not.toHaveProperty('items')
  })
})

describe('programmeCountsOf', () => {
  it('answers null for a kind that is not there', () => {
    expect(programmeCountsOf(null)).toBeNull()
  })
})
