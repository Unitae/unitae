import { describe, expect, it } from 'vitest'
import { parseProgrammeDynamicConfig, readStoredProgrammeConfig, submittedDynamicConfig } from './dynamic-config.schema'

// A programme document's configuration, in either shape (6c).
describe('parseProgrammeDynamicConfig', () => {
  // What shows is the schedules chosen: « parts » or « services » off would hide what the document chose.
  it('reads a document choosing its schedules as its types showing parts and services, by date', () => {
    const config = parseProgrammeDynamicConfig({
      kinds: [
        { kindId: 3, scheduleTemplateIds: [11], scheduleNames: ['Visioconférence'], scheduleKeys: ['programme'] },
      ],
    })

    expect(config).toEqual({
      templates: [
        {
          templateId: 3,
          parts: true,
          services: true,
          schedules: { templateIds: [11], names: ['Visioconférence'], keys: ['programme'] },
        },
      ],
      groupBy: 'date',
    })
  })

  it('reads an older document as it was saved', () => {
    const older = {
      templates: [{ templateId: 3, parts: false, services: true, dutyTemplates: [11] }],
      groupBy: 'template',
    }

    expect(parseProgrammeDynamicConfig(older)).toEqual(older)
  })
})

describe('readStoredProgrammeConfig', () => {
  // One entry that doesn't read leaves the list, never the whole configuration: the document would show nothing, its
  // form fall back to everything, and the next save overwrite the choice.
  it('drops an entry it cannot read, and keeps the rest of the choice', () => {
    const read = readStoredProgrammeConfig({
      kinds: [{ kindId: 3, scheduleTemplateIds: [11, 'x'], scheduleNames: ['Visioconférence', '', 'y'.repeat(1200)] }],
    })

    expect(read).toEqual({
      shape: 'schedules',
      config: {
        kinds: [{ kindId: 3, scheduleTemplateIds: [11], scheduleNames: ['Visioconférence'], scheduleKeys: [] }],
      },
    })
  })

  it('reads nothing from a configuration of neither shape', () => {
    expect(readStoredProgrammeConfig({ templates: 'x' })).toBeNull()
  })
})

// What the form submits is stored only when it reads: a programme's in the shape its form writes, cleaned (#715 review).
describe('submittedDynamicConfig', () => {
  it('keeps a programme’s chosen schedules, cleaned of what doesn’t read', () => {
    const raw = JSON.stringify({ kinds: [{ kindId: 3, scheduleTemplateIds: [11, 'x'], scheduleNames: [' Visio '] }] })

    expect(submittedDynamicConfig('programme', raw)).toEqual({
      kinds: [{ kindId: 3, scheduleTemplateIds: [11], scheduleNames: ['Visio'], scheduleKeys: [] }],
    })
  })

  it('stores nothing for a programme sent in the older shape, or not as JSON', () => {
    const older = JSON.stringify({ templates: [{ templateId: 3, parts: true, services: true }], groupBy: 'date' })

    expect(submittedDynamicConfig('programme', older)).toBeUndefined()
    expect(submittedDynamicConfig('programme', '{nope')).toBeUndefined()
    expect(submittedDynamicConfig('programme', undefined)).toBeUndefined()
  })

  it('keeps another type’s configuration as it is', () => {
    expect(submittedDynamicConfig('organigram', '{"anything":1}')).toEqual({ anything: 1 })
  })
})
