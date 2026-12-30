import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import * as m from '~/i18n/paraglide/messages'
import type { MemberId } from '~/shared/types/branded'
import { PublisherType } from '~/shared/types/publisher-type'
import { kindIdOf } from '~/tests/helpers/territory-kinds'

const RESPONSIBLE_ERROR_RE = /responsible/i

// Audit is fire-and-forget; capture calls without touching the DB.
const auditMock = vi.fn()
vi.mock('~/shared/domain/audit.server', () => ({
  audit: (...args: unknown[]) => auditMock(...args),
  auditInTransaction: vi.fn(),
  AuditAction: {
    PublisherCreated: 'publisher.created',
    PublisherUpdated: 'publisher.updated',
    PublisherStatusChanged: 'publisher.status_changed',
    PublisherInactivated: 'publisher.inactivated',
    PublisherReactivated: 'publisher.reactivated',
    MemberLeft: 'member.left',
    MemberReturned: 'member.returned',
    UserAnonymized: 'user.anonymized',
    PublisherGroupMembershipChanged: 'publisher.group.membership_changed',
    PastoralVisitRecorded: 'publisher.pastoral_visit.recorded',
  },
}))

// The aggregate calls createPasswordResetToken from ~/features/authentication
// when a Member is created with an email. Stub it out — the integration test
// is scoped to the aggregate's DB writes + audit surface, not to the auth
// side effect.
vi.mock('~/features/authentication', () => ({
  createPasswordResetToken: vi.fn(),
}))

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
let congId: number
const congregationInfo = { id: 0, maxMembers: null, maxTerritories: null }

const memberAggregate = await import('./member.aggregate')
const { getGroup, listGroups } = await import('./groups.server')
const { LeadsGroupError, requireKindUnchangedSince, requireSamePublisherStatus } = await import(
  './member-preconditions.server'
)
const { ConflictError, NotFoundError } = await import('~/shared/errors/app-error.server')
const { LastAdminError } = await import('~/shared/auth/permissions.server')
const { seedBuiltInRoles } = await import('~/shared/domain/setup.server')

beforeAll(async () => {
  const cong = await testDb.congregation.create({
    data: { name: `MemAgg ${ts}`, slug: `mem-agg-${ts}`, active: true },
  })
  congId = cong.id
  congregationInfo.id = congId
  // syncBuiltInRoleAssignments requires the built-in Role rows to exist.
  await withScope(congId, tx => seedBuiltInRoles(tx, congId))
})

afterAll(async () => {
  await withScope(congId, async tx => {
    await tx.memberRoleAssignment.deleteMany({})
    await tx.userRoleAssignment.deleteMany({})
    await tx.rolePermission.deleteMany({})
    await tx.role.deleteMany({})
    await tx.userAccount.deleteMany({})
    await tx.member.updateMany({ data: { publisherGroupId: null } })
    await tx.publisherGroup.deleteMany({})
    await tx.attribution.deleteMany({})
    await tx.territory.deleteMany({})
    await tx.member.deleteMany({})
    await tx.dataDeletionRecord.deleteMany({})
  })
  await testDb.congregation.deleteMany({ where: { id: congId } })
  await testDb.$disconnect()
})

// male + baptized so the DB check constraint permits isServant/isHelder
// in tests that flip those flags.
const baseFormParams = {
  firstname: 'Alice',
  lastname: 'Smith',
  email: '',
  gender: 'male',
  birthDate: null,
  baptismDate: '2010-05-15',
  isHelder: false,
  isServant: false,
  isAnointed: false,
  groupId: null,
  type: PublisherType.Normal,
  phone: '',
  address: '',
  arrivedAt: null as string | null,
}

