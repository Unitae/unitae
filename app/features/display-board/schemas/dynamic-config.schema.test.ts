import { describe, expect, it } from 'vitest'
import {
  parseEventsListConfig,
  parseProgrammeDynamicConfig,
  parseTableConfig,
  readStoredProgrammeConfig,
  submittedDynamicConfig,
} from './dynamic-config.schema'

// A programme document's configuration, in either shape.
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

  // Exact keys copied from schedules: a name with spaces around it reads back as it was stored.
  it('reads names as stored, spaces included', () => {
    const read = readStoredProgrammeConfig({
      kinds: [{ kindId: 3, scheduleTemplateIds: [], scheduleNames: ['Sono ', ' Accueil'], scheduleKeys: [] }],
    })

    expect(read?.shape === 'schedules' && read.config.kinds[0]?.scheduleNames).toEqual(['Sono ', ' Accueil'])
  })

  it('reads nothing from a configuration of neither shape', () => {
    expect(readStoredProgrammeConfig({ templates: 'x' })).toBeNull()
  })
})

// What the form submits is taken only when it reads back as sent: a programme's in the shape its form writes; anything
// else is refused, never stored cleaned nor silently ignored (#715 and #716 reviews).
describe('submittedDynamicConfig', () => {
  it('takes a programme’s chosen schedules that read back as sent', () => {
    const config = { kinds: [{ kindId: 3, scheduleTemplateIds: [11], scheduleNames: [' Visio '], scheduleKeys: [] }] }

    expect(submittedDynamicConfig('programme', JSON.stringify(config))).toEqual({ ok: true, config })
  })

  it('refuses a programme’s choice that would not read back as sent, an older shape, or no JSON', () => {
    const lossy = { kinds: [{ kindId: 3, scheduleTemplateIds: [11, 'x'], scheduleNames: [], scheduleKeys: [] }] }
    const older = { templates: [{ templateId: 3, parts: true, services: true }], groupBy: 'date' }

    expect(submittedDynamicConfig('programme', JSON.stringify(lossy))).toEqual({
      ok: false,
      reason: 'does-not-read-back',
    })
    expect(submittedDynamicConfig('programme', JSON.stringify(older))).toEqual({
      ok: false,
      reason: 'not-chosen-schedules',
    })
    expect(submittedDynamicConfig('programme', '{nope')).toEqual({ ok: false, reason: 'not-json' })
  })

  it('refuses a table, an agenda or a list sent with nothing chosen: they cannot print without a choice', () => {
    for (const type of ['table', 'week', 'events-list']) {
      expect(submittedDynamicConfig(type, '')).toEqual({ ok: false, reason: 'nothing-chosen' })
      expect(submittedDynamicConfig(type, undefined)).toEqual({ ok: false, reason: 'nothing-chosen' })
    }
  })

  it('takes nothing when nothing was sent, and another type’s configuration as it is', () => {
    expect(submittedDynamicConfig('programme', undefined)).toEqual({ ok: true, config: undefined })
    expect(submittedDynamicConfig('organigram', '{"anything":1}')).toEqual({ ok: true, config: { anything: 1 } })
    expect(submittedDynamicConfig('organigram', 'null')).toEqual({ ok: true, config: undefined })
    // A list is no configuration: nothing is taken.
    expect(submittedDynamicConfig('organigram', '[1]')).toEqual({ ok: true, config: undefined })
  })
})

describe('parseEventsListConfig', () => {
  it('shows the hours of a document saved before the setting existed, and keeps a document’s own choice', () => {
    expect(parseEventsListConfig({ kinds: [1], horizon: 12, text: '' })).toMatchObject({ showHours: true })
    expect(parseEventsListConfig({ kinds: [1], horizon: 12, text: '', showHours: false })).toMatchObject({
      showHours: false,
    })
  })
})

// A « Tableau »'s configuration: a type, its schedule and the fixed choices; anything else is refused whole.
describe('parseTableConfig', () => {
  const valid = {
    kindId: 4,
    scheduleTemplateId: 9,
    orientation: 'groups',
    months: 12,
    text: 'Clés chez Paul.',
  }

  it('reads the configuration as the form sends it', () => {
    expect(parseTableConfig(valid)).toEqual(valid)
  })

  it('reads a table saved before the months as its old period: 12 weeks as three months, a service year as twelve', () => {
    const { months: _months, ...rest } = valid
    expect(parseTableConfig({ ...rest, range: 'next-12-weeks', rowLabel: 'week' })?.months).toBe(3)
    expect(parseTableConfig({ ...rest, range: 'service-year', rowLabel: 'day' })?.months).toBe(12)
  })

  it('reads a table with no period at all as three months', () => {
    const { months: _months, ...rest } = valid
    expect(parseTableConfig(rest)?.months).toBe(3)
  })

  it('refuses a period outside three, six and twelve months', () => {
    expect(parseTableConfig({ ...valid, months: 4 })).toBeNull()
  })

  it('refuses a missing schedule, or a choice outside the fixed ones', () => {
    expect(parseTableConfig({ ...valid, scheduleTemplateId: undefined })).toBeNull()
    expect(parseTableConfig({ ...valid, orientation: 'diagonal' })).toBeNull()
    expect(parseTableConfig(null)).toBeNull()
    expect(parseTableConfig({})).toBeNull()
  })

  it('keeps the text block empty when none was written', () => {
    expect(parseTableConfig({ ...valid, text: undefined })?.text).toBe('')
  })

  it('refuses an incomplete choice at submission, as unreadable', () => {
    expect(submittedDynamicConfig('table', '{}')).toEqual({ ok: false, reason: 'not-table' })
    expect(submittedDynamicConfig('table', JSON.stringify(valid))).toEqual({ ok: true, config: valid })
  })
})
