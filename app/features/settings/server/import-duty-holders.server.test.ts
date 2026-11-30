import { beforeEach, describe, expect, it, vi } from 'vitest'

// A duty's group or text holder, and whether a duty may take one (archive 2.28, spec D13, D61), restored onto the
// rows the import has just made: template items through their template service, items through their meeting service.

const files: Record<string, unknown[]> = {}
vi.mock('./ndjson-archive', () => ({
  readNdjsonFile: (_zip: unknown, name: string) => Promise.resolve(files[name] ?? []),
}))

const { importDutyHolders } = await import('./import-duty-holders.server')
const { EntityIdMap } = await import('./data-transfer.type')

const db = {
  templateItem: { updateMany: vi.fn() },
  item: { updateMany: vi.fn() },
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(files)) delete files[key]
})

function mapped() {
  const idMap = new EntityIdMap()
  idMap.set('programme-template-service-roles', 3, 30)
  idMap.set('programme-service-role-assignments', 5, 50)
  idMap.set('programme-service-role-assignments', 6, 60)
  idMap.set('publisher-groups', 9, 90)
  return idMap
}

describe('importDutyHolders', () => {
  it('restores the holder kinds onto template items and items, and a group or text holder through the restored groups', async () => {
    files['programme-template-service-roles'] = [{ id: 3, allowsGroup: true, allowsText: false }]
    files['programme-service-role-assignments'] = [
      { id: 5, allowsGroup: true, allowsText: true, assigneeId: null, assigneeGroupId: 9, assigneeText: null },
      {
        id: 6,
        allowsGroup: false,
        allowsText: true,
        assigneeId: null,
        assigneeGroupId: null,
        assigneeText: 'Vénissieux',
      },
    ]
    await importDutyHolders({} as never, db as never, mapped(), 1)
    expect(db.templateItem.updateMany).toHaveBeenCalledWith({
      where: { legacyServiceId: 30, congregationId: 1 },
      data: { allowsGroup: true, allowsText: false },
    })
    expect(db.item.updateMany.mock.calls.map(([args]) => args)).toEqual([
      {
        where: { legacyServiceId: 50, congregationId: 1 },
        data: { allowsGroup: true, allowsText: true, assigneeGroupId: 90, assigneeText: null },
      },
      {
        where: { legacyServiceId: 60, congregationId: 1 },
        data: { allowsGroup: false, allowsText: true, assigneeGroupId: null, assigneeText: 'Vénissieux' },
      },
    ])
  })

  it('touches nothing for an older archive, a row not restored, or one with nothing to say', async () => {
    files['programme-template-service-roles'] = [{ id: 3 }, { id: 4, allowsGroup: true, allowsText: true }]
    files['programme-service-role-assignments'] = [
      { id: 5, assigneeId: 2 },
      { id: 6, allowsGroup: false, allowsText: false, assigneeId: null, assigneeGroupId: null, assigneeText: null },
      { id: 7, allowsGroup: true, allowsText: true, assigneeGroupId: 9 },
    ]
    await importDutyHolders({} as never, db as never, mapped(), 1)
    expect(db.templateItem.updateMany).not.toHaveBeenCalled()
    expect(db.item.updateMany).not.toHaveBeenCalled()
  })

  it('leaves a group that did not come back unheld, and never a group beside a person', async () => {
    files['programme-service-role-assignments'] = [
      { id: 5, allowsGroup: true, allowsText: false, assigneeId: null, assigneeGroupId: 8, assigneeText: null },
      { id: 6, allowsGroup: true, allowsText: false, assigneeId: 4, assigneeGroupId: 9, assigneeText: null },
    ]
    await importDutyHolders({} as never, db as never, mapped(), 1)
    expect(db.item.updateMany.mock.calls.map(([args]) => args.data)).toEqual([
      { allowsGroup: true, allowsText: false, assigneeGroupId: null, assigneeText: null },
      { allowsGroup: true, allowsText: false, assigneeGroupId: null, assigneeText: null },
    ])
  })
})
