import { describe, expect, it } from 'vitest'
import { LruCache } from './lru-cache.server'

describe('LruCache', () => {
  it('keeps what it was given, and forgets a key it was never given', () => {
    const cache = new LruCache<string>({ maxEntries: 3, maxBytes: 100 })
    cache.set('a', 'one', 10)

    expect(cache.get('a')).toBe('one')
    expect(cache.get('b')).toBeUndefined()
  })

  it('drops the least recently used entry past the entry limit, and a read keeps an entry recent', () => {
    const cache = new LruCache<string>({ maxEntries: 2, maxBytes: 1000 })
    cache.set('a', 'one', 1)
    cache.set('b', 'two', 1)
    cache.get('a')
    cache.set('c', 'three', 1)

    expect(cache.get('a')).toBe('one')
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('c')).toBe('three')
    expect(cache.size).toBe(2)
  })

  it('drops the least recently used entries past the byte limit, whatever their number', () => {
    const cache = new LruCache<string>({ maxEntries: 10, maxBytes: 100 })
    cache.set('a', 'a', 60)
    cache.set('b', 'b', 30)
    expect(cache.get('a')).toBe('a')

    cache.set('c', 'c', 30)
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBe('a')
    expect(cache.bytes).toBe(90)

    cache.set('d', 'd', 40)
    expect(cache.get('c')).toBeUndefined()
    expect(cache.get('a')).toBe('a')
    expect(cache.get('d')).toBe('d')
    expect(cache.bytes).toBe(100)
  })

  it('never keeps an entry bigger than the whole byte budget, and drops the one it had', () => {
    const cache = new LruCache<string>({ maxEntries: 10, maxBytes: 100 })
    cache.set('a', 'small', 10)

    cache.set('a', 'huge', 101)

    expect(cache.get('a')).toBeUndefined()
    expect(cache.bytes).toBe(0)
  })

  it('replaces the size of a key written again', () => {
    const cache = new LruCache<string>({ maxEntries: 10, maxBytes: 100 })
    cache.set('a', 'one', 40)

    cache.set('a', 'two', 10)

    expect(cache.get('a')).toBe('two')
    expect(cache.bytes).toBe(10)
  })

  it('empties on clear', () => {
    const cache = new LruCache<string>({ maxEntries: 10, maxBytes: 100 })
    cache.set('a', 'one', 10)

    cache.clear()

    expect(cache.get('a')).toBeUndefined()
    expect(cache.size).toBe(0)
    expect(cache.bytes).toBe(0)
  })
})
