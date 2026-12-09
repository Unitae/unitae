import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { resolveEligibleUserIds } from '~/features/events/server/allowed-roles.server'
import { updatePartAssignment } from '~/features/events/server/event-parts.server'
import { updateServicePartAssignment } from '~/features/events/server/event-service-parts.server'
import { createProgrammeOnDay } from '~/features/events/server/programme-creation.server'
import { upsertTemplatePart, upsertTemplateServicePart } from '~/features/events/server/template-items.server'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { fillFromKind } from '~/tests/helpers/fill-from-kind'

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

// An item's allowed roles name their slot: 'main' is the speaker, 'second' the reader.
const ASK_KIND: Record<string, string> = { main: 'speaker', second: 'reader' }

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const ts = Date.now()
let primaryCongId: number
let foreignCongId: number
let elderRoleId: number
let publisherRoleId: number
let foreignElderRoleId: number
let elderUserId: number
let elderAccountId: number
let plainPublisherUserId: number
let nonPublisherUserId: number
let templateId: number
let speakerPartId: number
let servicePartId: number
let foreignTemplatePartId: number
let customRoleId: number

beforeAll(async () => {
  const primary = await testDb.congregation.create({
    data: { name: `AllowedRoles Primary ${ts}`, slug: `ar-primary-${ts}`, active: true },
  })
  primaryCongId = primary.id

  const foreign = await testDb.congregation.create({
    data: { name: `AllowedRoles Foreign ${ts}`, slug: `ar-foreign-${ts}`, active: true },
  })
  foreignCongId = foreign.id

  await withScope(primaryCongId, async tx => {
    // Built-in roles (mirrors the seed order in built-in-roles.server.ts)
    const member = await tx.role.create({
      data: { key: 'member', isBuiltIn: true, congregationId: primaryCongId },
    })
    const memberRoleId = member.id

    const elder = await tx.role.create({
      data: { key: 'elder', isBuiltIn: true, congregationId: primaryCongId },
    })
    elderRoleId = elder.id

    const publisher = await tx.role.create({
      data: { key: 'publisher', isBuiltIn: true, congregationId: primaryCongId },
    })
    publisherRoleId = publisher.id

    // Members + accounts. The elder needs an account so tests that create
    // Events (`Event.createdById` -> UserAccount) can use it as the actor.
    const elderMember = await tx.member.create({
      data: {
        firstname: 'Elder',
        lastname: 'Person',
        isPublisher: true,
        congregationId: primaryCongId,
      },
    })
    elderUserId = elderMember.id
    const elderAccount = await tx.userAccount.create({
      data: {
        email: `elder-${ts}@test.com`,
        password: 'h',
        active: true,
        memberId: elderMember.id,
        congregationId: primaryCongId,
      },
    })
    elderAccountId = elderAccount.id

    const plainMember = await tx.member.create({
      data: {
        firstname: 'Plain',
        lastname: 'Publisher',
        isPublisher: true,
        congregationId: primaryCongId,
      },
    })
    plainPublisherUserId = plainMember.id

    const nonPubMember = await tx.member.create({
      data: {
        firstname: 'Non',
        lastname: 'Publisher',
        isPublisher: false,
        congregationId: primaryCongId,
      },
    })
    nonPublisherUserId = nonPubMember.id

    // Identity-role assignments live on Member. Empty allowed list resolves
    // via the `member` built-in role (every current Member). Targeted lists
    // resolve via specific identity roles like `elder` or `publisher`.
    await tx.memberRoleAssignment.createMany({
      data: [
        { memberId: elderUserId, roleId: memberRoleId, congregationId: primaryCongId },
        { memberId: elderUserId, roleId: elderRoleId, congregationId: primaryCongId },
        { memberId: elderUserId, roleId: publisherRoleId, congregationId: primaryCongId },
        { memberId: plainPublisherUserId, roleId: memberRoleId, congregationId: primaryCongId },
        { memberId: plainPublisherUserId, roleId: publisherRoleId, congregationId: primaryCongId },
        // Non-publisher (school student) is also a member — should be eligible by default
        { memberId: nonPublisherUserId, roleId: memberRoleId, congregationId: primaryCongId },
      ],
    })

    // Custom role assigned to the elder's UserAccount only (no MemberRoleAssignment).
    // Used by the regression test that verifies eligibility resolves through
    // both assignment tables, mirroring the three-source rule in #183.
    const custom = await tx.role.create({
      data: { key: `custom-${ts}`, name: 'Custom', isBuiltIn: false, congregationId: primaryCongId },
    })
    customRoleId = custom.id
    await tx.userRoleAssignment.create({
      data: { userId: elderAccountId, roleId: customRoleId, congregationId: primaryCongId },
    })

    // Template + parts + service role
    const template = await tx.eventTemplate.create({
      data: { name: 'Test Template', key: `t-${ts}`, congregationId: primaryCongId },
    })
    templateId = template.id
    // A type's items are its schedule templates': the speaker's part in a programme template, the service in a
    // duties template, both linked to the type.
    const programme = await tx.scheduleTemplate.create({
      data: { name: 'Test Template', kind: 'programme', congregationId: primaryCongId },
    })
    const duties = await tx.scheduleTemplate.create({
      data: { name: 'Services', kind: 'duty', congregationId: primaryCongId },
    })
    await tx.eventKindScheduleTemplate.createMany({
      data: [
        { eventKindId: templateId, scheduleTemplateId: programme.id, order: 0, congregationId: primaryCongId },
        { eventKindId: templateId, scheduleTemplateId: duties.id, order: 1, congregationId: primaryCongId },
      ],
    })
    speakerPartId = (
      await tx.templateItem.create({
        data: {
          name: 'Discours',
          section: '',
          track: '',
          order: 1,
          durationMin: 30,
          scheduleTemplateId: programme.id,
          congregationId: primaryCongId,
        },
      })
    ).id
    servicePartId = (
      await tx.templateItem.create({
        data: { name: 'Son', key: `son-${ts}`, scheduleTemplateId: duties.id, congregationId: primaryCongId },
      })
    ).id
  })

  await withScope(foreignCongId, async tx => {
    const foreignElder = await tx.role.create({
      data: { key: 'elder', isBuiltIn: true, congregationId: foreignCongId },
    })
    foreignElderRoleId = foreignElder.id

    const foreignProgramme = await tx.scheduleTemplate.create({
      data: { name: 'Foreign T', kind: 'programme', congregationId: foreignCongId },
    })
    foreignTemplatePartId = (
      await tx.templateItem.create({
        data: {
          name: 'Foreign Part',
          section: '',
          track: '',
          order: 1,
          durationMin: 10,
          scheduleTemplateId: foreignProgramme.id,
          congregationId: foreignCongId,
        },
      })
    ).id

    await tx.templateItemAllowedRole.create({
      data: {
        itemId: foreignTemplatePartId,
        roleId: foreignElderRoleId,
        slot: 'main',
        congregationId: foreignCongId,
      },
    })
  })
})

