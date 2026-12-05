import { beforeEach, describe, expect, it, vi } from 'vitest'

const readNdjsonFile = vi.fn()
vi.mock('./ndjson-archive', () => ({ readNdjsonFile }))

const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
const { EntityIdMap } = await import('./data-transfer.type')

// An archive's type-level responsibles, read and handed on, never written (plan 9a): the settle step gives them to the
// schedule templates of an archive carrying none.
describe('importTemplateResponsibles', () => {
  let idMap: InstanceType<typeof EntityIdMap>
  beforeEach(() => {
    readNdjsonFile.mockReset()
    idMap = new EntityIdMap()
    idMap.set('programme-templates', 1, 10)
    idMap.set('roles', 7, 70)
    idMap.set('roles', 8, 80)
  })

  it('hands on each restored kind’s programme and services responsibles, by restored ids', async () => {
    readNdjsonFile.mockResolvedValue([
      { id: 1, templateId: 1, roleId: 7, scope: 'programme' },
      { id: 2, templateId: 1, roleId: 8, scope: 'service' },
    ])
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([[10, { programme: 70, service: 80 }]])
  })

  it('takes a row with no scope, or one this version does not know, for the programme’s (2.7, before 2.8)', async () => {
    readNdjsonFile.mockResolvedValue([{ id: 1, templateId: 1, roleId: 7, scope: 'territories' }])
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([
      [10, { programme: 70, service: null }],
    ])
  })

  it('leaves out a row naming a person (before 2.7), a kind or a role that did not come back', async () => {
    readNdjsonFile.mockResolvedValue([
      { id: 1, templateId: 1, userId: 3 },
      { id: 2, templateId: 9, roleId: 7 },
      { id: 3, templateId: 1, roleId: 99 },
    ])
    expect([...(await importTemplateResponsibles({} as never, idMap))]).toEqual([])
  })
})
