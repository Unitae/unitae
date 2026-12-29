import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { builtInTypeSchema, ownTypeSchema } from './territory-type.schema'

const RULES = { mode: 'Entrance', duration: '120' }
const OWN = { ...RULES, name: 'Hôtels', letter: 'h', 'entrance-name': 'Hôtel' }

const errorsOf = (value: object) =>
  Object.fromEntries((ownTypeSchema.safeParse(value).error?.issues ?? []).map(i => [i.path.join('.'), i.message]))

describe('a type of the congregation', () => {
  it('takes one or two letters, typed in any case', () => {
    expect(ownTypeSchema.parse(OWN).letter).toBe('H')
    expect(ownTypeSchema.parse({ ...OWN, letter: ' ht ' }).letter).toBe('HT')
    for (const letter of ['', 'É', 'H1', 'HTL']) {
      expect(errorsOf({ ...OWN, letter })).toEqual({ letter: m.settings_territory_types_letter_invalid() })
    }
  })

  it('needs a name', () => {
    expect(errorsOf({ ...OWN, name: ' ' })).toEqual({ name: m.settings_territory_types_name_required() })
  })

  it('needs the name of its entrance, unless it is made only of zones', () => {
    const unnamed = { ...OWN, 'entrance-name': '' }
    const required = { 'entrance-name': m.settings_territory_types_entrance_name_required() }
    expect(errorsOf(unnamed)).toEqual(required)
    expect(errorsOf({ ...unnamed, mode: 'Zone', survey: 'on' })).toEqual(required)
    expect(errorsOf({ ...unnamed, mode: 'Zone' })).toEqual({})
  })

  it('refuses a duration that is no whole number of days', () => {
    for (const duration of ['', '0', '1.5', '366']) {
      expect(errorsOf({ ...OWN, duration })).toEqual({ duration: m.settings_duration_days_required() })
    }
  })
})

describe('the roles, on any type', () => {
  it.each([
    [undefined, []],
    ['7', [7]],
    [
      ['7', '9'],
      [7, 9],
    ],
  ])('reads %j', (roles, expected) => {
    expect(builtInTypeSchema.parse({ ...RULES, roles }).roles).toEqual(expected)
  })
})
