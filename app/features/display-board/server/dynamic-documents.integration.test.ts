import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { PublisherType } from '~/shared/types/publisher-type'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const ts = Date.now()
let congregationId: number
let aliceId: number
let aliceAccountIdInner: number

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Board Dynamic Test ${ts}`, slug: `board-dynamic-${ts}`, active: true },
  })
  congregationId = cong.id

  await withScope(congregationId, async tx => {
    const aliceMember = await tx.member.create({
      data: {
        firstname: 'Alice',
        lastname: 'Dupont',
        isPublisher: true,
        congregationId,
      },
    })
    const aliceAccount = await tx.userAccount.create({
      data: {
        email: `alice-board-${ts}@test.com`,
        password: 'hashed',
        active: true,
        memberId: aliceMember.id,
        congregationId,
      },
    })
    aliceId = aliceMember.id
    aliceAccountIdInner = aliceAccount.id

    // Create a second member for group responsible/deputy. Pioneer requires
    // baptism per the CHECK constraint.
    const bob = await tx.member.create({
      data: {
        firstname: 'Bob',
        lastname: 'Martin',
        baptismDate: new Date('2010-01-01'),
        isPublisher: true,
        congregationId,
      },
    })

    // The pioneer board is enrolment-driven — Bob needs an ongoing stint covering the current
    // month to count as a current pioneer.
    await tx.pioneerEnrolment.create({
      data: {
        memberId: bob.id,
        type: PublisherType.PionnierPermanant,
        startMonth: 0,
        startYear: 2020,
        congregationId,
      },
    })

    // Create publisher groups
    const group = await tx.publisherGroup.create({
      data: { name: `Group A ${ts}`, adress: '1 Rue de la Paix', responsibleId: aliceId, congregationId },
    })

    await tx.publisherGroup.create({
      data: { name: `Group B ${ts}`, adress: '2 Avenue des Champs', responsibleId: bob.id, congregationId },
    })

    // Assign Alice to a group
    await tx.member.update({
      where: { id: aliceId },
      data: { publisherGroupId: group.id },
    })

    // Create programme template and future event
    const template = await tx.eventTemplate.create({
      data: { name: `Midweek ${ts}`, key: `midweek-${ts}`, congregationId },
    })

    await tx.event.create({
      data: {
        name: `Future Meeting ${ts}`,
        templateId: template.id,
        startDate: new Date('2027-06-01T19:00:00Z'),
        endDate: new Date('2027-06-01T21:00:00Z'),
        createdById: aliceAccountIdInner,
        congregationId,
        // Shown on a schedule document through its published programme.
        schedules: { create: { kind: 'programme', key: 'programme', status: 'published', congregationId } },
      },
    })

    // Create a dynamic document settings for publisher-groups
    const section = await tx.boardSection.create({
      data: { name: `Section ${ts}`, order: 0, congregationId },
    })

    await tx.boardDynamicDocumentSettings.create({
      data: {
        title: 'Groupes',
        dynamicType: 'publisher-groups',
        dynamicRef: null,
        sectionId: section.id,
        congregationId,
      },
    })
  })
})

afterAll(async () => {
  await withScope(congregationId, async tx => {
    await tx.boardDynamicDocumentView.deleteMany({ where: { settings: { congregationId } } })
    await tx.boardDynamicDocumentSettings.deleteMany({ where: { congregationId } })
    await tx.boardSection.deleteMany({ where: { congregationId } })
    await tx.event.deleteMany({ where: { congregationId } })
    await tx.eventTemplate.deleteMany({ where: { congregationId } })
    await tx.publisherGroup.deleteMany({ where: { congregationId } })
    await tx.userAccount.deleteMany({ where: { congregationId } })
    await tx.member.deleteMany({ where: { congregationId } })
  })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

const { getDynamicPreview, getContentVersion, markDynamicDocumentViewed } = await import('./dynamic-documents.server')
// The audit trail is fire-and-forget: kept out of the database so the congregation can be removed after the suite.
vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))
const { memberAggregate } = await import('~/features/publishers/index.server')

// --- getDynamicPreview ---

describe('getDynamicPreview (integration)', () => {
  it('returns group count for publisher-groups', async () => {
    const result = await withScope(congregationId, tx =>
      getDynamicPreview(tx, 'publisher-groups', null, congregationId, { prepares: true }),
    )

    expect(result).toBe('2 groupes')
  })

  it('returns pioneer count for pioneers', async () => {
    const result = await withScope(congregationId, tx =>
      getDynamicPreview(tx, 'pioneers', null, congregationId, { prepares: true }),
    )

    expect(result).toBe('1 pionniers')
  })

  it('returns next event date for programme', async () => {
    const result = await withScope(congregationId, tx =>
      getDynamicPreview(tx, 'programme', `midweek-${ts}`, congregationId, { prepares: true }),
    )

    expect(result).toContain('Prochain')
  })

  it('returns null for programme with no matching template', async () => {
    const result = await withScope(congregationId, tx =>
      getDynamicPreview(tx, 'programme', 'nonexistent-template', congregationId, { prepares: true }),
    )

    expect(result).toBeNull()
  })
})

// --- getContentVersion ---

// #449: the groups sheet read « Mis à jour » for every reader whenever a grouped member's record was edited, a phone
// number included. Through the aggregate's real writes and the real version query.
describe('getContentVersion — the groups sheet follows what it shows', () => {
  const PAST = new Date('2026-01-01T00:00:00Z')
  const version = () =>
    withScope(congregationId, tx => getContentVersion(tx, 'publisher-groups', null, congregationId, { prepares: true }))

  it('stays the same after a phone number is edited, and moves when a name is', async () => {
    const group = await testDb.publisherGroup.findFirstOrThrow({ where: { name: `Group A ${ts}`, congregationId } })
    const claire = await testDb.member.create({
      data: {
        firstname: 'Claire',
        lastname: 'Petit',
        isPublisher: true,
        isMale: false,
        publisherGroupId: group.id,
        congregationId,
      },
    })
    await testDb.publisherGroup.updateMany({ where: { congregationId }, data: { updatedAt: PAST } })
    const form = {
      firstname: 'Claire',
      lastname: 'Petit',
      gender: 'female',
      birthDate: null,
      baptismDate: null,
      isHelder: false,
      isServant: false,
      isAnointed: false,
      groupId: group.id,
      phone: '',
      address: '',
      email: '',
    }
    const before = await version()

    await withScope(congregationId, tx =>
      memberAggregate.updateIdentity(tx, claire.id, congregationId, aliceAccountIdInner, {
        ...form,
        phone: '06 12 34 56 78',
      }),
    )
    expect(await version()).toEqual(before)

    await withScope(congregationId, tx =>
      memberAggregate.updateIdentity(tx, claire.id, congregationId, aliceAccountIdInner, {
        ...form,
        lastname: 'Petit-Renaud',
      }),
    )
    expect((await version())?.getTime()).toBeGreaterThan(before?.getTime() ?? 0)
  })
})

describe('getContentVersion (integration)', () => {
  it('returns a date for publisher-groups when groups exist', async () => {
    const result = await withScope(congregationId, tx =>
      getContentVersion(tx, 'publisher-groups', null, congregationId, { prepares: true }),
    )

    expect(result).toBeInstanceOf(Date)
  })

  it('returns a date for pioneers when pioneers exist', async () => {
    const result = await withScope(congregationId, tx =>
      getContentVersion(tx, 'pioneers', null, congregationId, { prepares: true }),
    )

    expect(result).toBeInstanceOf(Date)
  })

  it('returns a date for programme with future events', async () => {
    const result = await withScope(congregationId, tx =>
      getContentVersion(tx, 'programme', `midweek-${ts}`, congregationId, { prepares: true }),
    )

    expect(result).toBeInstanceOf(Date)
  })

  it('returns null for unknown type', async () => {
    const result = await withScope(congregationId, tx =>
      getContentVersion(tx, 'unknown', null, congregationId, { prepares: true }),
    )

    expect(result).toBeNull()
  })
})

// --- markDynamicDocumentViewed ---

describe('markDynamicDocumentViewed (integration)', () => {
  it('creates a view record and can update it', async () => {
    const settings = await withScope(congregationId, tx =>
      tx.boardDynamicDocumentSettings.findFirst({ where: { congregationId } }),
    )
    expect(settings).not.toBeNull()
    const settingsId = settings?.id ?? 0

    // First view — userId on BoardDynamicDocumentView points at UserAccount.
    await withScope(congregationId, tx => markDynamicDocumentViewed(tx, settingsId, aliceAccountIdInner))

    const view = await withScope(congregationId, tx =>
      tx.boardDynamicDocumentView.findFirst({
        where: { settingsId, userId: aliceAccountIdInner },
      }),
    )
    expect(view).not.toBeNull()
    const firstViewedAt = view?.viewedAt ?? new Date(0)

    // Second view (upsert should update timestamp)
    await new Promise(r => setTimeout(r, 50))
    await withScope(congregationId, tx => markDynamicDocumentViewed(tx, settingsId, aliceAccountIdInner))

    const updatedView = await withScope(congregationId, tx =>
      tx.boardDynamicDocumentView.findFirst({
        where: { settingsId, userId: aliceAccountIdInner },
      }),
    )
    expect(updatedView).not.toBeNull()
    expect(updatedView?.viewedAt.getTime()).toBeGreaterThanOrEqual(firstViewedAt.getTime())
  })
})
