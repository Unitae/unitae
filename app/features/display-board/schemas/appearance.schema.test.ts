import { describe, expect, it } from 'vitest'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import { appearanceFor, appearanceInputSchema, parseAppearance } from './appearance.schema'

describe('appearanceInputSchema', () => {
  it('accepts only the curated choices', () => {
    expect(appearanceInputSchema.safeParse({ typeface: 'serif', accent: 'wine', layout: 'bands' }).success).toBe(true)
    expect(appearanceInputSchema.safeParse({ typeface: 'Comic Sans', accent: 'wine', layout: 'bands' }).success).toBe(
      false,
    )
    expect(appearanceInputSchema.safeParse({ typeface: 'serif', accent: '#ff00ff', layout: 'bands' }).success).toBe(
      false,
    )
  })

  it('accepts the layout options of the curated lists only', () => {
    const base = { typeface: 'serif', accent: 'wine', layout: 'grid' }
    expect(appearanceInputSchema.safeParse({ ...base, options: { emptyCells: 'grey', header: 'band' } }).success).toBe(
      true,
    )
    expect(appearanceInputSchema.safeParse({ ...base, options: { emptyCells: 'pink' } }).success).toBe(false)
  })
})

describe('appearanceFor', () => {
  it('keeps a layout the document offers', () => {
    expect(
      appearanceFor(DynamicType.PublisherGroups, { typeface: 'atkinson', accent: 'plum', layout: 'bands' }),
    ).toEqual({ typeface: 'atkinson', accent: 'plum', layout: 'bands', options: {} })
  })

  it('gives a layout the document does not offer its default instead', () => {
    expect(appearanceFor(DynamicType.Programme, { typeface: 'fira', accent: 'teal', layout: 'bands' }).layout).toBe(
      'list',
    )
  })

  it('keeps only the options its type offers, and defaults the ones left out', () => {
    expect(
      appearanceFor(DynamicType.Table, {
        typeface: 'fira',
        accent: 'teal',
        layout: 'table',
        options: { dates: 'chips', header: 'band' },
      }).options,
    ).toEqual({ dates: 'chips' })
    expect(
      appearanceFor(DynamicType.Week, { typeface: 'fira', accent: 'teal', layout: 'grid', options: { header: 'band' } })
        .options,
    ).toEqual({ emptyCells: 'white', dayColumn: 'plain', header: 'band' })
  })
})

describe('parseAppearance', () => {
  it('gives a document without an appearance the defaults', () => {
    expect(parseAppearance(DynamicType.Organigram, null)).toEqual({
      typeface: 'fira',
      accent: 'teal',
      layout: 'leader',
      options: {},
    })
  })

  it('reads what was stored', () => {
    expect(parseAppearance(DynamicType.Organigram, { typeface: 'serif', accent: 'black', layout: 'chart' })).toEqual({
      typeface: 'serif',
      accent: 'black',
      layout: 'chart',
      options: {},
    })
  })

  it('falls back field by field, keeping the choices that still read', () => {
    expect(parseAppearance(DynamicType.Pioneers, { typeface: 'serif', accent: 'gold', layout: 'chart' })).toEqual({
      typeface: 'serif',
      accent: 'teal',
      layout: 'sections',
      options: {},
    })
  })

  it('reads an archive from before the layout options: each one takes its default', () => {
    expect(parseAppearance(DynamicType.Week, { typeface: 'serif', accent: 'wine', layout: 'grid' }).options).toEqual({
      emptyCells: 'white',
      dayColumn: 'plain',
      header: 'rule',
    })
  })

  it('reads the stored options, and drops an unknown value to its default', () => {
    expect(
      parseAppearance(DynamicType.Week, {
        typeface: 'fira',
        accent: 'teal',
        layout: 'grid',
        options: { emptyCells: 'grey', dayColumn: 'stripes', header: 'band' },
      }).options,
    ).toEqual({ emptyCells: 'grey', dayColumn: 'plain', header: 'band' })
  })

  it('reads the options a preview address carries at the top level', () => {
    expect(
      parseAppearance(DynamicType.EventsList, { typeface: 'fira', accent: 'teal', layout: 'list', dateBlock: 'left' })
        .options,
    ).toEqual({ shape: 'auto', dateBlock: 'left' })
  })
})
