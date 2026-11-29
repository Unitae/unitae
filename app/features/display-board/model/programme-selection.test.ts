import { describe, expect, it } from 'vitest'
import { submittedDynamicConfig } from '~/features/display-board/schemas/dynamic-config.schema'
import { choiceReason, defaultKeys, initialSelection, selectionConfig } from './programme-selection'

// A programme document's form (6c): what it opens with, and what it saves. One type, id 1, offering its programme
// (template 10, suggested), « Services » (template 11, suggested), « Sono » (template 12, used by some meetings) and
// « Visioconférence » (added by hand); another, id 2, suggesting nothing, with « Nettoyage » added by hand.

const kinds = [
  {
    id: 1,
    schedules: [
      { key: 't10', templateId: 10, title: null, sort: 'programme' as const, suggested: true, meetings: 4, drafts: 0 },
      { key: 't11', templateId: 11, title: null, sort: 'duty' as const, suggested: true, meetings: 4, drafts: 0 },
      { key: 't12', templateId: 12, title: 'Sono', sort: 'duty' as const, suggested: false, meetings: 1, drafts: 0 },
      {
        key: 'nVisioconférence',
        name: 'Visioconférence',
        title: 'Visioconférence',
        sort: 'duty' as const,
        suggested: false,
        meetings: 3,
        drafts: 0,
      },
    ],
  },
  {
    id: 2,
    schedules: [
      {
        key: 'kprogramme',
        scheduleKey: 'programme',
        title: null,
        sort: 'programme' as const,
        suggested: false,
        meetings: 1,
        drafts: 0,
      },
      {
        key: 'nNettoyage',
        name: 'Nettoyage',
        title: 'Nettoyage',
        sort: 'duty' as const,
        suggested: false,
        meetings: 2,
        drafts: 0,
      },
    ],
  },
]

describe('initialSelection', () => {
  it('ticks each type’s suggested schedules on a new document, a type suggesting none left off', () => {
    expect(initialSelection(null, kinds)).toEqual({ 1: { on: true, keys: ['t10', 't11'] }, 2: { on: false, keys: [] } })
  })

  it('opens a document that chose its schedules with them ticked', () => {
    const stored = {
      kinds: [
        { kindId: 1, scheduleTemplateIds: [12], scheduleNames: ['Visioconférence'] },
        { kindId: 2, scheduleTemplateIds: [], scheduleNames: [], scheduleKeys: ['programme'] },
      ],
    }
    expect(initialSelection(stored, kinds)).toEqual({
      1: { on: true, keys: ['t12', 'nVisioconférence'] },
      2: { on: true, keys: ['kprogramme'] },
    })
  })

  // What an older document showed: the programme for « parts », every duties schedule for « services » (those made
  // without a template too), or the duties templates it names and those made without one.
  it('opens an older document with what it showed ticked', () => {
    const parts = { templates: [{ templateId: 1, parts: true, services: false }], groupBy: 'date' }
    const narrowed = {
      templates: [{ templateId: 1, parts: false, services: true, dutyTemplates: [12] }],
      groupBy: 'template',
    }
    expect(initialSelection(parts, kinds)[1]).toEqual({ on: true, keys: ['t10'] })
    expect(initialSelection(narrowed, kinds)[1]).toEqual({ on: true, keys: ['t12', 'nVisioconférence'] })
    expect(initialSelection(narrowed, kinds)[2]).toEqual({ on: false, keys: [] })
  })
})

// What every pre-6c document holds for a type: its parts and its services, every duties schedule. It opens with all of
// them ticked, those made without a template too (an « Autre évènement »'s events), so a plain save keeps them.
describe('initialSelection of an older document showing parts and services', () => {
  it('ticks every schedule offered, by template, name or key', () => {
    const older = {
      templates: [
        { templateId: 1, parts: true, services: true },
        { templateId: 2, parts: true, services: true },
      ],
      groupBy: 'date',
    }
    expect(initialSelection(older, kinds)).toEqual({
      1: { on: true, keys: ['t10', 't11', 't12', 'nVisioconférence'] },
      2: { on: true, keys: ['kprogramme', 'nNettoyage'] },
    })
  })
})

describe('selectionConfig', () => {
  it('saves each type ticked with what it chose, by template, by name and by key', () => {
    expect(
      selectionConfig(
        { 1: { on: true, keys: ['t10', 'nVisioconférence'] }, 2: { on: true, keys: ['kprogramme', 'nNettoyage'] } },
        kinds,
      ),
    ).toEqual({
      kinds: [
        { kindId: 1, scheduleTemplateIds: [10], scheduleNames: ['Visioconférence'], scheduleKeys: [] },
        { kindId: 2, scheduleTemplateIds: [], scheduleNames: ['Nettoyage'], scheduleKeys: ['programme'] },
      ],
    })
  })

  it('leaves out a type unticked, or one with nothing chosen', () => {
    expect(selectionConfig({ 1: { on: false, keys: ['t10'] }, 2: { on: true, keys: [] } }, kinds)).toEqual({
      kinds: [],
    })
  })
})

// Whatever the form saves, its save takes as sent (submittedDynamicConfig): a choice is never refused for its shape.
describe('a choice saved and taken back', () => {
  it('reads back as the form wrote it', () => {
    const config = selectionConfig(
      { 1: { on: true, keys: ['t12', 'nVisioconférence'] }, 2: { on: true, keys: ['kprogramme'] } },
      kinds,
    )
    expect(submittedDynamicConfig('programme', JSON.stringify(config))).toEqual({ ok: true, config })
    const nothing = selectionConfig({ 1: { on: false, keys: [] } }, kinds)
    expect(submittedDynamicConfig('programme', JSON.stringify(nothing))).toEqual({ ok: true, config: { kinds: [] } })
  })
})

// Turning a type on with nothing ticked (the form's checkbox): never an empty type.
describe('defaultKeys', () => {
  it('ticks what the type suggests', () => {
    expect(defaultKeys(kinds[0])).toEqual(['t10', 't11'])
  })

  it('ticks the unnamed schedules by key when the type suggests nothing (an « Autre évènement »)', () => {
    expect(defaultKeys(kinds[1])).toEqual(['kprogramme'])
  })

  it('ticks only the suggested ones when the type offers both', () => {
    expect(defaultKeys({ id: 4, schedules: [kinds[1].schedules[0], kinds[0].schedules[1]] })).toEqual(['t11'])
  })

  it('ticks nothing when the type offers neither', () => {
    expect(defaultKeys({ id: 3, schedules: [kinds[1].schedules[1]] })).toEqual([])
  })
})

// Why a choice is offered, under its title.
describe('choiceReason', () => {
  const sono = kinds[0].schedules[2]
  it('says a suggested choice is suggested, whatever holds it', () => {
    expect(choiceReason({ ...kinds[0].schedules[0], meetings: 0 })).toEqual({ reason: 'suggested' })
  })

  it('counts the meetings holding it published, by how it is chosen', () => {
    expect(choiceReason(sono)).toEqual({ reason: 'used', count: 1 })
    expect(choiceReason(kinds[0].schedules[3])).toEqual({ reason: 'by-hand', count: 3 })
    expect(choiceReason(kinds[1].schedules[0])).toEqual({ reason: 'unnamed', count: 1 })
  })

  it('says « in draft » when only drafts hold it, never « no coming meeting »', () => {
    expect(choiceReason({ ...sono, meetings: 0, drafts: 2 })).toEqual({ reason: 'draft', count: 2 })
    expect(choiceReason({ ...sono, meetings: 0, drafts: 0 })).toEqual({ reason: 'none' })
  })
})