afterAll(async () => {
  for (const congId of [primaryCongId, foreignCongId]) {
    if (!congId) continue
    await withScope(congId, async tx => {
      await tx.templateItemAllowedRole.deleteMany({})
      await tx.item.deleteMany({})
      await tx.schedule.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.eventKindScheduleTemplate.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.event.deleteMany({})
      await tx.memberRoleAssignment.deleteMany({})
      await tx.userRoleAssignment.deleteMany({})
      await tx.role.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.member.deleteMany({})
    })
    // Drain fire-and-forget audit writes so the deleteMany below clears them all,
    // otherwise an in-flight write can land after cleanup and break the congregation FK.
    await flushPendingAuditWrites()
    await testDb.auditLog.deleteMany({ where: { congregationId: congId } })
  }
  await testDb.congregation.deleteMany({ where: { id: { in: [primaryCongId, foreignCongId] } } })
  await testDb.$disconnect()
})

describe('resolveEligibleUserIds (integration)', () => {
  it('returns every Member (via built-in `member` role) when allowed list is empty', async () => {
    const result = await withScope(primaryCongId, tx => resolveEligibleUserIds(tx, [], primaryCongId))
    // School-student (non-publisher) Members are now also eligible — the
    // member fallback is broader than the old publisher gate.
    expect(result.sort()).toEqual([elderUserId, plainPublisherUserId, nonPublisherUserId].sort())
  })

  it('returns only role-matching members when list is non-empty', async () => {
    const result = await withScope(primaryCongId, tx => resolveEligibleUserIds(tx, [elderRoleId], primaryCongId))
    expect(result).toEqual([elderUserId])
    expect(result).not.toContain(plainPublisherUserId)
  })

  it('does not leak users from another congregation', async () => {
    const result = await withScope(foreignCongId, tx => resolveEligibleUserIds(tx, [foreignElderRoleId], foreignCongId))
    expect(result).toEqual([])
  })

  it('includes members reached only via UserRoleAssignment on the linked account', async () => {
    const result = await withScope(primaryCongId, tx => resolveEligibleUserIds(tx, [customRoleId], primaryCongId))
    expect(result).toEqual([elderUserId])
  })
})

