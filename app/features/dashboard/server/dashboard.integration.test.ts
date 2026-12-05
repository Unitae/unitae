import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { setScheduleResponsible } from '~/tests/helpers/schedule-responsible'
import { settleFixtureSchedules } from '~/tests/helpers/settle-fixture-schedules'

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

// The readers hand out item ids: a part or a service written to the old tables is read as the item it mirrors.
const itemIdOfPart = async (tx: Tx, legacyPartId: number) =>
  (await tx.item.findUniqueOrThrow({ where: { legacyPartId }, select: { id: true } })).id
const itemIdOfService = async (tx: Tx, legacyServiceId: number) =>
  (await tx.item.findUniqueOrThrow({ where: { legacyServiceId }, select: { id: true } })).id

const ts = Date.now()
let congregationId: number
let aliceId: number
let aliceAccountId: number
let bobId: number
let bobAccountId: number
let pastEventId: number

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `Dashboard Test ${ts}`, slug: `dashboard-test-${ts}`, active: true },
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
        email: `alice-dash-${ts}@test.com`,
        password: 'hashed',
        active: true,
        memberId: aliceMember.id,
        congregationId,
      },
    })
    aliceId = aliceMember.id
    aliceAccountId = aliceAccount.id

    const bobMember = await tx.member.create({
      data: {
        firstname: 'Bob',
        lastname: 'Martin',
        isPublisher: true,
        congregationId,
      },
    })
    const bobAccount = await tx.userAccount.create({
      data: {
        email: `bob-dash-${ts}@test.com`,
        password: 'hashed',
        active: true,
        memberId: bobMember.id,
        congregationId,
      },
    })
    bobId = bobMember.id
    bobAccountId = bobAccount.id

    // Territory with attribution to Alice
    const territory = await tx.territory.create({
      data: { number: `T-DASH-${ts}`, type: TerritoryKindKey.Classical, congregationId },
    })

    await tx.attribution.create({
      data: {
        publisherId: aliceId,
        territoryId: territory.id,
        startDate: new Date('2026-01-01'),
        lateDate: new Date('2026-03-01'), // overdue
        congregationId,
      },
    })

    await tx.attribution.create({
      data: {
        publisherId: aliceId,
        territoryId: territory.id,
        startDate: new Date('2026-01-01'),
        lateDate: new Date('2026-03-01'),
        endDate: new Date('2026-02-15'), // completed, should not appear
        congregationId,
      },
    })

    // Board documents
    const section = await tx.boardSection.create({
      data: { name: `Section ${ts}`, order: 0, congregationId },
    })

    await tx.boardDocument.create({
      data: {
        title: `Unread PDF ${ts}`,
        sectionId: section.id,
        visibleFrom: new Date('2026-01-01'),
        visibleUntil: null,
        congregationId,
      },
    })

    const readDoc = await tx.boardDocument.create({
      data: {
        title: `Read PDF ${ts}`,
        sectionId: section.id,
        visibleFrom: new Date('2026-01-01'),
        visibleUntil: null,
        congregationId,
      },
    })

    // Mark doc as read by Alice
    await tx.boardDocumentView.create({
      data: { documentId: readDoc.id, userId: aliceAccountId, viewedAt: new Date(), congregationId },
    })

    // Future event with programme assignments
    const eventKind = await tx.eventTemplate.create({
      data: { name: 'Midweek', key: `midweek-${ts}`, color: '#00aa00', attendanceKind: 'midweek', congregationId },
    })

    const futureEvent = await tx.event.create({
      data: {
        name: `Future Meeting ${ts}`,
        templateId: eventKind.id,
        startDate: new Date('2027-06-01T19:00:00Z'),
        endDate: new Date('2027-06-01T21:00:00Z'),
        createdById: aliceAccountId,
        congregationId,
        status: 'released',
      },
    })

    await tx.eventPart.create({
      data: {
        eventId: futureEvent.id,
        assigneeId: aliceId,
        assistantId: bobId,
        name: 'Talk',
        section: 'main',
        order: 1,
        topic: 'Love',
        durationMin: 10,
        congregationId,
      },
    })

    await tx.eventPart.create({
      data: {
        eventId: futureEvent.id,
        assigneeId: bobId,
        name: 'Reading',
        section: 'main',
        order: 2,
        congregationId,
      },
    })

    // A visiting speaker holds this part instead of a member.
    const visitor = await tx.externalSpeaker.create({ data: { name: 'Paul Visiteur', congregationId } })
    await tx.eventPart.create({
      data: {
        eventId: futureEvent.id,
        externalSpeakerId: visitor.id,
        allowExternalSpeaker: true,
        name: 'Public talk',
        section: 'main',
        order: 3,
        congregationId,
      },
    })

    await tx.eventServicePart.create({
      data: {
        eventId: futureEvent.id,
        assigneeId: bobId,
        name: 'Sound',
        congregationId,
      },
    })

    // Past meeting of a counted type (should not appear in getNextMeeting)
    const past = await tx.event.create({
      data: {
        name: `Past Meeting ${ts}`,
        templateId: eventKind.id,
        startDate: new Date('2025-01-01T19:00:00Z'),
        endDate: new Date('2025-01-01T21:00:00Z'),
        createdById: aliceAccountId,
        congregationId,
        status: 'released',
      },
    })
    pastEventId = past.id
    await settleFixtureSchedules(tx as never, congregationId)
  })
})

