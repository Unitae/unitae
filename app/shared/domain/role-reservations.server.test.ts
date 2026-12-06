import { describe, expect, it } from 'vitest'
import { TEMPLATE_PART_ITEMS } from '~/features/events/server/template-item-reads.server'
import { findSoleReservations, hasSoleReservations } from './role-reservations.server'

// What a role alone reserves: a board section only it may read, a part or a service only it may take, a territory
// kind only it may hold. An empty list means "everyone" in each of those places, so deleting that role would open them.

const ROLE = 9
const CONGREGATION = 10

interface Slot {
  slotId: number
  roleId: number
  asKind?: string
}

/** A table of allowed roles answering `findMany` (with the slot it names) and `groupBy` counts per slot. */
function allowedTable(
  rows: Slot[],
  slotKey: string,
  describeSlot: (slotId: number) => Record<string, unknown>,
  kindKey: 'asKind' | 'slot' = 'asKind',
) {
  return {
    findMany: async ({ where }: { where: { roleId: number } }) =>
      rows
        .filter(row => row.roleId === where.roleId)
        .map(row => ({ [slotKey]: row.slotId, [kindKey]: row.asKind, ...describeSlot(row.slotId) })),
    groupBy: async ({ where }: { where: Record<string, { in: number[] }> }) => {
      const ids = where[slotKey]?.in ?? []
      const counts = new Map<string, { slot: number; asKind?: string; count: number }>()
      for (const row of rows.filter(r => ids.includes(r.slotId))) {
        const key = `${row.slotId}|${row.asKind ?? ''}`
        const entry = counts.get(key) ?? { slot: row.slotId, asKind: row.asKind, count: 0 }
        entry.count += 1
        counts.set(key, entry)
      }
      return [...counts.values()].map(e => ({ [slotKey]: e.slot, [kindKey]: e.asKind, _count: { roleId: e.count } }))
    },
  }
}

/** The template items' allowed roles, as the read finds them: a part's by kind (`item` filter) and a duty's. */
function templateItemRoles(tables: Partial<Record<string, Slot[]>>) {
  const partIds = new Set((tables.parts ?? []).map(row => row.slotId))
  const rows = [
    ...(tables.parts ?? []).map(row => ({
      itemId: row.slotId,
      roleId: row.roleId,
      slot: row.asKind === 'reader' ? 'second' : 'main',
    })),
    ...(tables.services ?? []).map(row => ({ itemId: row.slotId, roleId: row.roleId, slot: 'main' })),
  ]
  const describeItem = (id: number) =>
    partIds.has(id)
      ? {
          name: `Part ${id}`,
          // A schedule template a type uses is named after its first type; one no type uses, after itself (9e-1).
          scheduleTemplate: {
            name: id >= 50 ? 'Visite' : 'Programme de semaine',
            kind: 'programme',
            eventKinds: id >= 50 ? [] : [{ eventKind: { name: 'Réunion de semaine' } }],
          },
        }
      : {
          name: `Service ${id}`,
          scheduleTemplate: {
            name: null,
            kind: 'duty',
            eventKinds: id >= 50 ? [] : [{ eventKind: { name: 'Réunion du week-end' } }],
          },
        }
  const ofKind = (itemId: number, item: unknown) =>
    item === TEMPLATE_PART_ITEMS ? partIds.has(itemId) : !partIds.has(itemId)
  return {
    findMany: async ({ where }: { where: { roleId: number; item: unknown } }) =>
      rows
        .filter(row => row.roleId === where.roleId && ofKind(row.itemId, where.item))
        .map(row => ({ itemId: row.itemId, slot: row.slot, item: describeItem(row.itemId) })),
    groupBy: async ({ by, where }: { by: string[]; where: { itemId: { in: number[] } } }) => {
      const counts = new Map<string, Record<string, unknown>>()
      for (const row of rows.filter(r => where.itemId.in.includes(r.itemId))) {
        const key = by.includes('slot') ? `${row.itemId}|${row.slot}` : `${row.itemId}`
        const entry = counts.get(key) ?? {
          itemId: row.itemId,
          ...(by.includes('slot') ? { slot: row.slot } : {}),
          _count: { roleId: 0 },
        }
        ;(entry._count as { roleId: number }).roleId += 1
        counts.set(key, entry)
      }
      return [...counts.values()]
    },
  }
}

