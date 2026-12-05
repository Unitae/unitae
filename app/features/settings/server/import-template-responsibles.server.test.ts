import { beforeEach, describe, expect, it, vi } from 'vitest'

const files: Record<string, unknown[]> = {}
const readNdjsonFile = vi.fn(async (_zip: unknown, name: string) => files[name] ?? [])
vi.mock('./ndjson-archive', () => ({ readNdjsonFile }))
/** The archive's kinds: 1 restored, 2 not (a day-off one, say). */
const KINDS = [{ id: 1 }, { id: 2 }]

const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
const { EntityIdMap } = await import('./data-transfer.type')

// An archive's type-level responsibles, read and handed on, never written (plan 9a): the settle step gives them to the
// schedule templates of an archive carrying none.
describe('importTemplateResponsibles', () => {
  let idMap: InstanceType<typeof EntityIdMap>
  beforeEach(() => {
    files['programme-templates'] = KINDS
    files['programme-template-responsibles'] = []
    idMap = new EntityIdMap()
    idMap.set('programme-templates', 1, 10)
    idMap.set('roles', 7, 70)
    idMap.set('roles', 8, 80)
  })

  it('hands on each restored kind’s programme and services responsibles, by restored ids', async () => {
    files['programme-template-responsibles'] = [
      { id: 1, templateId: 1, roleId: 7, scope: 'programme' },
      { id: 2, templateId: 1, roleId: 8, scope: 'service' },
    ]
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([[10, { programme: 70, service: 80 }]])
  })

  it('takes a row with no scope, or one this version does not know, for the programme’s (2.7, before 2.8)', async () => {
    files['programme-template-responsibles'] = [{ id: 1, templateId: 1, roleId: 7, scope: 'territories' }]
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([
      [10, { programme: 70, service: null }],
    ])
  })

  it('leaves out a row naming a person (before 2.7), a kind or a role that did not come back', async () => {
    files['programme-template-responsibles'] = [
      { id: 1, templateId: 1, userId: 3 },
      { id: 2, templateId: 9, roleId: 7 },
      { id: 3, templateId: 1, roleId: 99 },
    ]
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([
      [10, { programme: null, service: null }],
    ])
  })

  // Every kind the archive restored is listed, a kind naming none with none: the settle step gives responsibles to
  // those only, never to a kind of the congregation's own the archive does not carry.
  it('lists every restored kind, those naming no responsible with none, and no kind left out of the restore', async () => {
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([
      [10, { programme: null, service: null }],
    ])
  })
})
