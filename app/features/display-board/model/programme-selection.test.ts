import { describe, expect, it } from 'vitest'
import { initialSelection, selectionConfig } from './programme-selection'

// A programme document's form (6c): what it opens with, and what it saves. One type, id 1, offering its programme
// (template 10, suggested), « Services » (template 11, suggested), « Sono » (template 12, used by some meetings) and
// « Visioconférence » (added by hand); another, id 2, suggesting nothing, with « Nettoyage » added by hand.

const kinds = [
  {
    id: 1,
    schedules: [
      { key: 't10', templateId: 10, title: null, sort: 'programme' as const, suggested: true, meetings: 4 },
      { key: 't11', templateId: 11, title: null, sort: 'duty' as const, suggested: true, meetings: 4 },
      { key: 't12', templateId: 12, title: 'Sono', sort: 'duty' as const, suggested: false, meetings: 1 },
      {
        key: 'nVisioconférence',
        name: 'Visioconférence',
        title: 'Visioconférence',
        sort: 'duty' as const,
        suggested: false,
        meetings: 3,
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
      },
      {
        key: 'nNettoyage',
        name: 'Nettoyage',
        title: 'Nettoyage',
        sort: 'duty' as const,
        suggested: false,
        meetings: 2,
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

describe('selectionConfig', () => {
  it('saves each type ticked with what it chose, by template and by name', () => {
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
