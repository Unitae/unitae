import { describe, expect, it } from 'vitest'
import { countSurveyedBuildings } from './surveyed-buildings'

const surveyed = (id: number) => ({ id, prospectionDate: new Date('2026-05-01') })

describe('countSurveyedBuildings', () => {
  it('counts a building once, however many entrances lead to it', () => {
    expect(countSurveyedBuildings([{ buildings: [surveyed(1), surveyed(2)] }, { buildings: [surveyed(2)] }])).toBe(2)
  })

  it('leaves out the buildings nobody surveyed', () => {
    expect(countSurveyedBuildings([{ buildings: [surveyed(1), { id: 2, prospectionDate: null }] }])).toBe(1)
    expect(countSurveyedBuildings([])).toBe(0)
  })
})
