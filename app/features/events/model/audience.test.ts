import { describe, expect, it } from 'vitest'
import { type Audience, FOR_EVERYONE, namesNobody, sameAudience } from './audience'

const some = (lists: Partial<Audience>): Audience => ({ ...FOR_EVERYONE, restricted: true, ...lists })

describe('sameAudience', () => {
  it('reads the lists, whatever their order', () => {
    expect(sameAudience(some({ groups: [1, 2], roles: [3] }), some({ groups: [2, 1], roles: [3] }))).toBe(true)
    expect(sameAudience(some({ groups: [1] }), some({ groups: [1, 2] }))).toBe(false)
    expect(sameAudience(some({ groups: [1, 2] }), some({ groups: [1] }))).toBe(false)
    expect(sameAudience(some({ groups: [1] }), some({ roles: [1] }))).toBe(false)
    expect(sameAudience(some({ members: [1] }), some({ members: [2] }))).toBe(false)
  })

  it('tells everyone from nobody left, and everyone from everyone whatever is listed', () => {
    expect(sameAudience(FOR_EVERYONE, some({}))).toBe(false)
    expect(sameAudience(FOR_EVERYONE, { ...FOR_EVERYONE, groups: [1] })).toBe(true)
    expect(sameAudience(some({}), some({}))).toBe(true)
  })
})

describe('namesNobody', () => {
  it('is an empty list of each', () => {
    expect(namesNobody(some({}))).toBe(true)
    expect(namesNobody(some({ roles: [1] }))).toBe(false)
  })
})