// setPioneerType and bulkUpdateType are gone with the Member.type column. What bulkUpdateType did
// for the permanent-auxiliary setting now lives in endOngoingEnrolmentsOfType, covered in
// pioneer-enrolment.workflow.integration.test.ts; setPioneerType has no successor because nothing
// caches the status any more.
describe('member.aggregate — integration', () => {
  it('createMember persists the row and audits PublisherCreated', async () => {
    auditMock.mockClear()
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Create-${ts}`,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const row = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(row.firstname).toBe(`Create-${ts}`)
    expect(row.isPublisher).toBe(true)
    expect(row.isMale).toBe(true)
    expect(row.baptismDate).not.toBeNull()
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'publisher.created', entityId: member.id }),
    )
  })

  it('updateIdentity makes an unbaptized publisher a student, re-syncs their roles and audits the change', async () => {
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Toggle-${ts}`,
        baptismDate: null,
        congregationId: congId,
        actorId: 1,
      }),
    )

    auditMock.mockClear()
    await withScope(congId, tx =>
      memberAggregate.updateIdentity(tx, member.id, congId, 1, {
        ...baseFormParams,
        firstname: `Toggle-${ts}`,
        baptismDate: null,
        isPublisher: false,
      }),
    )

    const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(after.isPublisher).toBe(false)
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'publisher.status_changed', metadata: { isPublisher: false } }),
    )
    const roles = await testDb.memberRoleAssignment.findMany({
      where: { memberId: member.id },
      select: { role: { select: { key: true } } },
    })
    expect(roles.map(({ role }) => role.key).sort()).toEqual(['member', 'ministry-school-student'])
  })

  describe('the kinds of person', () => {
    type KindFields = Partial<Omit<typeof baseFormParams, 'baptismDate' | 'groupId'>> & {
      groupId?: number | null
      baptismDate?: string | null
      isPublisher?: boolean
    }
    const create = (fields: KindFields) =>
      withScope(congId, tx =>
        memberAggregate.createMember(tx, congregationInfo as never, {
          ...baseFormParams,
          ...fields,
          firstname: `Kind-${ts}`,
          congregationId: congId,
          actorId: 1,
        }),
      )
    const save = (id: number, fields: KindFields) =>
      withScope(congId, tx =>
        memberAggregate.updateIdentity(tx, id, congId, 1, { ...baseFormParams, firstname: `Kind-${ts}`, ...fields }),
      )
    const enrol = (memberId: number) =>
      withScope(congId, tx =>
        tx.pioneerEnrolment.create({
          data: {
            memberId,
            congregationId: congId,
            type: PublisherType.PionnierPermanant,
            startMonth: 8,
            startYear: 2020,
          },
        }),
      )

    it('creates a student', async () => {
      const student = await create({ isPublisher: false, baptismDate: null })
      expect(student.isPublisher).toBe(false)
    })

    it('makes a student a baptized publisher in one save', async () => {
      const student = await create({ isPublisher: false, baptismDate: null })
      auditMock.mockClear()
      const baptized = { isPublisher: true, baptismDate: '2024-06-15' }
      const saved = await save(student.id, baptized)
      expect(saved).toMatchObject({ isPublisher: true, baptismDate: new Date('2024-06-15') })
      const statusChanged = expect.objectContaining({ action: 'publisher.status_changed' })
      expect(auditMock).toHaveBeenCalledWith(statusChanged)
      const roles = await testDb.memberRoleAssignment.findMany({
        where: { memberId: student.id },
        select: { role: { select: { key: true } } },
      })
      const keys = roles.map(({ role }) => role.key)
      expect(keys).toEqual(expect.arrayContaining(['publisher', 'baptized']))
      expect(keys).not.toContain('ministry-school-student')

      auditMock.mockClear()
      await save(student.id, { ...baptized, phone: '0612345678' })
      expect(auditMock, 'an edit that keeps the status').not.toHaveBeenCalledWith(statusChanged)
    })

    it('expects the reports of a former student from the month they became a publisher', async () => {
      const now = new Date()
      const student = await create({ isPublisher: false, baptismDate: null })
      expect(student.publisherSince).toBeNull()
      // On record for four months.
      await testDb.member.update({
        where: { id: student.id },
        data: { createdAt: new Date(now.getFullYear(), now.getMonth() - 4, 2) },
      })
      const group = await testDb.publisherGroup.create({
        data: { name: `Kind-${ts}`, adress: '', congregationId: congId, responsibleId: student.id },
      })
      const saved = await save(student.id, { isPublisher: true, baptismDate: null, groupId: group.id })
      expect(saved.publisherSince?.getTime()).toBeGreaterThanOrEqual(now.getTime() - 1000)

      const page = await withScope(congId, tx => getGroup(tx, group.id, congId, { timezone: 'UTC', now }))
      const statuses = page?.members[0]?.reports.map(report => report.status)
      expect(new Set(statuses)).toEqual(new Set(['not-expected']))
      const [listed] = await withScope(congId, tx =>
        listGroups(tx, congId, { timezone: 'UTC', now, withReports: true }),
      )
      expect(listed?.reports).toMatchObject({ expected: 0 })

      const again = await save(student.id, {
        isPublisher: true,
        baptismDate: null,
        groupId: group.id,
        phone: '0612345678',
      })
      expect(again.publisherSince, 'a later edit').toEqual(saved.publisherSince)
      await testDb.member.update({ where: { id: student.id }, data: { publisherGroupId: null } })
      await testDb.publisherGroup.delete({ where: { id: group.id } })
    })

    it('keeps a student a student when the save does not say', async () => {
      const student = await create({ isPublisher: false, baptismDate: null })
      expect((await save(student.id, { baptismDate: null })).isPublisher).toBe(false)
    })

    it.each([
      ['a baptized publisher as a student', {}, { isPublisher: false, baptismDate: null }],
      ['an elder as unbaptized', { isHelder: true }, { isPublisher: true, baptismDate: null }],
    ])('refuses %s, on the kind, and changes nothing', async (_what, stored, wanted) => {
      const person = await create(stored)
      await expect(save(person.id, wanted)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', field: 'kind' })
      const after = await testDb.member.findUniqueOrThrow({ where: { id: person.id } })
      expect(after).toMatchObject({ isPublisher: true, baptismDate: person.baptismDate, isHelder: person.isHelder })
    })

    it('refuses to undo the baptism of a pioneer, and saves an older record without a date as it is', async () => {
      const pioneer = await create({})
      const { id } = await enrol(pioneer.id)
      await expect(save(pioneer.id, { baptismDate: null })).rejects.toMatchObject({ field: 'kind' })
      await testDb.pioneerEnrolment.update({ where: { id }, data: { endMonth: 7, endYear: 2021 } })
      await expect(save(pioneer.id, { baptismDate: null }), 'a service that ended').rejects.toMatchObject({
        field: 'kind',
      })

      const undated = await create({ baptismDate: null })
      await enrol(undated.id)
      expect((await save(undated.id, { baptismDate: null, phone: '0612345678' })).phone).toBe('0612345678')
    })

    it('refuses as a student someone holding a territory, until it is returned', async () => {
      const holder = await create({ baptismDate: null })
      const territory = await testDb.territory.create({
        data: { number: `Kind-${ts}`, kindId: await kindIdOf(testDb, congId), notes: '', congregationId: congId },
      })
      const held = await testDb.attribution.create({
        data: {
          publisherId: holder.id,
          territoryId: territory.id,
          startDate: new Date('2026-01-05'),
          lateDate: new Date('2026-05-05'),
          notes: '',
          congregationId: congId,
        },
      })
      const toStudent = () => save(holder.id, { baptismDate: null, isPublisher: false })
      await expect(toStudent()).rejects.toMatchObject({
        field: 'kind',
        message: m.publishers_form_kind_error_territory(),
      })
      await testDb.attribution.update({ where: { id: held.id }, data: { pausedAt: new Date('2026-02-01') } })
      await expect(toStudent()).rejects.toMatchObject({
        field: 'kind',
        message: m.publishers_form_kind_error_territory_paused(),
      })

      await testDb.attribution.update({ where: { id: held.id }, data: { endDate: new Date('2026-02-05') } })
      expect((await toStudent()).isPublisher).toBe(false)
    })

    it('keeps the status of someone the reader may not switch', async () => {
      const person = await create({ baptismDate: null })
      const check = (isPublisher: boolean) =>
        withScope(congId, tx => requireSamePublisherStatus(tx, person.id, congId, isPublisher))
      await expect(check(true)).resolves.toBeUndefined()
      await expect(check(false)).rejects.toMatchObject({ field: 'kind' })

      await save(person.id, { baptismDate: null, isPublisher: false })
      await expect(check(false)).resolves.toBeUndefined()
      await expect(check(true), 'nor make a student a publisher').rejects.toMatchObject({ field: 'kind' })
    })

    it('refuses a page opened before someone else changed the kind', async () => {
      const person = await create({ isPublisher: false, baptismDate: null })
      const openedAs = (kind: 'student' | 'unbaptized') =>
        withScope(congId, tx => requireKindUnchangedSince(tx, person.id, congId, kind))
      await expect(openedAs('student')).resolves.toBeUndefined()
      await save(person.id, { isPublisher: true, baptismDate: null })
      await expect(openedAs('student')).rejects.toMatchObject({ field: 'kind' })
      await expect(openedAs('unbaptized')).resolves.toBeUndefined()
    })
  })

  it('setLifecycle(left) stamps leftAt and drops built-in role assignments', async () => {
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Left-${ts}`,
        isServant: true,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const rolesBefore = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })
    expect(rolesBefore).toBeGreaterThan(0)

    auditMock.mockClear()
    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'left'))

    const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(after.leftAt).not.toBeNull()
    const rolesAfter = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })
    expect(rolesAfter).toBe(0)
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.left' }))
  })

  // Leaving takes the login's roles: without this, the congregation would have no administrator, and the nightly sweep
  // would later erase the account.
  it('setLifecycle(left) refuses the last administrator, and changes nothing', async () => {
    const { memberId, spareRole } = await withScope(congId, async tx => {
      const permission = await tx.permission.findFirstOrThrow({ where: { key: 'can-do-anything' } })
      const role = await tx.role.create({ data: { key: `admins-${ts}`, name: `Admins ${ts}`, congregationId: congId } })
      await tx.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id, congregationId: congId } })
      const member = await tx.member.create({ data: { firstname: 'Last', lastname: 'ADMIN', congregationId: congId } })
      const account = await tx.userAccount.create({
        data: { email: `last-admin-${ts}@test.com`, password: 'x', memberId: member.id, congregationId: congId },
      })
      await tx.userRoleAssignment.create({ data: { userId: account.id, roleId: role.id, congregationId: congId } })
      return { memberId: member.id as MemberId, spareRole: role.id }
    })
    const leave = () => withScope(congId, tx => memberAggregate.setLifecycle(tx, memberId, congId, 1, 'left'))

    await expect(leave()).rejects.toBeInstanceOf(LastAdminError)
    expect((await testDb.member.findUniqueOrThrow({ where: { id: memberId } })).leftAt).toBeNull()
    expect(await testDb.userRoleAssignment.count({ where: { roleId: spareRole } })).toBe(1)

    // With another administrator, they may leave.
    await withScope(congId, async tx => {
      const other = await tx.userAccount.create({
        data: { email: `other-admin-${ts}@test.com`, password: 'x', congregationId: congId },
      })
      await tx.userRoleAssignment.create({ data: { userId: other.id, roleId: spareRole, congregationId: congId } })
    })
    await leave()
    expect((await testDb.member.findUniqueOrThrow({ where: { id: memberId } })).leftAt).not.toBeNull()
  })

  it.each(['overseer', 'assistant'] as const)(
    'setLifecycle(left) refuses a group’s %s until someone else has that role, and changes nothing',
    async role => {
      const person = (firstname: string) =>
        testDb.member.create({ data: { firstname: `${firstname}-${ts}`, lastname: role, congregationId: congId } })
      const [leader, other, replacement] = [await person('Leads'), await person('Other'), await person('Next')]
      const group = await testDb.publisherGroup.create({
        data: {
          name: `Leaves-${role}-${ts}`,
          adress: '',
          responsibleId: role === 'overseer' ? leader.id : other.id,
          deputyId: role === 'assistant' ? leader.id : null,
          congregationId: congId,
        },
      })
      const leave = () =>
        withScope(congId, tx => memberAggregate.setLifecycle(tx, leader.id as MemberId, congId, 1, 'left'))

      const refused = await leave().catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(LeadsGroupError)
      expect((refused as Error).message).toContain(group.name)
      expect((await testDb.member.findUniqueOrThrow({ where: { id: leader.id } })).leftAt).toBeNull()

      await testDb.publisherGroup.update({
        where: { id: group.id },
        data: role === 'overseer' ? { responsibleId: replacement.id } : { deputyId: null },
      })
      await leave()
      expect((await testDb.member.findUniqueOrThrow({ where: { id: leader.id } })).leftAt).not.toBeNull()
      await testDb.publisherGroup.delete({ where: { id: group.id } })
    },
  )

  it('setLifecycle(returned) clears leftAt and re-attaches built-in role assignments', async () => {
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Returned-${ts}`,
        isServant: true,
        congregationId: congId,
        actorId: 1,
      }),
    )
    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'left'))

    auditMock.mockClear()
    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'returned'))

    const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(after.leftAt).toBeNull()
    const rolesAfter = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })
    expect(rolesAfter).toBeGreaterThan(0)
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'member.returned' }))
  })

  it('setLifecycle(inactive) stamps inactiveAt without touching role assignments', async () => {
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Inactive-${ts}`,
        isServant: true,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const rolesBefore = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })

    auditMock.mockClear()
    await withScope(congId, tx =>
      memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'inactive', 'activity-created'),
    )

    const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(after.inactiveAt).not.toBeNull()
    const rolesAfter = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })
    expect(rolesAfter).toBe(rolesBefore) // identity flags unchanged
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'publisher.inactivated', metadata: { trigger: 'activity-created' } }),
    )
  })

  it('anonymize scrubs PII, drops role assignments, and stamps a deletion record', async () => {
    const member = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Anon-${ts}`,
        lastname: 'Original',
        phone: '0612345678',
        email: 'contact@example.com',
        isServant: true,
        arrivedAt: '2025-09-01',
        congregationId: congId,
        actorId: 1,
      }),
    )
    await testDb.member.update({ where: { id: member.id }, data: { lastPastoralVisitAt: new Date('2026-02-20') } })

    auditMock.mockClear()
    await withScope(congId, tx => memberAggregate.anonymize(tx, member.id as MemberId, congId, 1))

    const after = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(after.firstname).toBe('Utilisateur')
    expect(after.lastname).toBe('supprime')
    expect(after.phone).toBe('')
    expect(after.email).toBe('')
    expect(after.anonymizedAt).not.toBeNull()
    expect(after.leftAt).not.toBeNull()
    expect(after.isServant).toBe(false)
    // The pastoral follow-up dates are personal data too.
    expect(after.arrivedAt).toBeNull()
    expect(after.lastPastoralVisitAt).toBeNull()
    const rolesAfter = await testDb.memberRoleAssignment.count({ where: { memberId: member.id } })
    expect(rolesAfter).toBe(0)
    const deletion = await testDb.dataDeletionRecord.findFirst({
      where: { entityType: 'Member', entityId: member.id, congregationId: congId },
    })
    expect(deletion).not.toBeNull()
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'user.anonymized' }))
  })

  it('anonymize nulls the member`s publisherGroupId (Wave 8 regression)', async () => {
    // Seed a group; make the member a plain group member.
    const responsible = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `GrpRespA-${ts}`,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const grouped = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `Grouped-${ts}`,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const group = await testDb.publisherGroup.create({
      data: { name: `WaveGroupA-${ts}`, adress: '', responsibleId: responsible.id, congregationId: congId },
    })
    await testDb.member.update({ where: { id: grouped.id }, data: { publisherGroupId: group.id } })

    await withScope(congId, tx => memberAggregate.anonymize(tx, grouped.id as MemberId, congId, 1))

    const after = await testDb.member.findUniqueOrThrow({ where: { id: grouped.id } })
    expect(after.publisherGroupId).toBeNull()
    // Cleanup: cannot delete a group whose responsible is anonymized — leave it.
    await testDb.publisherGroup.delete({ where: { id: group.id } })
  })

  it('anonymize refuses when the member is a group`s responsible (Wave 8 regression)', async () => {
    const responsible = await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        firstname: `GrpRespB-${ts}`,
        congregationId: congId,
        actorId: 1,
      }),
    )
    const group = await testDb.publisherGroup.create({
      data: { name: `WaveGroupB-${ts}`, adress: '', responsibleId: responsible.id, congregationId: congId },
    })

    await expect(
      withScope(congId, tx => memberAggregate.anonymize(tx, responsible.id as MemberId, congId, 1)),
    ).rejects.toThrow(RESPONSIBLE_ERROR_RE)

    // Untouched — no PII scrub, no deletion record, no anonymizedAt.
    const after = await testDb.member.findUniqueOrThrow({ where: { id: responsible.id } })
    expect(after.anonymizedAt).toBeNull()
    expect(after.firstname).toBe(`GrpRespB-${ts}`)

    await testDb.publisherGroup.delete({ where: { id: group.id } })
  })
})