describe('upsertTemplatePart + RLS (integration)', () => {
  it('persists allowed-role rows scoped to the congregation', async () => {
    await withScope(primaryCongId, tx =>
      upsertTemplatePart(
        tx,
        templateId,
        {
          id: speakerPartId,
          name: 'Discours',
          section: '',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [elderRoleId],
          allowedReaderRoleIds: [publisherRoleId],
        },
        primaryCongId,
        elderAccountId,
      ),
    )

    const rows = await withScope(primaryCongId, tx =>
      tx.templateItemAllowedRole.findMany({
        where: { itemId: speakerPartId },
        orderBy: [{ slot: 'asc' }, { roleId: 'asc' }],
      }),
    )
    expect(rows).toHaveLength(2)
    expect(rows.map(r => ASK_KIND[r.slot]).sort()).toEqual(['reader', 'speaker'])
  })

  it('does not see allowed-role rows from another congregation', async () => {
    const rows = await withScope(primaryCongId, tx =>
      tx.templateItemAllowedRole.findMany({ where: { itemId: foreignTemplatePartId } }),
    )
    expect(rows).toEqual([])
  })
})

describe('upsertTemplateServicePart + RLS (integration)', () => {
  it('persists allowed-role rows for service role', async () => {
    await withScope(primaryCongId, tx =>
      upsertTemplateServicePart(
        tx,
        templateId,
        { id: servicePartId, name: 'Son', key: `son-${ts}`, allowedRoleIds: [elderRoleId] },
        primaryCongId,
        elderAccountId,
      ),
    )

    const rows = await withScope(primaryCongId, tx =>
      tx.templateItemAllowedRole.findMany({ where: { itemId: servicePartId } }),
    )
    expect(rows).toEqual([{ itemId: servicePartId, roleId: elderRoleId, slot: 'main', congregationId: primaryCongId }])
  })
})

describe('createProgrammeOnDay copies allowed roles (integration)', () => {
  it('copies template-part and service-role allowed-role lists onto the new event assignments', async () => {
    // Pre-condition: speakerPart has [elderRoleId speaker, publisherRoleId reader] from previous test
    // servicePart has [elderRoleId] from previous test
    const event = await withScope(primaryCongId, tx =>
      createProgrammeOnDay(
        tx,
        { templateId, day: '2099-01-15' },
        { congregationId: primaryCongId, timezone: 'UTC', actorId: elderAccountId },
      ),
    )

    const partAllowed = await withScope(primaryCongId, tx =>
      tx.itemAllowedRole.findMany({
        where: { item: { eventId: event.id, schedule: { kind: 'programme' } } },
        orderBy: { slot: 'asc' },
      }),
    )
    const byKind = partAllowed
      .map(r => ({ asKind: ASK_KIND[r.slot], roleId: r.roleId }))
      .sort((a, b) => a.asKind.localeCompare(b.asKind))
    expect(byKind).toEqual([
      { asKind: 'reader', roleId: publisherRoleId },
      { asKind: 'speaker', roleId: elderRoleId },
    ])

    const serviceAllowed = await withScope(primaryCongId, tx =>
      tx.itemAllowedRole.findMany({
        where: { item: { eventId: event.id, schedule: { kind: 'duty' } } },
      }),
    )
    expect(serviceAllowed.map(r => r.roleId)).toEqual([elderRoleId])
  })
})