function db(tables: Partial<Record<string, Slot[]>>) {
  return {
    boardSectionVisibilityRole: allowedTable(tables.sections ?? [], 'sectionId', id => ({
      section: { name: `Section ${id}` },
    })),
    territoryKindAllowedRole: allowedTable(tables.kinds ?? [], 'kindId', id => ({
      kind: { key: `kind-${id}`, name: id === 1 ? null : `Kind ${id}` },
    })),
    // The template items (plan 9b): a part's slots by slot, a duty's by its one list. From 50 on, the items of a
    // schedule template no kind uses (6a-1c-2): named, or a duties one left unnamed.
    templateItemAllowedRole: templateItemRoles(tables),
    // A programme's parts and duties are items (plan T12): a speaker is the main slot, a reader the second, a duty's
    // single list the main slot. Duties take ids of their own, apart from the parts'.
    itemAllowedRole: allowedTable(
      [
        ...(tables.eventParts ?? []).map(row => ({ ...row, asKind: row.asKind === 'reader' ? 'second' : 'main' })),
        ...(tables.eventServices ?? []).map(row => ({ ...row, slotId: 1000 + row.slotId, asKind: 'main' })),
      ],
      'itemId',
      () => ({}),
      'slot',
    ),
  } as never
}

describe('findSoleReservations', () => {
  it('names a board section only this role may read', async () => {
    const found = await findSoleReservations(
      db({
        sections: [
          { slotId: 1, roleId: ROLE },
          { slotId: 2, roleId: ROLE },
          { slotId: 2, roleId: 3 },
        ],
      }),
      ROLE,
      CONGREGATION,
    )
    expect(found.sections).toEqual(['Section 1'])
  })

  it('names a territory kind only this role may hold, with its key for a built-in label', async () => {
    const found = await findSoleReservations(db({ kinds: [{ slotId: 1, roleId: ROLE }] }), ROLE, CONGREGATION)
    expect(found.territoryKinds).toEqual([{ key: 'kind-1', name: null }])
  })

  it('counts a part slot as reserved per speaker or reader, not per part', async () => {
    const found = await findSoleReservations(
      db({
        parts: [
          { slotId: 5, roleId: ROLE, asKind: 'speaker' },
          { slotId: 5, roleId: 3, asKind: 'speaker' },
          { slotId: 5, roleId: ROLE, asKind: 'reader' },
        ],
      }),
      ROLE,
      CONGREGATION,
    )
    expect(found.templateSlots).toEqual([{ template: 'Réunion de semaine', name: 'Part 5' }])
  })

  it('names template services and counts the programmes’ own parts and services', async () => {
    const found = await findSoleReservations(
      db({
        services: [{ slotId: 7, roleId: ROLE }],
        eventParts: [
          { slotId: 20, roleId: ROLE, asKind: 'speaker' },
          { slotId: 21, roleId: ROLE, asKind: 'speaker' },
          { slotId: 21, roleId: 3, asKind: 'speaker' },
        ],
        eventServices: [{ slotId: 30, roleId: ROLE }],
      }),
      ROLE,
      CONGREGATION,
    )
    expect(found.templateSlots).toEqual([{ template: 'Réunion du week-end', name: 'Service 7' }])
    expect(found.programmeSlots).toBe(2)
  })

  it('names an item of a schedule template no kind uses by that template, an unnamed one by its kind', async () => {
    const found = await findSoleReservations(
      db({ parts: [{ slotId: 50, roleId: ROLE, asKind: 'speaker' }], services: [{ slotId: 60, roleId: ROLE }] }),
      ROLE,
      CONGREGATION,
    )
    expect(found.templateSlots).toEqual([
      { template: 'Visite', name: 'Part 50' },
      { template: 'Services', name: 'Service 60' },
    ])
  })

  it('finds nothing for a role that shares every place it is named in', async () => {
    const found = await findSoleReservations(
      db({
        sections: [
          { slotId: 1, roleId: ROLE },
          { slotId: 1, roleId: 3 },
        ],
      }),
      ROLE,
      CONGREGATION,
    )
    expect(hasSoleReservations(found)).toBe(false)
  })
})
