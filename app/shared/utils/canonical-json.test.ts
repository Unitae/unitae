import { describe, expect, it } from 'vitest'
import { canonicalJson } from './canonical-json'

const NESTED_PATH = /canonical JSON: .* at \$\.nested\.value/

describe('canonicalJson', () => {
  it('reads equal values to the same text, whatever the order of their keys', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 'x'], c: true } })).toBe(
      canonicalJson({ a: { c: true, d: [1, 'x'] }, b: 1 }),
    )
  })

  it('writes a date as its instant', () => {
    expect(canonicalJson({ at: new Date('2026-10-15T08:00:00Z') })).toBe('{"at":"2026-10-15T08:00:00.000Z"}')
  })

  it('leaves out an undefined property, as JSON does', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe(canonicalJson({ a: 1 }))
  })

  it.each([
    ['a Map', new Map([['k', 1]])],
    ['a Set', new Set([1])],
    ['a function', () => 1],
    ['a symbol', Symbol('s')],
    ['a BigInt', BigInt(1)],
    ['NaN', Number.NaN],
    ['an infinite number', Number.POSITIVE_INFINITY],
    ['an invalid date', new Date('not a date')],
    ['a class instance', new (class Thing {})()],
    ['an undefined array item', [undefined]],
  ])('throws on %s, naming the path', (_label, value) => {
    expect(() => canonicalJson({ nested: { value } })).toThrow(NESTED_PATH)
  })

  it('throws on a cycle, naming it', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic.self = cyclic

    expect(() => canonicalJson(cyclic)).toThrow('canonical JSON: cycle at $.self')
  })

  it('allows the same object twice when it is not a cycle', () => {
    const shared = { n: 1 }

    expect(canonicalJson({ a: shared, b: shared })).toBe('{"a":{"n":1},"b":{"n":1}}')
  })
})
