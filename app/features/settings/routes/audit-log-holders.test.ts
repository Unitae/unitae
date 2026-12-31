import { describe, expect, it, vi } from 'vitest'

// An assignment entry stores the id of the member or visiting speaker it is about, never their name: the page names
// them as they are when it loads, so a rename or an anonymisation shows on every entry about them.

const holderNames = vi.hoisted(() => ({ current: new Map<string, string>() }))

vi.mock('~/features/settings/server/audit-log.server', () => ({
  findAuditLogsPaginated: vi.fn(async () => ({
    count: 2,
    page: 1,
    pageSize: 25,
    pages: 1,
    logs: [
      {
        id: 1,
        action: 'event.assignment.assigned',
        actorId: 7,
        actorEmail: 'admin@example.com',
        entityType: 'Item',
        entityId: 5,
        metadata: JSON.stringify({ kind: 'part', eventId: 2, event: 'Midweek meeting', item: 'Talk', memberId: 12 }),
        createdAt: new Date('2026-12-01T10:00:00Z'),
        actorName: 'Ada Admin',
      },
      {
        id: 2,
        action: 'publisher.group.membership_changed',
        actorId: 7,
        actorEmail: 'admin@example.com',
        entityType: 'Member',
        entityId: 12,
        metadata: JSON.stringify({ from: 1, to: 5 }),
        createdAt: new Date('2026-12-01T09:00:00Z'),
        actorName: 'Ada Admin',
      },
    ],
  })),
}))

vi.mock('~/features/settings/server/audit-entity-names.server', () => ({
  findAuditEntityNames: vi.fn(async () => new Map()),
}))

vi.mock('~/features/settings/server/audit-holder-names.server', () => ({
  findAuditHolderNames: vi.fn(async () => holderNames.current),
}))

const { Permission } = await import('~/shared/types/permission')
const { routeContext } = await import('~/tests/helpers/route-action')
const { loader } = await import('./audit-log')

const request = new Request('https://unitae.example.test/settings/audit-log')

const load = () =>
  loader({ request, params: {}, context: routeContext([Permission.CanConfigureCongregation]) } as never)

describe('audit-log loader: who an assignment entry is about', () => {
  it('shows the current name of the member, not the id the entry stores', async () => {
    holderNames.current = new Map([['member:12', 'Lucien ROUX']])
    const result = await load()

    expect(result.rows[0].details).toContainEqual({ key: 'who', value: 'Lucien ROUX' })
    expect(result.rows[0].details).not.toContainEqual({ key: 'memberId', value: '12' })
  })

  it('shows the anonymised record of a member anonymised since', async () => {
    holderNames.current = new Map([['member:12', 'Utilisateur supprime']])
    const result = await load()

    expect(result.rows[0].details).toContainEqual({ key: 'who', value: 'Utilisateur supprime' })
  })
  it('shows the names of the groups a publisher moved between, not their numbers', async () => {
    holderNames.current = new Map([
      ['publisherGroup:1', 'NORTH'],
      ['publisherGroup:5', 'SOUTH'],
    ])
    const result = await load()

    expect(result.rows[1].details).toEqual([
      { key: 'from', value: 'NORTH' },
      { key: 'to', value: 'SOUTH' },
    ])
  })
})
