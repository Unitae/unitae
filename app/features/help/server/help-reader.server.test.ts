import { describe, expect, it } from 'vitest'
import { helpReaderFor } from '~/features/help/server/help-reader.server'
import type { SanitizedAccount } from '~/shared/auth/sanitize-account.server'
import { Permission } from '~/shared/types/permission'

const GROUP = { id: 3, name: 'Nord' }

function account(member: { responsibleFor: unknown; deputyFor: unknown } | null): SanitizedAccount {
  return { member } as never
}

describe('helpReaderFor', () => {
  it('keeps the permissions it is given', () => {
    const permissions = new Set([Permission.CanViewBoard])

    expect(helpReaderFor(permissions, account(null), false, false).permissions).toBe(permissions)
  })

  it('counts the overseer of a group as leading one', () => {
    expect(helpReaderFor(new Set(), account({ responsibleFor: GROUP, deputyFor: null }), false, false).leadsGroup).toBe(
      true,
    )
  })

  it('counts the assistant of a group as leading one', () => {
    expect(helpReaderFor(new Set(), account({ responsibleFor: null, deputyFor: GROUP }), false, false).leadsGroup).toBe(
      true,
    )
  })

  it('leads no group for a record that leads none, nor for an account without a record', () => {
    expect(helpReaderFor(new Set(), account({ responsibleFor: null, deputyFor: null }), false, false).leadsGroup).toBe(
      false,
    )
    expect(helpReaderFor(new Set(), account(null), false, false).leadsGroup).toBe(false)
  })

  it('answers for a schedule as the events feature says', () => {
    expect(helpReaderFor(new Set(), account(null), false, false).answersForSchedule).toBe(false)
    expect(helpReaderFor(new Set(), account(null), true, false).answersForSchedule).toBe(true)
    expect(helpReaderFor(new Set(), account(null), true, false).answersForKind).toBe(false)
    expect(helpReaderFor(new Set(), account(null), false, true).answersForKind).toBe(true)
  })
})
