import { describe, expect, it } from 'vitest'
import { auditDetails } from './audit-details'

describe('auditDetails', () => {
  it('says nothing for a row that recorded nothing', () => {
    expect(auditDetails(null)).toEqual([])
    expect(auditDetails('text')).toEqual([])
    expect(auditDetails('[1,2]')).toEqual([])
  })

  it('reads the values as the log stores them, written as JSON', () => {
    expect(auditDetails('{"added":[],"removed":[6]}')).toEqual([
      { key: 'added', value: '—' },
      { key: 'removed', value: '6' },
    ])
  })

  it('lists each recorded value under its key', () => {
    expect(auditDetails(JSON.stringify({ reason: 'disabled', count: 3 }))).toEqual([
      { key: 'reason', value: 'disabled' },
      { key: 'count', value: '3' },
    ])
  })

  it('reads a change as its value before and after', () => {
    expect(auditDetails(JSON.stringify({ programme: { from: 4, to: null } }))).toEqual([
      { key: 'programme', value: '4 → —' },
    ])
  })

  it('joins a list and writes yes or no for a flag', () => {
    const [list, flag] = auditDetails(JSON.stringify({ zips: ['75001', '75002'], withFiles: true }))
    expect(list).toEqual({ key: 'zips', value: '75001, 75002' })
    expect(flag?.value).not.toBe('')
    expect(flag?.value).not.toBe('true')
  })

  it('writes any other shape as it was stored', () => {
    expect(auditDetails(JSON.stringify({ changes: { name: 'A' } }))).toEqual([
      { key: 'changes', value: '{"name":"A"}' },
    ])
  })

  it('names the member or visiting speaker of a row by the name the page resolved, in place of their id', () => {
    const holders = new Map([
      ['member:12', 'Lucien ROUX'],
      ['externalSpeaker:3', ''],
    ])
    expect(auditDetails(JSON.stringify({ kind: 'part', role: 'speaker', memberId: 12 }), holders)).toEqual([
      { key: 'kind', value: 'part' },
      { key: 'role', value: 'speaker' },
      { key: 'who', value: 'Lucien ROUX' },
    ])
    expect(auditDetails(JSON.stringify({ externalSpeakerId: 3 }), holders)).toEqual([{ key: 'who', value: '—' }])
  })

  it('keeps the id of a member the page could not resolve', () => {
    expect(auditDetails(JSON.stringify({ memberId: 99 }), new Map())).toEqual([{ key: 'memberId', value: '99' }])
  })
})