afterAll(async () => {
  await withScope(congregationId, async tx => {
    await tx.eventServicePart.deleteMany({ where: { congregationId } })
    await tx.eventPart.deleteMany({ where: { congregationId } })
    await tx.externalSpeaker.deleteMany({ where: { congregationId } })
    await tx.event.deleteMany({ where: { congregationId } })
    await tx.eventTemplate.deleteMany({ where: { congregationId } })
    await tx.boardDocument.deleteMany({ where: { congregationId } })
    await tx.boardSection.deleteMany({ where: { congregationId } })
    await tx.attribution.deleteMany({ where: { congregationId } })
    await tx.territory.deleteMany({ where: { congregationId } })
    await tx.userAccount.deleteMany({ where: { congregationId } })
    await tx.member.deleteMany({ where: { congregationId } })
  })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

// --- Import the module under test ---

const { getUserTerritories, getBoardDocuments, getNextMeeting, getConflictingAssignments } = await import(
  './dashboard.server'
)
const { getResponsibleConflicts } = await import('./get-responsible-conflicts.server')
const { refreshConflictFlags } = await import('~/features/events/server/refresh-conflict-flags.server')

// --- Tests ---

describe('getUserTerritories (integration)', () => {
  it('returns only active attributions for the user', async () => {
    const result = await withScope(congregationId, tx => getUserTerritories(tx, aliceId))
    // Only the attribution without endDate should appear
    expect(result).toHaveLength(1)
    expect(result[0].status).toBe('overdue')
  })

  it('returns empty array for user with no attributions', async () => {
    const result = await withScope(congregationId, tx => getUserTerritories(tx, bobId))
    expect(result).toEqual([])
  })
})

describe('getBoardDocuments (integration)', () => {
  it('counts only unread visible documents for the user, and marks which ones they read', async () => {
    const { recent, unread } = await withScope(congregationId, tx =>
      getBoardDocuments(tx, aliceAccountId, congregationId, { prepares: true }),
    )
    // 1 unread PDF (the other was marked as read)
    expect(unread).toBe(1)
    expect(recent.find(d => d.title.includes('Read PDF'))?.alreadyViewed).toBe(true)
    expect(recent.find(d => d.title.includes('Unread PDF'))?.alreadyViewed).toBe(false)
  })

  it('counts all documents as unread for a user who read nothing', async () => {
    const { unread } = await withScope(congregationId, tx =>
      getBoardDocuments(tx, bobAccountId, congregationId, { prepares: true }),
    )
    // Bob has read nothing — both PDFs are unread
    expect(unread).toBe(2)
  })
})

describe('getNextMeeting (integration)', () => {
  it('returns the next future event with programme data', async () => {
    const result = await withScope(congregationId, tx =>
      getNextMeeting(tx, aliceId, congregationId, { prepares: true }),
    )
    expect(result).not.toBeNull()
    expect(result?.name).toContain('Future Meeting')
    expect(result?.eventParts.length).toBeGreaterThanOrEqual(2)
    expect(result?.eventServiceParts.length).toBeGreaterThanOrEqual(1)
  })

  it('carries what the programme overview shows: duration, track and conflict flag', async () => {
    const result = await withScope(congregationId, tx =>
      getNextMeeting(tx, aliceId, congregationId, { prepares: true }),
    )
    const talk = result?.eventParts.find(p => p.name === 'Talk')
    expect(talk).toMatchObject({ durationMin: 10, track: '', trackOrder: null, hasConflict: false })
  })

  it('names the visiting speaker of a part no member holds', async () => {
    const result = await withScope(congregationId, tx =>
      getNextMeeting(tx, aliceId, congregationId, { prepares: true }),
    )
    const talk = result?.eventParts.find(p => p.name === 'Public talk')
    expect(talk).toMatchObject({ assignee: null, externalSpeaker: { name: 'Paul Visiteur' } })
  })

  it('identifies parts assigned to the user (as assignee)', async () => {
    const result = await withScope(congregationId, tx =>
      getNextMeeting(tx, aliceId, congregationId, { prepares: true }),
    )
    expect(result?.userPartIds).toHaveLength(1)
    const userPart = result?.eventParts.find(p => result.userPartIds.includes(p.id))
    expect(userPart?.name).toBe('Talk')
  })

  it('identifies parts assigned to the user (as assistant)', async () => {
    const result = await withScope(congregationId, tx => getNextMeeting(tx, bobId, congregationId, { prepares: true }))
    // Bob is assistant on Talk and assignee on Reading
    expect(result?.userPartIds).toHaveLength(2)
    expect(result?.userServicePartIds).toHaveLength(1)
  })

  it('does not return past events', async () => {
    const result = await withScope(congregationId, tx =>
      getNextMeeting(tx, aliceId, congregationId, { prepares: true }),
    )
    expect(result?.id).not.toBe(pastEventId)
  })
})

describe('getConflictingAssignments (integration)', () => {
  type SeedOpts = {
    name: string
    startDate: Date
    endDate?: Date
    eventParts?: { assigneeId?: number | null; assistantId?: number | null; hasConflict?: boolean; name?: string }[]
    eventServiceParts?: { assigneeId: number; hasConflict?: boolean; name?: string }[]
    cong?: number
    createdById?: number
  }

  function seedEvent(opts: SeedOpts) {
    const cong = opts.cong ?? congregationId
    return withScope(cong, async tx => {
      const eventKind = await tx.eventTemplate.findFirstOrThrow({
        where: { congregationId: cong, key: { not: 'day-off' } },
      })
      const event = await tx.event.create({
        data: {
          name: opts.name,
          templateId: eventKind.id,
          startDate: opts.startDate,
          endDate: opts.endDate ?? new Date(opts.startDate.getTime() + 2 * 60 * 60 * 1000),
          createdById: opts.createdById ?? aliceAccountId,
          congregationId: cong,
          // Every publisher-facing query reads published schedules only: released, the fixture's schedules come
          // out published when settleFixtureSchedules settles them.
          status: 'released',
        },
      })
      const partIds = await Promise.all(
        (opts.eventParts ?? []).map(async (p, i) => {
          const created = await tx.eventPart.create({
            data: {
              eventId: event.id,
              assigneeId: p.assigneeId ?? null,
              assistantId: p.assistantId ?? null,
              name: p.name ?? `Part ${i}`,
              section: 'main',
              order: i,
              hasConflict: p.hasConflict ?? false,
              congregationId: cong,
            },
          })
          return created.id
        }),
      )
      const servicePartIds = await Promise.all(
        (opts.eventServiceParts ?? []).map(async sr => {
          const created = await tx.eventServicePart.create({
            data: {
              eventId: event.id,
              assigneeId: sr.assigneeId,
              name: sr.name ?? 'Service',
              hasConflict: sr.hasConflict ?? false,
              congregationId: cong,
            },
          })
          return created.id
        }),
      )
      await settleFixtureSchedules(tx as never, cong)
      return {
        eventId: event.id,
        partIds: await Promise.all(partIds.map(id => itemIdOfPart(tx, id))),
        servicePartIds: await Promise.all(servicePartIds.map(id => itemIdOfService(tx, id))),
      }
    })
  }

  async function cleanupEvent(eventId: number, cong: number = congregationId) {
    await withScope(cong, async tx => {
      await tx.eventServicePart.deleteMany({ where: { eventId, congregationId: cong } })
      await tx.eventPart.deleteMany({ where: { eventId, congregationId: cong } })
      await tx.event.delete({ where: { id_congregationId: { id: eventId, congregationId: cong } } })
    })
  }

  it('returns the conflict when the user is the part assignee', async () => {
    const seeded = await seedEvent({
      name: 'Assignee Conflict',
      startDate: new Date('2027-08-01T19:00:00Z'),
      eventParts: [{ assigneeId: aliceId, hasConflict: true, name: 'Discours' }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result).not.toBeNull()
      expect(result?.kind).toBe('part')
      expect(result?.id).toBe(seeded.partIds[0])
      expect(result?.name).toBe('Discours')
    } finally {
      await cleanupEvent(seeded.eventId)
    }
  })

  it('returns the conflict when the user is the part assistant (not assignee)', async () => {
    const seeded = await seedEvent({
      name: 'Assistant Conflict',
      startDate: new Date('2027-08-02T19:00:00Z'),
      eventParts: [{ assigneeId: bobId, assistantId: aliceId, hasConflict: true, name: 'Lecture' }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result?.kind).toBe('part')
      expect(result?.id).toBe(seeded.partIds[0])
    } finally {
      await cleanupEvent(seeded.eventId)
    }
  })

  it('returns the conflict for a service role with kind="service-role"', async () => {
    const seeded = await seedEvent({
      name: 'Service Role Conflict',
      startDate: new Date('2027-08-03T19:00:00Z'),
      eventServiceParts: [{ assigneeId: aliceId, hasConflict: true, name: 'Son' }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result?.kind).toBe('service-role')
      expect(result?.id).toBe(seeded.servicePartIds[0])
      expect(result?.name).toBe('Son')
    } finally {
      await cleanupEvent(seeded.eventId)
    }
  })

  it('picks the earliest conflict when several exist across part and service role', async () => {
    const later = await seedEvent({
      name: 'Later Part',
      startDate: new Date('2027-09-15T19:00:00Z'),
      eventParts: [{ assigneeId: aliceId, hasConflict: true }],
    })
    const earlier = await seedEvent({
      name: 'Earlier Service Role',
      startDate: new Date('2027-09-01T19:00:00Z'),
      eventServiceParts: [{ assigneeId: aliceId, hasConflict: true, name: 'Early Sound' }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result?.kind).toBe('service-role')
      expect(result?.name).toBe('Early Sound')
      expect(result?.id).toBe(earlier.servicePartIds[0])
    } finally {
      await cleanupEvent(earlier.eventId)
      await cleanupEvent(later.eventId)
    }
  })

  it('ignores assignments where hasConflict is false', async () => {
    const seeded = await seedEvent({
      name: 'No Conflict',
      startDate: new Date('2027-10-01T19:00:00Z'),
      eventParts: [{ assigneeId: aliceId, hasConflict: false }],
      eventServiceParts: [{ assigneeId: aliceId, hasConflict: false }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result).toBeNull()
    } finally {
      await cleanupEvent(seeded.eventId)
    }
  })

  it('ignores conflicts on past events', async () => {
    const seeded = await seedEvent({
      name: 'Past Conflict',
      startDate: new Date('2024-01-01T19:00:00Z'),
      endDate: new Date('2024-01-01T21:00:00Z'),
      eventParts: [{ assigneeId: aliceId, hasConflict: true }],
    })
    try {
      const result = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(result).toBeNull()
    } finally {
      await cleanupEvent(seeded.eventId)
    }
  })

  it('does not leak conflicts across congregations (RLS)', async () => {
    const otherTs = Date.now()
    const otherCong = await testDb.congregation.create({
      data: { name: `Dashboard Test Other ${otherTs}`, slug: `dashboard-test-other-${otherTs}`, active: true },
    })

    const otherSeed = await withScope(otherCong.id, async tx => {
      const otherKind = await tx.eventTemplate.create({
        data: { name: 'Midweek', key: `midweek-other-${otherTs}`, color: '#00aa00', congregationId: otherCong.id },
      })
      const otherMember = await tx.member.create({
        data: { firstname: 'Eve', lastname: 'Cross', isPublisher: true, congregationId: otherCong.id },
      })
      const otherAccount = await tx.userAccount.create({
        data: {
          email: `eve-cross-${otherTs}@test.com`,
          password: 'hashed',
          active: true,
          memberId: otherMember.id,
          congregationId: otherCong.id,
        },
      })
      const event = await tx.event.create({
        data: {
          name: 'Other Cong Event',
          templateId: otherKind.id,
          startDate: new Date('2027-11-01T19:00:00Z'),
          endDate: new Date('2027-11-01T21:00:00Z'),
          createdById: otherAccount.id,
          congregationId: otherCong.id,
          status: 'released',
        },
      })
      // Same numeric id range as Alice — guarantees that without RLS the other-cong row would match
      const part = await tx.eventPart.create({
        data: {
          eventId: event.id,
          assigneeId: otherMember.id,
          name: 'Discours',
          section: 'main',
          order: 1,
          hasConflict: true,
          congregationId: otherCong.id,
        },
      })
      await settleFixtureSchedules(tx as never, otherCong.id)
      return {
        otherKindId: otherKind.id,
        otherMemberId: otherMember.id,
        otherAccountId: otherAccount.id,
        eventId: event.id,
        partId: part.id,
      }
    })

    try {
      // Query as Alice's member id, but scoped to the other congregation:
      // RLS must hide the other-cong row even if some member id happened to collide.
      const aliceFromOtherCong = await withScope(otherCong.id, tx => getConflictingAssignments(tx, aliceId))
      expect(aliceFromOtherCong).toBeNull()

      // And from Alice's own congregation, the other cong's row must also be invisible.
      const aliceFromHerCong = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(aliceFromHerCong).toBeNull()
    } finally {
      await withScope(otherCong.id, async tx => {
        await tx.eventPart.delete({
          where: { id_congregationId: { id: otherSeed.partId, congregationId: otherCong.id } },
        })
        await tx.event.delete({
          where: { id_congregationId: { id: otherSeed.eventId, congregationId: otherCong.id } },
        })
        await tx.userAccount.delete({ where: { id: otherSeed.otherAccountId } })
        await tx.member.delete({ where: { id: otherSeed.otherMemberId } })
        await tx.eventTemplate.delete({
          where: { id_congregationId: { id: otherSeed.otherKindId, congregationId: otherCong.id } },
        })
      })
      await testDb.congregation.delete({ where: { id: otherCong.id } })
    }
  })

  // Invariant pin: the dashboard alert is correct only as long as `refreshConflictFlags`
  // keeps the assignment-level `hasConflict` flag in sync with the actual day-off state.
  // We exercise the "no overlapping day-off → flag must clear" path end-to-end, which
  // catches future regressions where refreshConflictFlags forgets to recompute the flag
  // for templated events or stops touching one of the two assignment tables.
  it('refreshConflictFlags clears stale hasConflict and the alert disappears', async () => {
    const setup = await withScope(congregationId, async tx => {
      const template = await tx.eventTemplate.create({
        data: {
          name: 'Invariant Template',
          key: `invariant-template-${ts}`,
          congregationId,
        },
      })
      const event = await tx.event.create({
        data: {
          name: 'Invariant Event',
          templateId: template.id,
          startDate: new Date('2027-12-01T19:00:00Z'),
          endDate: new Date('2027-12-01T21:00:00Z'),
          createdById: aliceAccountId,
          congregationId,
          status: 'released',
        },
      })
      // Pre-set the flag to true to simulate a stale conflict left over from a now-deleted day-off.
      const part = await tx.eventPart.create({
        data: {
          eventId: event.id,
          assigneeId: aliceId,
          name: 'Discours',
          section: 'main',
          order: 1,
          hasConflict: true,
          congregationId,
        },
      })
      const servicePart = await tx.eventServicePart.create({
        data: {
          eventId: event.id,
          assigneeId: aliceId,
          name: 'Son',
          hasConflict: true,
          congregationId,
        },
      })
      await settleFixtureSchedules(tx as never, congregationId)
      return {
        templateId: template.id,
        eventId: event.id,
        partId: await itemIdOfPart(tx, part.id),
        servicePartId: await itemIdOfService(tx, servicePart.id),
        oldPartId: part.id,
        oldServicePartId: servicePart.id,
      }
    })

    try {
      const before = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(before?.id).toBe(setup.partId)

      await withScope(congregationId, tx =>
        refreshConflictFlags(
          tx,
          aliceId,
          new Date('2027-11-30T00:00:00Z'),
          new Date('2027-12-02T00:00:00Z'),
          congregationId,
        ),
      )

      // refreshConflictFlags writes the item, which the old rows no longer follow.
      // A part's flag lives on its room row (parallel rooms R4); a duty's on its item.
      const partFlag = await withScope(congregationId, tx =>
        tx.itemRoom.findFirstOrThrow({ where: { itemId: setup.partId }, select: { hasConflict: true } }),
      )
      const serviceFlag = await withScope(congregationId, tx =>
        tx.item.findUniqueOrThrow({
          where: { id_congregationId: { id: setup.servicePartId, congregationId } },
          select: { hasConflict: true },
        }),
      )
      expect(partFlag.hasConflict).toBe(false)
      expect(serviceFlag.hasConflict).toBe(false)

      const after = await withScope(congregationId, tx => getConflictingAssignments(tx, aliceId))
      expect(after).toBeNull()
    } finally {
      await withScope(congregationId, async tx => {
        await tx.eventServicePart.delete({
          where: { id_congregationId: { id: setup.oldServicePartId, congregationId } },
        })
        await tx.eventPart.delete({
          where: { id_congregationId: { id: setup.oldPartId, congregationId } },
        })
        await tx.event.delete({ where: { id_congregationId: { id: setup.eventId, congregationId } } })
        await tx.eventTemplate.delete({
          where: { id_congregationId: { id: setup.templateId, congregationId } },
        })
      })
    }
  })

  // Invariant pin (responsible side): `getResponsibleConflicts` derives its
  // result from the persisted `hasConflict` flag with no caching layer, so
  // once the flag flips to `false` the responsible's card must vanish on
  // the next read. Mirrors the absentee-side "refreshConflictFlags clears
  // stale hasConflict and the alert disappears" pin earlier in this file.
  it('getResponsibleConflicts drops the entry when hasConflict clears on the underlying assignment', async () => {
    const setup = await withScope(congregationId, async tx => {
      const template = await tx.eventTemplate.create({
        data: {
          name: 'Responsible Invariant Template',
          key: `resp-invariant-template-${ts}`,
          congregationId,
        },
      })
      // Bob is the responsible for this template; Alice is the absentee. The delegation runs
      // through a role, so Bob has to be seated in it rather than named on the template.
      const responsibleRole = await tx.role.create({
        data: { key: `resp-invariant-role-${ts}`, name: 'Responsable invariant', congregationId },
      })
      await tx.userRoleAssignment.create({
        data: { userId: bobAccountId, roleId: responsibleRole.id, kind: 'leader', congregationId },
      })
      await tx.templateResponsible.create({
        data: {
          templateId: template.id,
          roleId: responsibleRole.id,
          congregationId,
        },
      })
      // As Réglages does: the template holds a part, so it has a programme schedule template, which takes Bob's role
      // (plan §10, « Modèles de planning »).
      await tx.templatePart.create({ data: { name: 'Discours', order: 0, templateId: template.id, congregationId } })
      await setScheduleResponsible(tx as never, template.id, responsibleRole.id, congregationId)
      const event = await tx.event.create({
        data: {
          name: 'Responsible Invariant Event',
          templateId: template.id,
          startDate: new Date('2028-01-05T19:00:00Z'),
          endDate: new Date('2028-01-05T21:00:00Z'),
          createdById: aliceAccountId,
          congregationId,
          status: 'released',
        },
      })
      const part = await tx.eventPart.create({
        data: {
          eventId: event.id,
          assigneeId: aliceId,
          name: 'Discours',
          section: 'main',
          order: 1,
          hasConflict: true,
          congregationId,
        },
      })
      await settleFixtureSchedules(tx as never, congregationId)
      return { templateId: template.id, eventId: event.id, partId: part.id }
    })

    try {
      // Bob is the responsible; he sees the outstanding conflict on the schedule his role answers for.
      const before = await withScope(congregationId, tx =>
        getResponsibleConflicts(tx, bobAccountId, congregationId, false),
      )
      expect(before.count).toBe(1)
      expect(before.absenteeNames).toEqual(['Alice Dupont'])

      // Simulate resolution: the underlying assignment is no longer in conflict
      // (either the absence went away or the assignment was reassigned).
      // A part's conflict lives on its row (parallel rooms R5).
      await withScope(congregationId, tx =>
        tx.itemRoom.updateMany({ where: { item: { legacyPartId: setup.partId } }, data: { hasConflict: false } }),
      )

      const after = await withScope(congregationId, tx =>
        getResponsibleConflicts(tx, bobAccountId, congregationId, false),
      )
      expect(after).toEqual({ count: 0, absenteeNames: [], totalAbsenteesCount: 0 })
    } finally {
      await withScope(congregationId, async tx => {
        await tx.eventPart.delete({
          where: { id_congregationId: { id: setup.partId, congregationId } },
        })
        await tx.event.delete({ where: { id_congregationId: { id: setup.eventId, congregationId } } })
        await tx.templateResponsible.deleteMany({ where: { templateId: setup.templateId } })
        await tx.userRoleAssignment.deleteMany({ where: { userId: bobAccountId } })
        await tx.role.deleteMany({ where: { key: `resp-invariant-role-${ts}` } })
        await tx.eventTemplate.delete({
          where: { id_congregationId: { id: setup.templateId, congregationId } },
        })
      })
    }
  })

  // A ProgramManager should see conflicts on events they don't own via a
  // template responsibility — including untemplated events, which have no
  // responsibles at all. This pins the "manager sees everything" branch of
  // the filter (the non-manager path is covered by unit tests).
  it('getResponsibleConflicts includes untemplated events for ProgramManager users', async () => {
    const setup = await withScope(congregationId, async tx => {
      const event = await tx.event.create({
        data: {
          name: 'Untemplated Manager Event',
          templateId: null,
          startDate: new Date('2028-02-10T19:00:00Z'),
          endDate: new Date('2028-02-10T21:00:00Z'),
          createdById: aliceAccountId,
          congregationId,
          status: 'released',
        },
      })
      const part = await tx.eventPart.create({
        data: {
          eventId: event.id,
          assigneeId: aliceId,
          name: 'Custom part',
          section: 'main',
          order: 1,
          hasConflict: true,
          congregationId,
        },
      })
      await settleFixtureSchedules(tx as never, congregationId)
      return { eventId: event.id, partId: part.id }
    })

    try {
      // Bob is neither a template responsible nor a manager — must see nothing.
      const nonManager = await withScope(congregationId, tx =>
        getResponsibleConflicts(tx, bobAccountId, congregationId, false),
      )
      expect(nonManager.count).toBe(0)

      // ProgramManager path — same query, isProgramManager=true — must include it.
      const asManager = await withScope(congregationId, tx =>
        getResponsibleConflicts(tx, bobAccountId, congregationId, true),
      )
      expect(asManager.count).toBe(1)
      expect(asManager.absenteeNames).toEqual(['Alice Dupont'])
    } finally {
      await withScope(congregationId, async tx => {
        await tx.eventPart.delete({
          where: { id_congregationId: { id: setup.partId, congregationId } },
        })
        await tx.event.delete({ where: { id_congregationId: { id: setup.eventId, congregationId } } })
      })
    }
  })
})
