import { describe, expect, it } from 'vitest'
import {
  appearanceParams,
  BOARD_LAYOUT_OPTIONS,
  BOARD_LAYOUTS,
  defaultAppearance,
  defaultLayoutOptions,
  isBoardLayout,
  isLayoutOptionValue,
  LAYOUT_OPTION_DEFAULTS,
  layoutOptionsShownOf,
  newDocumentAppearance,
} from './board-appearance'
import { DynamicType } from './dynamic-document.type'

describe('defaultAppearance', () => {
  it.each(Object.values(DynamicType))(
    'reads a %s document with Fira Sans, teal, its first layout and its option defaults',
    type => {
      expect(defaultAppearance(type)).toEqual({
        typeface: 'fira',
        accent: 'teal',
        layout: BOARD_LAYOUTS[type][0],
        options: defaultLayoutOptions(type),
      })
    },
  )
})

describe('newDocumentAppearance', () => {
  it.each(Object.values(DynamicType))('starts a new %s document in Atkinson Hyperlegible', type => {
    expect(newDocumentAppearance(type)).toEqual({ ...defaultAppearance(type), typeface: 'atkinson' })
  })
})

describe('defaultLayoutOptions', () => {
  it('gives the agenda its three options at their defaults', () => {
    expect(defaultLayoutOptions(DynamicType.Week)).toEqual({ emptyCells: 'white', dayColumn: 'plain', header: 'rule' })
  })

  it('gives the list and the table their own options, and the other documents none', () => {
    expect(defaultLayoutOptions(DynamicType.EventsList)).toEqual({ shape: 'auto', dateBlock: 'below' })
    expect(defaultLayoutOptions(DynamicType.Table)).toEqual({ dates: 'text' })
    expect(defaultLayoutOptions(DynamicType.Programme)).toEqual({})
    expect(defaultLayoutOptions(DynamicType.Organigram)).toEqual({})
  })

  it('keeps every default inside its own choices', () => {
    for (const type of Object.values(DynamicType)) {
      for (const key of BOARD_LAYOUT_OPTIONS[type]) {
        expect(isLayoutOptionValue(key, LAYOUT_OPTION_DEFAULTS[key])).toBe(true)
      }
    }
  })
})

describe('isBoardLayout', () => {
  it('accepts only the layouts a document offers', () => {
    expect(isBoardLayout(DynamicType.PublisherGroups, 'bands')).toBe(true)
    expect(isBoardLayout(DynamicType.Pioneers, 'bands')).toBe(false)
    expect(isBoardLayout(DynamicType.Programme, 'columns')).toBe(false)
  })
})

describe('appearanceParams', () => {
  it('flattens the appearance into the query keys a preview address carries', () => {
    const appearance = {
      ...defaultAppearance(DynamicType.Week),
      typeface: 'serif' as const,
      options: { emptyCells: 'grey' as const, dayColumn: 'band' as const, header: 'rule' as const },
    }
    expect(appearanceParams(appearance)).toEqual({
      typeface: 'serif',
      accent: 'teal',
      layout: 'grid',
      emptyCells: 'grey',
      dayColumn: 'band',
      header: 'rule',
    })
  })
})

describe('layoutOptionsShownOf', () => {
  it('hides the date block of a compact events list, which has no large headings to put it beside', () => {
    expect(layoutOptionsShownOf(DynamicType.EventsList, { shape: 'compact', dateBlock: 'left' })).toEqual(['shape'])
  })

  it.each(['auto', 'headings'] as const)('shows the date block with the %s shape', shape => {
    expect(layoutOptionsShownOf(DynamicType.EventsList, { shape, dateBlock: 'left' })).toEqual(['shape', 'dateBlock'])
  })

  it('shows the date block when no shape is stored, the shape then being automatic', () => {
    expect(layoutOptionsShownOf(DynamicType.EventsList, {})).toEqual(['shape', 'dateBlock'])
  })

  it('shows every option the type offers, whatever the other options say', () => {
    expect(layoutOptionsShownOf(DynamicType.Table, { dates: 'chips' })).toEqual(['dates'])
  })
})
