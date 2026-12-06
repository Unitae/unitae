import { describe, expect, it } from 'vitest'
import { readItem } from './use-schedule-template-page'

const read = (search: string) => readItem(new URLSearchParams(search))

describe('readItem', () => {
  it('reads an existing part or service, and a new one', () => {
    expect(read('item=part-12')).toEqual({ kind: 'part', id: 12 })
    expect(read('item=service-7')).toEqual({ kind: 'service', id: 7 })
    expect(read('item=new-service')).toEqual({ kind: 'service', id: null, draft: undefined })
  })

  it('reads an item by its item id, whatever its old row: a direct item opens at its own id', () => {
    // A part with no old row has a negative page id (-35) and the address still names its item (35).
    expect(read('item=part-35')).toEqual({ kind: 'part', id: 35 })
  })

  it('reads a new part’s starting point: its section and place', () => {
    expect(read('item=new-part&section=Joyaux&order=11')).toEqual({
      kind: 'part',
      id: null,
      draft: { section: 'Joyaux', order: 11 },
    })
    expect(read('item=new-part&section=&order=4')?.draft).toEqual({ section: '', order: 4 })
  })

  it('opens nothing for what is not an item', () => {
    for (const search of [
      '',
      'item=part-',
      'item=part-abc',
      'item=part--5',
      'item=event-3',
      'item=new-thing',
      'item=part-12x',
    ]) {
      expect(read(search)).toBeNull()
    }
  })
})