describe('memberAggregate.setGroup — integration', () => {
  function person(firstname: string, groupId: number | null = null) {
    return testDb.member.create({
      data: { firstname: `${firstname}-${ts}`, lastname: 'Set', congregationId: congId, publisherGroupId: groupId },
    })
  }

  function groupLedBy(responsibleId: number, name: string, deputyId: number | null = null) {
    return testDb.publisherGroup.create({
      data: { name: `${name}-${ts}`, adress: '', responsibleId, deputyId, congregationId: congId },
    })
  }

  async function groupOf(memberId: number) {
    return (await testDb.member.findUniqueOrThrow({ where: { id: memberId } })).publisherGroupId
  }

  it('moves a member into a group and records the move', async () => {
    const overseer = await person('SetResp1')
    const group = await groupLedBy(overseer.id, 'SetG1')
    const member = await person('SetMember1')
    auditMock.mockClear()

    await withScope(congId, tx => memberAggregate.setGroup(tx, member.id, congId, group.id, 7))

    expect(await groupOf(member.id)).toBe(group.id)
    expect(auditMock).toHaveBeenCalledWith({
      action: 'publisher.group.membership_changed',
      congregationId: congId,
      actorId: 7,
      entityType: 'Member',
      entityId: member.id,
      metadata: { from: null, to: group.id },
    })
  })

  it('takes a member out of their group with null', async () => {
    const overseer = await person('SetResp2')
    const group = await groupLedBy(overseer.id, 'SetG2')
    const member = await person('SetMember2', group.id)

    await withScope(congId, tx => memberAggregate.setGroup(tx, member.id, congId, null, 7))

    expect(await groupOf(member.id)).toBeNull()
  })

  it("lets a group's overseer join the group he leads", async () => {
    const overseer = await person('SetResp3')
    const group = await groupLedBy(overseer.id, 'SetG3')

    await withScope(congId, tx => memberAggregate.setGroup(tx, overseer.id, congId, group.id, 7))

    expect(await groupOf(overseer.id)).toBe(group.id)
  })

  it.each(['overseer', 'assistant'] as const)(
    "refuses to take the last appointment of a group's %s until someone else leads it",
    async place => {
      const { leader, group } = await withScope(congId, async tx => {
        const data = { congregationId: congId, isPublisher: true, isMale: true, baptismDate: new Date('2010-05-15') }
        const person = (firstname: string, isHelder: boolean) =>
          tx.member.create({ data: { ...data, firstname, lastname: `${place}-${ts}`, isHelder } })
        const leader = await person('Leads', true)
        const other = await person('Other', true)
        const group = await tx.publisherGroup.create({
          data: {
            name: `Led-${place}-${ts}`,
            adress: '',
            congregationId: congId,
            responsibleId: place === 'overseer' ? leader.id : other.id,
            deputyId: place === 'assistant' ? leader.id : null,
          },
        })
        await tx.member.update({ where: { id: leader.id }, data: { publisherGroupId: group.id } })
        return { leader, group }
      })
      const save = (fields: Partial<typeof baseFormParams>) =>
        withScope(congId, tx =>
          memberAggregate.updateIdentity(tx, leader.id, congId, 1, {
            ...baseFormParams,
            groupId: group.id,
            ...fields,
          } as never),
        )

      await expect(save({ isHelder: false })).rejects.toMatchObject({ field: 'nomination' })
      await expect(save({ isHelder: false, gender: 'female' })).rejects.toMatchObject({ field: 'nomination' })
      expect((await testDb.member.findUniqueOrThrow({ where: { id: leader.id } })).isHelder).toBe(true)
      expect(await save({ isServant: true }), 'an elder may become a servant').toMatchObject({ isServant: true })

      // Older data: someone already leading without an appointment can still be edited.
      await testDb.member.update({ where: { id: leader.id }, data: { isServant: false } })
      expect((await save({ phone: '0612345678' })).phone).toBe('0612345678')

      await testDb.member.update({ where: { id: leader.id }, data: { isServant: true } })
      await testDb.publisherGroup.delete({ where: { id: group.id } })
      expect((await save({ groupId: null })).isServant, 'no longer leading').toBe(false)
    },
  )

  it("refuses to take a group's overseer out of the group he leads", async () => {
    const overseer = await person('SetResp4')
    const group = await groupLedBy(overseer.id, 'SetG4')
    await testDb.member.update({ where: { id: overseer.id }, data: { publisherGroupId: group.id } })

    await expect(
      withScope(congId, tx => memberAggregate.setGroup(tx, overseer.id, congId, null, 7)),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(await groupOf(overseer.id)).toBe(group.id)
  })

  it("refuses to move a group's deputy into another group", async () => {
    const deputy = await person('SetDep5')
    const led = await groupLedBy((await person('SetResp5')).id, 'SetG5', deputy.id)
    const other = await groupLedBy((await person('SetResp5b')).id, 'SetG5b')
    await testDb.member.update({ where: { id: deputy.id }, data: { publisherGroupId: led.id } })

    await expect(
      withScope(congId, tx => memberAggregate.setGroup(tx, deputy.id, congId, other.id, 7)),
    ).rejects.toBeInstanceOf(ConflictError)
    expect(await groupOf(deputy.id)).toBe(led.id)
  })

  it('writes nothing when the member is already in the group', async () => {
    const overseer = await person('SetResp6')
    const group = await groupLedBy(overseer.id, 'SetG6')
    const member = await person('SetMember6', group.id)
    auditMock.mockClear()

    await withScope(congId, tx => memberAggregate.setGroup(tx, member.id, congId, group.id, 7))

    expect(auditMock).not.toHaveBeenCalled()
  })
})

// Regression: the publisher form wrote the group straight through, so it could take a group's
// overseer or assistant out of the group they lead, which every other path refuses.
describe('memberAggregate.updateIdentity — the group of a group leader', () => {
  async function leaderOf(name: string, role: 'responsible' | 'deputy') {
    // A publisher: the form sends a baptism date, which the database only allows on one.
    const leader = await testDb.member.create({
      data: { firstname: `${name}-${ts}`, lastname: 'Lead', isPublisher: true, congregationId: congId },
    })
    const overseer =
      role === 'deputy'
        ? await testDb.member.create({
            data: { firstname: `${name}R-${ts}`, lastname: 'Lead', congregationId: congId },
          })
        : leader
    const group = await testDb.publisherGroup.create({
      data: {
        name: `${name}-${ts}`,
        adress: '',
        responsibleId: overseer.id,
        deputyId: role === 'deputy' ? leader.id : null,
        congregationId: congId,
      },
    })
    await testDb.member.update({ where: { id: leader.id }, data: { publisherGroupId: group.id } })
    return { leader, group }
  }

  const save = (memberId: number, firstname: string, groupId: number | null) =>
    withScope(congId, tx =>
      memberAggregate.updateIdentity(tx, memberId, congId, 1, { ...baseFormParams, firstname, groupId }),
    )
  const groupOf = async (memberId: number) =>
    (await testDb.member.findUniqueOrThrow({ where: { id: memberId } })).publisherGroupId

  it.each([
    ['overseer', 'responsible'],
    ['assistant', 'deputy'],
  ] as const)('refuses to take an %s out of the group they lead, and writes nothing', async (_who, role) => {
    const { leader, group } = await leaderOf(`IdLead-${role}`, role)

    await expect(save(leader.id, 'Renamed', null)).rejects.toBeInstanceOf(ConflictError)
    const after = await testDb.member.findUniqueOrThrow({ where: { id: leader.id } })
    expect(after.publisherGroupId).toBe(group.id)
    expect(after.firstname).toBe(`IdLead-${role}-${ts}`)
  })

  it('refuses to move an overseer into another group', async () => {
    const { leader, group } = await leaderOf('IdLeadMove', 'responsible')
    const other = await leaderOf('IdLeadOther', 'responsible')

    await expect(save(leader.id, 'Moved', other.group.id)).rejects.toBeInstanceOf(ConflictError)
    expect(await groupOf(leader.id)).toBe(group.id)
  })

  it('saves an overseer who stays in the group he leads', async () => {
    const { leader, group } = await leaderOf('IdLeadStay', 'responsible')

    await save(leader.id, `IdLeadStay2-${ts}`, group.id)

    const after = await testDb.member.findUniqueOrThrow({ where: { id: leader.id } })
    expect(after.publisherGroupId).toBe(group.id)
    expect(after.firstname).toBe(`IdLeadStay2-${ts}`)
  })
})

describe('pastoral dates — integration', () => {
  function create(firstname: string, extra: Partial<typeof baseFormParams> = {}) {
    return withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...baseFormParams,
        ...extra,
        firstname: `${firstname}-${ts}`,
        congregationId: congId,
        actorId: 1,
      }),
    )
  }

  it('stores the arrival date given on the publisher form', async () => {
    const member = await create('Arrived', { arrivedAt: '2026-09-15' })
    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.arrivedAt?.toISOString().slice(0, 10)).toBe('2026-09-15')
  })

  // The edit form always sends the field; a caller that leaves it out keeps the stored date.
  it('updates the arrival date from the form, and keeps it when the form leaves it out', async () => {
    const member = await create('ArrivalEdited', { arrivedAt: '2024-03-01' })
    const { arrivedAt: _left, ...withoutArrival } = baseFormParams
    const update = (fields: { arrivedAt?: string | null }) =>
      withScope(congId, tx =>
        memberAggregate.updateIdentity(tx, member.id, congId, 1, {
          ...withoutArrival,
          firstname: `ArrivalEdited-${ts}`,
          ...fields,
        }),
      )
    const arrival = async () =>
      (await testDb.member.findUniqueOrThrow({ where: { id: member.id } })).arrivedAt?.toISOString().slice(0, 10)

    await update({ arrivedAt: '2025-01-15' })
    expect(await arrival()).toBe('2025-01-15')
    await update({})
    expect(await arrival()).toBe('2025-01-15')
    await update({ arrivedAt: null })
    expect(await arrival()).toBeUndefined()
  })

  // Back after more than a year away: welcomed like a new arrival, from the return day, stored as
  // a calendar day like the arrival date the publisher form saves.
  it('records a return after more than a year away as an arrival, on the return day', async () => {
    const member = await create('ReturnedLate')
    await testDb.member.update({ where: { id: member.id }, data: { leftAt: new Date('2025-01-10T00:00:00Z') } })

    await withScope(congId, tx =>
      memberAggregate.setLifecycle(
        tx,
        member.id as MemberId,
        congId,
        1,
        'returned',
        undefined,
        new Date('2026-11-01T09:00:00Z'),
      ),
    )

    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.leftAt).toBeNull()
    expect(saved.arrivedAt).toEqual(new Date('2026-11-01T00:00:00Z'))
  })

  it('replaces an earlier arrival date with the return day, today when none is given', async () => {
    const member = await create('ReturnedAgain', { arrivedAt: '2020-01-01' })
    await testDb.member.update({ where: { id: member.id }, data: { leftAt: new Date('2024-01-10T00:00:00Z') } })

    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'returned'))

    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.arrivedAt?.toISOString()).toBe(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)
  })

  it('leaves the arrival date alone for a return within the year', async () => {
    const member = await create('ReturnedSoon', { arrivedAt: '2024-03-01' })
    await testDb.member.update({ where: { id: member.id }, data: { leftAt: new Date('2026-06-10T00:00:00Z') } })

    await withScope(congId, tx =>
      memberAggregate.setLifecycle(
        tx,
        member.id as MemberId,
        congId,
        1,
        'returned',
        undefined,
        new Date('2026-11-01T09:00:00Z'),
      ),
    )

    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.arrivedAt?.toISOString().slice(0, 10)).toBe('2024-03-01')
  })

  it('records the last pastoral visit, and who recorded it', async () => {
    const member = await create('Visited')
    auditMock.mockClear()

    await withScope(congId, tx =>
      memberAggregate.setLastPastoralVisit(tx, member.id, congId, new Date('2026-10-20T00:00:00Z'), 7),
    )

    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.lastPastoralVisitAt?.toISOString().slice(0, 10)).toBe('2026-10-20')
    expect(auditMock).toHaveBeenCalledWith({
      action: 'publisher.pastoral_visit.recorded',
      congregationId: congId,
      actorId: 7,
      entityType: 'Member',
      entityId: member.id,
      metadata: { cleared: false },
    })
  })

  // Only the latest date is kept: the audit log still tells a clear from a visit, without the date.
  it('clears the last pastoral visit with null, and says so in the audit log', async () => {
    const member = await create('VisitCleared')
    await testDb.member.update({ where: { id: member.id }, data: { lastPastoralVisitAt: new Date() } })
    auditMock.mockClear()

    await withScope(congId, tx => memberAggregate.setLastPastoralVisit(tx, member.id, congId, null, 7))

    const saved = await testDb.member.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.lastPastoralVisitAt).toBeNull()
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'publisher.pastoral_visit.recorded', metadata: { cleared: true } }),
    )
  })

  it('refuses a member of another congregation', async () => {
    await expect(
      withScope(congId, tx => memberAggregate.setLastPastoralVisit(tx, 999_999_999, congId, new Date(), 7)),
    ).rejects.toBeInstanceOf(NotFoundError)
  })
})

