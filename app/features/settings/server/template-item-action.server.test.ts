import { beforeEach, describe, expect, it, vi } from 'vitest'

// A template's items, written from its page or from « Modèles de planning »: a part or a service of another template
// is refused, and an intent that is not an item's is left to the caller. The form names an item by its id
// (`templateItemId`); a previous image's page names the old row's id (`partId` / `roleId`), translated by templateOfItem
// to the item it mirrors, the one legacy path. The writers take item ids (plan 9c). Writes land in a list.

// Each item's id is far from its old row's id, so a test shows which one a form named.
const { writes, own } = vi.hoisted(() => ({
  writes: [] as string[],
  own: new Map<string, { id: number }>(),
}))

vi.mock('~/features/events/index.server', () => ({
  templateOfItem: vi.fn(
    (_db: unknown, posted: { templateItemId?: number | null; legacyId?: number | null }, kind: string) => {
      const key =
        posted.templateItemId != null ? `${kind}:item:${posted.templateItemId}` : `${kind}:legacy:${posted.legacyId}`
      return Promise.resolve(own.get(key) ?? null)
    },
  ),
  upsertTemplatePart: vi.fn((_db: unknown, templateId: number, part: { id?: number; name: string }) => {
    writes.push(`upsert-part ${templateId} ${part.id ?? 'new'} ${part.name}`)
    return Promise.resolve()
  }),
  deleteTemplatePart: vi.fn((_db: unknown, itemId: number) => {
    writes.push(`delete-part ${itemId}`)
    return Promise.resolve()
  }),
  upsertTemplateServicePart: vi.fn(
    (_db: unknown, templateId: number, service: { id?: number; key: string; holders?: object }) => {
      writes.push(
        [
          'upsert-service',
          templateId,
          service.id ?? 'new',
          service.key,
          service.holders && JSON.stringify(service.holders),
        ]
          .filter(Boolean)
          .join(' '),
      )
      return Promise.resolve()
    },
  ),
  deleteTemplateServicePart: vi.fn((_db: unknown, id: number) => {
    writes.push(`delete-service ${id}`)
    return Promise.resolve()
  }),
}))

const { handleTemplateItemAction } = await import('./template-item-action.server')

const ACTOR = { id: 7, congregationId: 1 }
const form = (fields: Record<string, string>) => {
  const formData = new FormData()
  for (const [name, value] of Object.entries(fields)) formData.set(name, value)
  return formData
}

// Items of this template: a part (111, mirroring the old row 11), a duty (121, old row 21), and an item whose id is the
// old row id of the part above (11), which a form naming the old row must not reach.
const OWNED = [
  { kind: 'part', id: 111, legacyId: 11 },
  { kind: 'service', id: 121, legacyId: 21 },
  { kind: 'part', id: 11, legacyId: 5 },
]

beforeEach(() => {
  writes.length = 0
  own.clear()
  for (const { kind, id, legacyId } of OWNED) {
    own.set(`${kind}:item:${id}`, { id })
    own.set(`${kind}:legacy:${legacyId}`, { id })
  }
})

describe('handleTemplateItemAction', () => {
  it('names an edited part by its item id, and hands the item id to the writer', async () => {
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', templateItemId: '111', partName: 'Discours' }),
      ACTOR,
    )
    await handleTemplateItemAction({} as never, 4, form({ intent: 'delete-part', templateItemId: '111' }), ACTOR)
    expect(writes).toEqual(['upsert-part 4 111 Discours', 'delete-part 111'])
  })

  it('takes the item a form names under the new name, whatever the old id beside it names', async () => {
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', templateItemId: '11', partId: '111', partName: 'Discours' }),
      ACTOR,
    )
    expect(writes).toEqual(['upsert-part 4 11 Discours'])
  })

  it('resolves a previous image’s old row id through its legacy key, the one legacy path', async () => {
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', partId: '11', partName: 'Discours' }),
      ACTOR,
    )
    expect(writes).toEqual(['upsert-part 4 111 Discours'])
  })

  it('refuses a page id of a direct item (negative) sent as the old row, with nothing written', async () => {
    const refused = await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', partId: '-111', partName: 'Discours' }),
      ACTOR,
    )
    expect(refused?.kind).toBe('refused')
    expect(writes).toEqual([])
  })

  it('refuses an item id that is not one of this template’s, with nothing written', async () => {
    const refused = await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'delete-part', templateItemId: '1111' }),
      ACTOR,
    )
    expect(refused?.kind).toBe('refused')
    expect(writes).toEqual([])
  })

  it('adds a part, and edits or deletes one of this template', async () => {
    await handleTemplateItemAction({} as never, 4, form({ intent: 'upsert-part', partName: 'Prière' }), ACTOR)
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', templateItemId: '111', partName: 'Discours' }),
      ACTOR,
    )
    const deleted = await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'delete-part', templateItemId: '111' }),
      ACTOR,
    )
    expect(writes).toEqual(['upsert-part 4 new Prière', 'upsert-part 4 111 Discours', 'delete-part 111'])
    expect(deleted?.kind).toBe('saved')
  })

  it('refuses a part or a service of another template, writing nothing', async () => {
    const results = await Promise.all([
      handleTemplateItemAction(
        {} as never,
        4,
        form({ intent: 'upsert-part', templateItemId: '12', partName: 'X' }),
        ACTOR,
      ),
      handleTemplateItemAction({} as never, 4, form({ intent: 'delete-part', templateItemId: '12' }), ACTOR),
      handleTemplateItemAction({} as never, 4, form({ intent: 'delete-service-role', roleId: '22' }), ACTOR),
      handleTemplateItemAction(
        {} as never,
        4,
        form({ intent: 'upsert-service-role', templateItemId: '22', roleName: 'Sono' }),
        ACTOR,
      ),
    ])
    expect(results.map(result => result?.kind)).toEqual(['refused', 'refused', 'refused', 'refused'])
    expect(writes).toEqual([])
  })

  it('keys a new service from its name', async () => {
    await handleTemplateItemAction({} as never, 4, form({ intent: 'upsert-service-role', roleName: 'Sono 2' }), ACTOR)
    expect(writes).toEqual(['upsert-service 4 new sono-2'])
  })

  it('passes on what a service may go to, when its form asks', async () => {
    const fields = { intent: 'upsert-service-role', roleName: 'Sono', asksHolders: '1', allowsGroup: 'on' }
    await handleTemplateItemAction({} as never, 4, form(fields), ACTOR)
    expect(writes).toEqual(['upsert-service 4 new sono {"allowsGroup":true,"allowsText":false}'])
  })

  it('leaves an intent that is not an item’s to the caller', async () => {
    expect(await handleTemplateItemAction({} as never, 4, form({ intent: 'duplicate' }), ACTOR)).toBeUndefined()
    expect(writes).toEqual([])
  })
})
