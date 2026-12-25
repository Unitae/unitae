import { beforeEach, describe, expect, it, vi } from 'vitest'

// The template items of an archive: restored straight onto the template items, each filed under its schedule template
// of its sort, and an archived part or duty filed under a schedule template of the other sort refused.

const files: Record<string, unknown[]> = {}
vi.mock('./ndjson-archive', () => ({
  readNdjsonFile: (_zip: unknown, name: string) => Promise.resolve(files[name] ?? []),
  fallbackServiceOrders: () => new Map<number, number>(),
}))

const {
  importTemplateParts,
  importTemplateServiceParts,
  importTemplatePartAllowedRoles,
  importTemplateServicePartAllowedRoles,
} = await import('./import-template-items.server')
const { EntityIdMap } = await import('./data-transfer.type')

const created: Record<string, unknown>[] = []
const allowed: { data: unknown[] }[] = []
let kindOf: Record<number, string> = {}
const db = {
  scheduleTemplate: {
    findFirstOrThrow: vi.fn(({ where }: { where: { id: number } }) => Promise.resolve({ kind: kindOf[where.id] })),
  },
  templateItem: {
    create: vi.fn(({ data }: { data: Record<string, unknown> }) => {
      created.push(data)
      return Promise.resolve({ id: 500 + created.length })
    }),
  },
  templateItemAllowedRole: {
    createMany: vi.fn((args: { data: unknown[] }) => {
      allowed.push(args)
      return Promise.resolve({ count: args.data.length })
    }),
  },
}

function mapped() {
  const idMap = new EntityIdMap()
  idMap.set('programme-templates', 1, 10)
  idMap.set('schedule-templates', 7, 70)
  idMap.set('schedule-templates', 8, 80)
  idMap.set('roles', 3, 30)
  return idMap
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(files)) delete files[key]
  created.length = 0
  allowed.length = 0
  kindOf = { 70: 'programme', 80: 'duty' }
})

describe('importTemplateParts', () => {
  it('files each part under its schedule template, with its own columns', async () => {
    files['programme-template-parts'] = [
      {
        id: 4,
        name: 'Discours',
        section: 'Joyaux',
        track: '',
        trackOrder: null,
        order: 2,
        durationMin: 10,
        allowExternalSpeaker: true,
        templateId: 1,
        scheduleTemplateId: 7,
      },
    ]
    const idMap = mapped()
    await importTemplateParts({} as never, db as never, idMap, 1)
    expect(created).toEqual([
      expect.objectContaining({
        name: 'Discours',
        section: 'Joyaux',
        order: 2,
        durationMin: 10,
        allowExternalSpeaker: true,
        scheduleTemplateId: 70,
        // An archive up to 2.48 names neither.
        speakerLabel: null,
        readerLabel: null,
        congregationId: 1,
      }),
    ])
    expect(idMap.get('programme-template-parts', 4)).toBe(501)
  })

  it('refuses a part filed under a duty schedule template, and writes nothing', async () => {
    files['programme-template-parts'] = [
      {
        id: 4,
        name: 'Discours',
        section: '',
        track: '',
        order: 1,
        durationMin: null,
        allowExternalSpeaker: false,
        templateId: 1,
        scheduleTemplateId: 8,
      },
    ]
    await expect(importTemplateParts({} as never, db as never, mapped(), 1)).rejects.toThrow('duty schedule template')
    expect(created).toEqual([])
  })
})

describe('importTemplateServiceParts', () => {
  it('refuses a duty filed under a programme schedule template', async () => {
    files['programme-template-service-roles'] = [
      { id: 9, name: 'Sono', key: 'sono', order: 1, templateId: 1, scheduleTemplateId: 7 },
    ]
    await expect(importTemplateServiceParts({} as never, db as never, mapped(), 1)).rejects.toThrow(
      'programme schedule template',
    )
    expect(created).toEqual([])
  })

  it('refuses a duty with no catalogue key: unfiled, it would be read as a part, and writes nothing', async () => {
    files['programme-template-service-roles'] = [{ id: 9, name: 'Sono', key: '', order: 1, templateId: 1 }]
    await expect(importTemplateServiceParts({} as never, db as never, mapped(), 1)).rejects.toThrow('no key')
    expect(created).toEqual([])
  })

  it('refuses a duty filed under a duty schedule template with no key too: the key is what makes it a duty', async () => {
    files['programme-template-service-roles'] = [
      { id: 9, name: 'Sono', order: 1, templateId: 1, scheduleTemplateId: 8 },
    ]
    await expect(importTemplateServiceParts({} as never, db as never, mapped(), 1)).rejects.toThrow('no key')
    expect(created).toEqual([])
  })

  it('files a duty under its duty schedule template, keyed by its catalogue key', async () => {
    files['programme-template-service-roles'] = [
      { id: 9, name: 'Sono', key: 'sono', order: 1, templateId: 1, scheduleTemplateId: 8 },
    ]
    const idMap = mapped()
    await importTemplateServiceParts({} as never, db as never, idMap, 1)
    expect(created).toEqual([expect.objectContaining({ name: 'Sono', key: 'sono', scheduleTemplateId: 80 })])
    expect(idMap.get('programme-template-service-roles', 9)).toBe(501)
  })
})

describe('the allowed roles of a template item', () => {
  it('gives a speaker the main slot and a reader the second one', async () => {
    files['programme-template-part-allowed-roles'] = [
      { partId: 4, roleId: 3, asKind: 'speaker' },
      { partId: 4, roleId: 3, asKind: 'reader' },
    ]
    const idMap = mapped()
    idMap.set('programme-template-parts', 4, 501)
    await importTemplatePartAllowedRoles({} as never, db as never, idMap, 1)
    expect(allowed).toEqual([
      expect.objectContaining({
        data: [
          { itemId: 501, roleId: 30, slot: 'main', congregationId: 1 },
          { itemId: 501, roleId: 30, slot: 'second', congregationId: 1 },
        ],
      }),
    ])
  })

  it('refuses a kind the app does not know, as the database did', async () => {
    files['programme-template-part-allowed-roles'] = [{ partId: 4, roleId: 3, asKind: 'chair' }]
    const idMap = mapped()
    idMap.set('programme-template-parts', 4, 501)
    await expect(importTemplatePartAllowedRoles({} as never, db as never, idMap, 1)).rejects.toThrow(
      'unknown allowed-role kind',
    )
  })

  it('gives a duty its main slot', async () => {
    files['programme-template-service-role-allowed-roles'] = [{ servicePartId: 9, roleId: 3 }]
    const idMap = mapped()
    idMap.set('programme-template-service-roles', 9, 502)
    await importTemplateServicePartAllowedRoles({} as never, db as never, idMap, 1)
    expect(allowed).toEqual([
      expect.objectContaining({ data: [{ itemId: 502, roleId: 30, slot: 'main', congregationId: 1 }] }),
    ])
  })
})
