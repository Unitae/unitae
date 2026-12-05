import { beforeEach, describe, expect, it, vi } from 'vitest'

// A template's items, written from its page or from « Modèles de planning »: a part or a service of another template
// is refused, and an intent that is not an item's is left to the caller. The form names an item by its id
// (`templateItemId`) or by the old row's id of a previous image (`partId` / `roleId`), translated by templateOfItem to
// the old row the writers take. Writes land in an in-memory list.

// Each item's id is far from its old row's id, so a test shows which one a form named.
const { writes, own } = vi.hoisted(() => ({
  writes: [] as string[],
  own: new Map<string, { id: number; legacyId: number }>(),
}))

vi.mock('~/features/events/index.server', () => ({
  templateOfItem: vi.fn((_db: unknown, posted: { itemId?: number | null; legacyId?: number | null }, kind: string) => {
    const key = posted.itemId != null ? `${kind}:item:${posted.itemId}` : `${kind}:legacy:${posted.legacyId}`
    return Promise.resolve(own.get(key) ?? null)
  }),
  upsertTemplatePart: vi.fn((_db: unknown, templateId: number, part: { id?: number; name: string }) => {
    writes.push(`upsert-part ${templateId} ${part.id ?? 'new'} ${part.name}`)
    return Promise.resolve()
  }),
  deleteTemplatePart: vi.fn((_db: unknown, partId: number) => {
    writes.push(`delete-part ${partId}`)
    return Promise.resolve()
  }),
  upsertTemplateServicePart: vi.fn((_db: unknown, templateId: number, service: { key: string; holders?: object }) => {
    writes.push(
      ['upsert-service', templateId, service.key, service.holders && JSON.stringify(service.holders)]
        .filter(Boolean)
        .join(' '),
    )
    return Promise.resolve()
  }),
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

const OWNED = [
  { kind: 'part', id: 111, legacyId: 11 },
  { kind: 'service', id: 121, legacyId: 21 },
  // An item whose id is the old row id of the part above: a form naming the old row must not reach it.
  { kind: 'part', id: 11, legacyId: 5 },
]

beforeEach(() => {
  writes.length = 0
  own.clear()
  for (const { kind, id, legacyId } of OWNED) {
    own.set(`${kind}:item:${id}`, { id, legacyId })
    own.set(`${kind}:legacy:${legacyId}`, { id, legacyId })
  }
})

describe('handleTemplateItemAction', () => {
  it('names an edited part by its item id, and writes the old row it mirrors', async () => {
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', templateItemId: '111', partName: 'Discours' }),
      ACTOR,
    )
    await handleTemplateItemAction({} as never, 4, form({ intent: 'delete-part', templateItemId: '111' }), ACTOR)
    expect(writes).toEqual(['upsert-part 4 11 Discours', 'delete-part 11'])
  })

  it('takes the item a form names under the new name, whatever the old id beside it names', async () => {
    await handleTemplateItemAction(
      {} as never,
      4,
      form({ intent: 'upsert-part', templateItemId: '11', partId: '111', partName: 'Discours' }),
      ACTOR,
    )
    expect(writes).toEqual(['upsert-part 4 5 Discours'])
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
      form({ intent: 'upsert-part', partId: '11', partName: 'Discours' }),
      ACTOR,
    )
    const deleted = await handleTemplateItemAction({} as never, 4, form({ intent: 'delete-part', partId: '11' }), ACTOR)
    expect(writes).toEqual(['upsert-part 4 new Prière', 'upsert-part 4 11 Discours', 'delete-part 11'])
    expect(deleted?.kind).toBe('saved')
  })

  it('refuses a part or a service of another template, writing nothing', async () => {
    const results = await Promise.all([
      handleTemplateItemAction({} as never, 4, form({ intent: 'upsert-part', partId: '12', partName: 'X' }), ACTOR),
      handleTemplateItemAction({} as never, 4, form({ intent: 'delete-part', partId: '12' }), ACTOR),
      handleTemplateItemAction({} as never, 4, form({ intent: 'delete-service-role', roleId: '22' }), ACTOR),
      handleTemplateItemAction(
        {} as never,
        4,
        form({ intent: 'upsert-service-role', roleId: '22', roleName: 'Sono' }),
        ACTOR,
      ),
    ])
    expect(results.map(result => result?.kind)).toEqual(['refused', 'refused', 'refused', 'refused'])
    expect(writes).toEqual([])
  })

  it('keys a new service from its name', async () => {
    await handleTemplateItemAction({} as never, 4, form({ intent: 'upsert-service-role', roleName: 'Sono 2' }), ACTOR)
    expect(writes).toEqual(['upsert-service 4 sono-2'])
  })

  it('passes on what a service may go to, when its form asks', async () => {
    const fields = { intent: 'upsert-service-role', roleName: 'Sono', asksHolders: '1', allowsGroup: 'on' }
    await handleTemplateItemAction({} as never, 4, form(fields), ACTOR)
    expect(writes).toEqual(['upsert-service 4 sono {"allowsGroup":true,"allowsText":false}'])
  })

  it('leaves an intent that is not an item’s to the caller', async () => {
    expect(await handleTemplateItemAction({} as never, 4, form({ intent: 'duplicate' }), ACTOR)).toBeUndefined()
    expect(writes).toEqual([])
  })
})