// A group lists its people's names and which of them are its publishers: a change to either is a change to the group,
// whose `updatedAt` the board's groups sheet reads to tell its readers (#449). A phone number or a visit is not one.
describe('memberAggregate — the groups listing a person', () => {
  const PAST = new Date('2026-01-01T00:00:00Z')
  let n = 0

  async function newGroup() {
    n += 1
    const overseer = await testDb.member.create({
      data: { firstname: `Lead-${n}-${ts}`, lastname: 'Listing', isPublisher: true, congregationId: congId },
    })
    const group = await testDb.publisherGroup.create({
      data: { name: `Listing-${n}-${ts}`, adress: '', responsibleId: overseer.id, congregationId: congId },
    })
    await testDb.member.update({ where: { id: overseer.id }, data: { publisherGroupId: group.id } })
    return { group, overseer }
  }

  async function grouped() {
    const { group, overseer } = await newGroup()
    n += 1
    const member = await testDb.member.create({
      data: {
        firstname: `Listed-${n}-${ts}`,
        lastname: 'Listing',
        isPublisher: true,
        isMale: true,
        publisherGroupId: group.id,
        congregationId: congId,
      },
    })
    // Set last: creating the group stamped it, and every test starts from a group untouched since PAST.
    await testDb.publisherGroup.update({ where: { id: group.id }, data: { updatedAt: PAST } })
    return { member, group, overseer }
  }

  const groupStampOf = async (id: number) =>
    (await testDb.publisherGroup.findUniqueOrThrow({ where: { id } })).updatedAt
  const form = (member: { firstname: string; lastname: string }, groupId: number | null) => ({
    ...baseFormParams,
    firstname: member.firstname,
    lastname: member.lastname,
    baptismDate: null,
    groupId,
  })

  type Listed = { member: { id: number; firstname: string; lastname: string }; group: { id: number } }

  it.each<[string, (listed: Listed) => (tx: Tx) => Promise<unknown>]>([
    [
      'a new phone number on the record',
      ({ member, group }) =>
        tx =>
          memberAggregate.updateIdentity(tx, member.id, congId, 1, {
            ...form(member, group.id),
            phone: '06 00 00 00 00',
          }),
    ],
    [
      'a pastoral visit',
      ({ member }) =>
        tx =>
          memberAggregate.setLastPastoralVisit(tx, member.id, congId, new Date(), 1),
    ],
    [
      'the name they already have, from the login',
      ({ member }) =>
        tx =>
          memberAggregate.updateAccountName(tx, member.id, congId, 1, member.firstname, member.lastname),
    ],
  ])('leaves the group untouched for %s', async (_what, edit) => {
    const listed = await grouped()

    await withScope(congId, edit(listed))

    expect(await groupStampOf(listed.group.id)).toEqual(PAST)
  })

  it('touches the group for a new name, from the record or from the login', async () => {
    const fromRecord = await grouped()
    const fromLogin = await grouped()

    await withScope(congId, tx =>
      memberAggregate.updateIdentity(tx, fromRecord.member.id, congId, 1, {
        ...form(fromRecord.member, fromRecord.group.id),
        lastname: 'Renamed',
      }),
    )
    await withScope(congId, tx =>
      memberAggregate.updateAccountName(tx, fromLogin.member.id, congId, 1, 'Renamed', fromLogin.member.lastname),
    )

    expect(await groupStampOf(fromRecord.group.id)).not.toEqual(PAST)
    expect(await groupStampOf(fromLogin.group.id)).not.toEqual(PAST)
  })

  it.each<[string, (id: MemberId) => (tx: Tx) => Promise<unknown>]>([
    [
      'stops being a publisher',
      (id: MemberId) => async (tx: Tx) => {
        const { firstname, lastname, publisherGroupId } = await tx.member.findUniqueOrThrow({ where: { id } })
        return memberAggregate.updateIdentity(tx, id, congId, 1, {
          ...form({ firstname, lastname }, publisherGroupId),
          baptismDate: null,
          isPublisher: false,
        })
      },
    ],
    ['becomes inactive', (id: MemberId) => (tx: Tx) => memberAggregate.setLifecycle(tx, id, congId, 1, 'inactive')],
    ['leaves the congregation', (id: MemberId) => (tx: Tx) => memberAggregate.setLifecycle(tx, id, congId, 1, 'left')],
    ['is anonymised', (id: MemberId) => (tx: Tx) => memberAggregate.anonymize(tx, id, congId, 1)],
  ])('touches the group when a person %s', async (_what, change) => {
    const { member, group } = await grouped()

    await withScope(congId, change(member.id as MemberId))

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })

  it('touches the group again when an inactive person is active again', async () => {
    const { member, group } = await grouped()
    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'inactive'))
    await testDb.publisherGroup.update({ where: { id: group.id }, data: { updatedAt: PAST } })

    await withScope(congId, tx => memberAggregate.setLifecycle(tx, member.id as MemberId, congId, 1, 'active'))

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })

  it('touches both groups of a move, and the group left from the record form', async () => {
    const moved = await grouped()
    const other = await grouped()
    const leaving = await grouped()

    await withScope(congId, tx => memberAggregate.setGroup(tx, moved.member.id, congId, other.group.id, 1))
    await withScope(congId, tx =>
      memberAggregate.updateIdentity(tx, leaving.member.id, congId, 1, form(leaving.member, null)),
    )

    expect(await groupStampOf(moved.group.id)).not.toEqual(PAST)
    expect(await groupStampOf(other.group.id)).not.toEqual(PAST)
    expect(await groupStampOf(leaving.group.id)).not.toEqual(PAST)
  })

  it("touches a new person's group", async () => {
    const { group } = await grouped()

    await withScope(congId, tx =>
      memberAggregate.createMember(tx, congregationInfo as never, {
        ...form({ firstname: `New-${ts}`, lastname: 'Listing' }, group.id),
        congregationId: congId,
        actorId: 1,
      }),
    )

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })

  it('touches a group a login is linked into as a new person', async () => {
    const { group } = await grouped()

    await withScope(congId, tx =>
      memberAggregate.createDirect(tx, congId, 1, {
        firstname: `Linked-${ts}`,
        lastname: 'Listing',
        isMale: true,
        birthDate: null,
        baptismDate: null,
        isPublisher: true,
        isHelder: false,
        isServant: false,
        isAnointed: false,
        publisherGroupId: group.id,
        phone: '',
        address: '',
      }),
    )

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })

  it('touches the group a renamed assistant helps, whatever group he is filed in', async () => {
    const { group, member } = await grouped()
    const elsewhere = await newGroup()
    await testDb.publisherGroup.update({ where: { id: group.id }, data: { deputyId: member.id } })
    await testDb.member.update({ where: { id: member.id }, data: { publisherGroupId: elsewhere.group.id } })
    await testDb.publisherGroup.update({ where: { id: group.id }, data: { updatedAt: PAST } })

    await withScope(congId, tx => memberAggregate.updateAccountName(tx, member.id, congId, 1, 'Renamed', 'Help'))

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })

  it('touches the group a renamed overseer leads, whatever group he is filed in', async () => {
    const { group, overseer } = await grouped()
    const elsewhere = await newGroup()
    await testDb.member.update({ where: { id: overseer.id }, data: { publisherGroupId: elsewhere.group.id } })
    await testDb.publisherGroup.update({ where: { id: group.id }, data: { updatedAt: PAST } })

    await withScope(congId, tx => memberAggregate.updateAccountName(tx, overseer.id, congId, 1, 'Renamed', 'Lead'))

    expect(await groupStampOf(group.id)).not.toEqual(PAST)
  })
})
