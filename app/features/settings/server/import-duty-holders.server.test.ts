import { beforeEach, describe, expect, it, vi } from 'vitest'

// A duty's group or text holder, and whether a duty may take one (archive 2.33, spec D13, D61), restored onto the
// rows the import has just made: template items through their template service, items through their meeting service.

const files: Record<string, unknown[]> = {}
const warn = vi.fn()
vi.mock('~/shared/infra/logger.server', () => ({ createLogger: () => ({ warn, info: vi.fn() }) }))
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

  // A restore keeps what the app would save, by its own rules, and names what it leaves out.
  it('leaves out, and logs, every holder the app would not save, never stopping', async () => {
    const duty = (id: number, holder: object) => ({
      id,
      allowsGroup: true,
      allowsText: true,
      assigneeId: null,
      ...holder,
    })
    const idMap = mapped()
    for (const id of [10, 11, 12, 13, 14]) idMap.set('programme-service-role-assignments', id, id * 10)
    files['programme-service-role-assignments'] = [
      duty(5, { assigneeGroupId: 8 }), // a group that did not come back
      duty(6, { assigneeId: 4, assigneeGroupId: 9 }), // a group beside a person
      duty(10, { assigneeText: ' \u200B ' }), // blank once cleaned
      duty(11, { assigneeText: 42 }), // not text
      duty(12, { assigneeText: `  ${'x'.repeat(121)} ` }), // longer than the form takes
      duty(13, { assigneeText: '  Assemblée\u200B de Vénissieux ' }), // kept, cleaned
      duty(14, { assigneeId: 4, assigneeText: 'Vénissieux' }), // a text beside a person
    ]
    await importDutyHolders({} as never, db as never, idMap, 1)
    expect(db.item.updateMany.mock.calls.map(([args]) => [args.where.legacyServiceId, args.data])).toEqual([
      [50, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
      [60, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
      [100, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
      [110, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
      [120, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
      [130, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: 'Assemblée de Vénissieux' }],
      [140, { allowsGroup: true, allowsText: true, assigneeGroupId: null, assigneeText: null }],
    ])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][1]).toEqual({
      congregationId: 1,
      skipped: [
        { id: 5, why: 'group that did not come back' },
        { id: 6, why: 'group beside a person' },
        { id: 10, why: 'blank or non-text value' },
        { id: 11, why: 'blank or non-text value' },
        { id: 12, why: 'text longer than 120' },
        { id: 14, why: 'text beside a person' },
      ],
    })
  })

  // What a duty allows may change after it was given (D61): the app keeps its holder, and so does a restore.
  it('keeps a group and a text the duty no longer allows', async () => {
    const idMap = mapped()
    idMap.set('programme-service-role-assignments', 7, 70)
    files['programme-service-role-assignments'] = [
      { id: 5, allowsGroup: false, allowsText: true, assigneeId: null, assigneeGroupId: 9 },
      { id: 7, allowsGroup: true, allowsText: false, assigneeId: null, assigneeText: 'Vénissieux' },
    ]
    await importDutyHolders({} as never, db as never, idMap, 1)
    expect(db.item.updateMany.mock.calls.map(([args]) => args.data)).toEqual([
      { allowsGroup: false, allowsText: true, assigneeGroupId: expect.any(Number), assigneeText: null },
      { allowsGroup: true, allowsText: false, assigneeGroupId: null, assigneeText: 'Vénissieux' },
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it('keeps a text of exactly the longest length', async () => {
    files['programme-service-role-assignments'] = [
      { id: 5, allowsGroup: false, allowsText: true, assigneeId: null, assigneeText: ` ${'x'.repeat(120)} ` },
    ]
    await importDutyHolders({} as never, db as never, mapped(), 1)
    expect(db.item.updateMany.mock.calls[0]?.[0].data.assigneeText).toBe('x'.repeat(120))
    expect(warn).not.toHaveBeenCalled()
  })

  it('logs nothing when every holder is kept', async () => {
    files['programme-service-role-assignments'] = [
      { id: 5, allowsGroup: true, allowsText: false, assigneeId: null, assigneeGroupId: 9 },
    ]
    await importDutyHolders({} as never, db as never, mapped(), 1)
    expect(warn).not.toHaveBeenCalled()
  })
})