describe('a schedule added from a template copies allowed roles (integration)', () => {
  it('copies template allowed-role lists onto a freeform event', async () => {
    const freeform = await withScope(primaryCongId, async tx => {
      const ev = await tx.event.create({
        data: {
          name: 'Freeform',
          startDate: new Date('2099-02-15T18:00:00Z'),
          endDate: new Date('2099-02-15T20:00:00Z'),
          createdById: elderAccountId,
          congregationId: primaryCongId,
        },
      })
      await fillFromKind(tx, ev.id, templateId, primaryCongId, elderAccountId)
      return ev
    })

    const partAllowed = await withScope(primaryCongId, tx =>
      tx.itemAllowedRole.findMany({
        where: { item: { eventId: freeform.id, schedule: { kind: 'programme' } } },
        orderBy: { slot: 'asc' },
      }),
    )
    expect(partAllowed.map(r => ASK_KIND[r.slot]).sort()).toEqual(['reader', 'speaker'])
  })
})

describe('updatePartAssignment + updateServicePartAssignment update allowed roles (integration)', () => {
  it('replaces existing allowed-role rows on update', async () => {
    const event = await withScope(primaryCongId, tx =>
      createProgrammeOnDay(
        tx,
        { templateId, day: '2099-03-15' },
        { congregationId: primaryCongId, timezone: 'UTC', actorId: elderAccountId },
      ),
    )

    const partAssignment = await withScope(primaryCongId, tx =>
      tx.item.findFirst({ where: { eventId: event.id, schedule: { kind: 'programme' } } }),
    )
    if (!partAssignment) throw new Error('part assignment missing')

    await withScope(primaryCongId, tx =>
      updatePartAssignment(
        tx,
        partAssignment.id,
        {
          name: 'Discours',
          section: '',
          track: '',
          order: 1,
          durationMin: 30,
          allowExternalSpeaker: false,
          allowedSpeakerRoleIds: [publisherRoleId], // was [elderRoleId]
          allowedReaderRoleIds: [], // was [publisherRoleId]
        },
        primaryCongId,
        elderAccountId,
      ),
    )

    const after = await withScope(primaryCongId, tx =>
      tx.itemAllowedRole.findMany({
        where: { itemId: partAssignment.id },
        orderBy: { slot: 'asc' },
      }),
    )
    expect(after).toEqual([
      { itemId: partAssignment.id, roleId: publisherRoleId, slot: 'main', congregationId: primaryCongId },
    ])
  })

  it('replaces service-role allowed-role rows on update', async () => {
    const event = await withScope(primaryCongId, tx =>
      createProgrammeOnDay(
        tx,
        { templateId, day: '2099-04-15' },
        { congregationId: primaryCongId, timezone: 'UTC', actorId: elderAccountId },
      ),
    )

    const serviceAssignment = await withScope(primaryCongId, tx =>
      tx.item.findFirst({ where: { eventId: event.id, schedule: { kind: 'duty' } } }),
    )
    if (!serviceAssignment) throw new Error('service assignment missing')

    await withScope(primaryCongId, tx =>
      updateServicePartAssignment(
        tx,
        serviceAssignment.id,
        { name: 'Son', allowedRoleIds: [] }, // clear allowed roles
        primaryCongId,
        elderAccountId,
      ),
    )

    const after = await withScope(primaryCongId, tx =>
      tx.itemAllowedRole.findMany({ where: { itemId: serviceAssignment.id } }),
    )
    expect(after).toEqual([])
  })
})
