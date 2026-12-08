import { describe, expect, it } from 'vitest'
import {
  effectiveOrientation,
  orientationsOf,
  tableHolders,
  tableHoldersOf,
  taskKinds,
} from '~/features/display-board/model/table-holders'

const GROUP = { group: true, text: false, person: false }
const PERSON = { group: false, text: false, person: true }
const TEXT = { group: false, text: true, person: false }

describe('taskKinds', () => {
  it('reads a group-only task from its flag, and a task with roles as held by a person', () => {
    expect(taskKinds({ allowsGroup: true, allowsText: false, allowedRoles: 0 })).toEqual(GROUP)
    expect(taskKinds({ allowsGroup: false, allowsText: false, allowedRoles: 2 })).toEqual(PERSON)
  })

  it('treats a task with no flag and no role as a person’s, as a duty always was', () => {
    expect(taskKinds({ allowsGroup: false, allowsText: false, allowedRoles: 0 })).toEqual(PERSON)
  })
})

describe('tableHolders', () => {
  it('is groups when every task is held by a group, free text allowed too, and by no person', () => {
    expect(tableHolders([GROUP, GROUP])).toBe('groups')
    expect(tableHolders([{ group: true, text: true, person: false }])).toBe('groups')
  })

  it('is people, text or mixed by what the tasks hold', () => {
    expect(tableHolders([PERSON, PERSON])).toBe('people')
    expect(tableHolders([TEXT])).toBe('text')
    expect(tableHolders([GROUP, PERSON])).toBe('mixed')
    expect(tableHolders([GROUP, TEXT])).toBe('mixed')
  })

  it('is none for a schedule with no task', () => {
    expect(tableHolders([])).toBe('none')
  })

  it('reads a template’s tasks as they are stated', () => {
    expect(
      tableHoldersOf([
        { allowsGroup: true, allowsText: false, allowedRoles: 0 },
        { allowsGroup: true, allowsText: false, allowedRoles: 0 },
      ]),
    ).toBe('groups')
  })
})

describe('orientationsOf and effectiveOrientation', () => {
  it('offers one column per group only when the tasks are held by groups', () => {
    expect(orientationsOf('groups')).toEqual(['duties', 'groups'])
    expect(orientationsOf('people')).toEqual(['duties'])
    expect(orientationsOf('mixed')).toEqual(['duties'])
  })

  it('prints the stored layout when the schedule offers it, one column per task otherwise', () => {
    expect(effectiveOrientation('groups', 'groups')).toBe('groups')
    expect(effectiveOrientation('groups', 'people')).toBe('duties')
    expect(effectiveOrientation('duties', 'groups')).toBe('duties')
  })
})
