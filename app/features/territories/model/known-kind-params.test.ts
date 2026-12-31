import { describe, expect, it } from 'vitest'
import { withKnownKinds } from './known-kind-params'

const read = (query: string, param = 'type') =>
  withKnownKinds(new URLSearchParams(query), ['Classical', 'markets'], param).toString()

describe('withKnownKinds', () => {
  it('forgets a type that was removed, and nothing else', () => {
    expect(read('zip=69001&type=Hotel&sort=last')).toBe('zip=69001&sort=last')
    expect(read('kind=Hotel&kind=markets&type=Default', 'kind')).toBe('type=Default&kind=markets')
  })

  it.each(['type=markets', 'type=none', 'zip=69001'])('leaves %s as it is', query => {
    expect(read(query)).toBe(query)
  })
})
