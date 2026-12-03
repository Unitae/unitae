import { describe, expect, it } from 'vitest'
import type { TransactionClient } from '~/shared/infra/db.server'
import { dutyHolderDiffs } from './duty-holder-diffs.queries'

const GROUPS = [
  { id: 1, congregationId: 7, name: 'Nord', responsibleId: 20, deputyId: 21 },
  { id: 2, congregationId: 7, name: 'Sud', responsibleId: 30, deputyId: null },
  { id: 3, congregationId: 8, name: 'Autre assemblée', responsibleId: 40, deputyId: 41 },
]
const db = {
  publisherGroup: {
    findFirst: ({ where }: { where: { id: number; congregationId: number } }) =>
      Promise.resolve(
        GROUPS.find(group => group.id === where.id && group.congregationId === where.congregationId) ?? null,
      ),
  },
} as unknown as TransactionClient

const open = { assigneeId: null, assigneeGroupId: null, assigneeText: null }
const diffs = (before: object, after: object) => dutyHolderDiffs(db, { ...open, ...before }, { ...open, ...after }, 7)
const gone = (memberId: number, group?: string) => ({
  role: 'servant',
  previousMemberId: memberId,
  newMemberId: null,
  ...(group && { group }),
})
const given = (memberId: number, group?: string) => ({
  role: 'servant',
  previousMemberId: null,
  newMemberId: memberId,
  ...(group && { group }),
})

describe('dutyHolderDiffs', () => {
  it('tells those it leaves before those it goes to, a group through its overseer and its assistant', async () => {
    expect(await diffs({ assigneeId: 5 }, { assigneeGroupId: 1 })).toEqual([
      gone(5),
      given(20, 'Nord'),
      given(21, 'Nord'),
    ])
    expect(await diffs({ assigneeGroupId: 1 }, { assigneeId: 5 })).toEqual([
      gone(20, 'Nord'),
      gone(21, 'Nord'),
      given(5),
    ])
  })

  it('from a group to another, one without an assistant', async () => {
    expect(await diffs({ assigneeGroupId: 1 }, { assigneeGroupId: 2 })).toEqual([
      gone(20, 'Nord'),
      gone(21, 'Nord'),
      given(30, 'Sud'),
    ])
  })

  it('tells nobody when nothing changes hands, nor of a text', async () => {
    expect(await diffs({ assigneeGroupId: 1 }, { assigneeGroupId: 1 })).toEqual([])
    expect(await diffs({ assigneeId: 5 }, { assigneeId: 5 })).toEqual([])
    expect(await diffs({ assigneeText: 'Mairie' }, { assigneeText: 'Assemblée' })).toEqual([])
  })

  it('tells nobody of a group that is gone, or another congregation’s', async () => {
    expect(await diffs({ assigneeGroupId: 99 }, { assigneeGroupId: 3 })).toEqual([])
  })
})
