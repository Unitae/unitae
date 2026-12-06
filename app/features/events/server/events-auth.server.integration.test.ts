import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { ResponsibilityScope } from '~/features/events/model/responsibility-scope.type'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { Permission } from '~/shared/types/permission'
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

const ts = Date.now()
let primaryCongId: number
let otherCongId: number
let managerId: number
let responsibleId: number
let plainId: number
let serviceResponsibleId: number
let otherCongResponsibleId: number
let templateOwnedId: number
let templateOtherId: number
let templateOtherCongId: number
let responsibleRoleId: number
let serviceRoleId: number
let unrelatedRoleId: number
let ownedEventId: number
let foreignEventId: number
let ownedServicePartId: number
let foreignServicePartId: number

const allowAll = (_p: Permission) => true
const allowNone = (_p: Permission) => false
const allowOnly = (allowed: Permission) => (p: Permission) => p === allowed

const {
  assignmentBelongsToEvent,
  canManageAnyProgram,
  listApplicableTemplates,
  mayReadSlotFacts,
  templateItemBelongsToTemplate,
  templateOfItem,
} = await import('./events-auth.server')
const { syncTemplateScheduleTemplates } = await import('./schedule-templates.server')
const { setScheduleResponsible } = await import('~/tests/helpers/schedule-responsible')
const { canChangeEventsOfKind, canFillSchedule } = await import('./schedule-rights.server')

beforeAll(async () => {
  const primary = await testDb.congregation.create({
    data: { name: `Auth Primary ${ts}`, slug: `auth-primary-${ts}`, active: true },
  })
  primaryCongId = primary.id

  const other = await testDb.congregation.create({
    data: { name: `Auth Other ${ts}`, slug: `auth-other-${ts}`, active: true },
  })
  otherCongId = other.id

  await withScope(primaryCongId, async tx => {
    const manager = await tx.userAccount.create({
      data: {
        email: `auth-manager-${ts}@test.com`,
        password: 'hashed',
        firstname: 'Manny',
        lastname: 'Manager',
        active: true,
        congregationId: primaryCongId,
      },
    })
    managerId = manager.id

    const responsible = await tx.userAccount.create({
      data: {
        email: `auth-responsible-${ts}@test.com`,
        password: 'hashed',
        firstname: 'Rose',
        lastname: 'Responsible',
        active: true,
        congregationId: primaryCongId,
      },
    })
    responsibleId = responsible.id

    const plain = await tx.userAccount.create({
      data: {
        email: `auth-plain-${ts}@test.com`,
        password: 'hashed',
        firstname: 'Pat',
        lastname: 'Plain',
        active: true,
        congregationId: primaryCongId,
      },
    })
    plainId = plain.id

    // Sam runs the sono/estrade rota on the same template Rose runs the programme of.
    const serviceResponsible = await tx.userAccount.create({
      data: {
        email: `auth-service-${ts}@test.com`,
        password: 'hashed',
        firstname: 'Sam',
        lastname: 'Service',
        active: true,
        congregationId: primaryCongId,
      },
    })
    serviceResponsibleId = serviceResponsible.id

    const owned = await tx.eventTemplate.create({
      data: { name: 'Owned Template', key: `owned-${ts}`, congregationId: primaryCongId },
    })
    templateOwnedId = owned.id

    const otherTpl = await tx.eventTemplate.create({
      data: { name: 'Other Template', key: `other-${ts}`, congregationId: primaryCongId },
    })
    templateOtherId = otherTpl.id

    // The system template: it has no parts to bring.
    await tx.eventTemplate.create({ data: { name: 'freeform', key: 'freeform', congregationId: primaryCongId } })

    // The delegation now runs through a role: the template points at «Responsable», and Rose
    // is seated in it. Pat holds a role too — just not that one — so "refused" cannot pass
    // for the trivial reason of holding no roles at all.
    const responsibleRole = await tx.role.create({
      data: { key: `responsable-owned-${ts}`, name: 'Responsable du modele', congregationId: primaryCongId },
    })
    responsibleRoleId = responsibleRole.id

    const unrelatedRole = await tx.role.create({
      data: { key: `unrelated-${ts}`, name: 'Groupe sans rapport', congregationId: primaryCongId },
    })
    unrelatedRoleId = unrelatedRole.id

    await tx.userRoleAssignment.create({
      data: { userId: responsibleId, roleId: responsibleRoleId, kind: 'leader', congregationId: primaryCongId },
    })
    await tx.userRoleAssignment.create({
      data: { userId: plainId, roleId: unrelatedRoleId, kind: 'member', congregationId: primaryCongId },
    })

    const serviceRole = await tx.role.create({
      data: { key: `responsable-service-${ts}`, name: 'Responsable des services', congregationId: primaryCongId },
    })
    serviceRoleId = serviceRole.id

    await tx.userRoleAssignment.create({
      data: { userId: serviceResponsibleId, roleId: serviceRoleId, kind: 'leader', congregationId: primaryCongId },
    })

    await tx.templateResponsible.create({
      data: { templateId: templateOwnedId, roleId: responsibleRoleId, congregationId: primaryCongId },
    })
    // The same role is the owned kind's own responsible (D54): Rose changes its events, Sam fills its services only.
    await tx.eventTemplate.update({ where: { id: templateOwnedId }, data: { responsibleRoleId } })

    // Two rows on one template. That this insert succeeds at all is the unique
    // index doing its new job — before the 20260901120000 migration the key was
    // (templateId, congregationId) and this would have collided.
    await tx.templateResponsible.create({
      data: {
        templateId: templateOwnedId,
        roleId: serviceRoleId,
        scope: ResponsibilityScope.Service,
        congregationId: primaryCongId,
      },
    })

    // One event per template, each with a service part, so the cross-event guard
    // has a real "other event you are not responsible for" to be pointed at.
    const eventDefaults = {
      startDate: new Date('2026-09-08T17:00:00Z'),
      endDate: new Date('2026-09-08T19:00:00Z'),
      createdById: managerId,
      congregationId: primaryCongId,
    }
    const ownedEvent = await tx.event.create({
      data: { name: 'Owned Event', templateId: templateOwnedId, ...eventDefaults },
    })
    ownedEventId = ownedEvent.id
    const foreignEvent = await tx.event.create({
      data: { name: 'Foreign Event', templateId: templateOtherId, ...eventDefaults },
    })
    foreignEventId = foreignEvent.id

    const ownedServicePart = await tx.eventServicePart.create({
      data: { name: 'Sono', eventId: ownedEventId, congregationId: primaryCongId },
    })
    const foreignServicePart = await tx.eventServicePart.create({
      data: { name: 'Sono', eventId: foreignEventId, congregationId: primaryCongId },
    })

    // The template holds a part and a duty, so it has a schedule template of each kind; as Réglages does after naming
    // responsibles, they take them (the services one to the duties alone, D31).
    await tx.templatePart.create({
      data: { name: 'Discours', order: 0, templateId: templateOwnedId, congregationId: primaryCongId },
    })
    await tx.templateServicePart.create({
      data: { name: 'Sono', key: `sono-${ts}`, templateId: templateOwnedId, congregationId: primaryCongId },
    })
    await syncTemplateScheduleTemplates(tx, templateOwnedId, primaryCongId)
    // Its schedule templates' responsibles, as « Modèles de planning » sets them: a type's old rows give none (plan 9a).
    await setScheduleResponsible(tx, templateOwnedId, responsibleRoleId, primaryCongId, ResponsibilityScope.Programme)
    await setScheduleResponsible(tx, templateOwnedId, serviceRoleId, primaryCongId, ResponsibilityScope.Service)
    // The writers hand out item ids: the mirrored item of each old row, in its event's schedule.
    await settleFixtureSchedules(tx, primaryCongId)
    ownedServicePartId = (await tx.item.findUniqueOrThrow({ where: { legacyServiceId: ownedServicePart.id } })).id
    foreignServicePartId = (await tx.item.findUniqueOrThrow({ where: { legacyServiceId: foreignServicePart.id } })).id
  })

  await withScope(otherCongId, async tx => {
    const otherCongResp = await tx.userAccount.create({
      data: {
        email: `auth-othercong-resp-${ts}@test.com`,
        password: 'hashed',
        firstname: 'Olga',
        lastname: 'Other',
        active: true,
        congregationId: otherCongId,
      },
    })
    otherCongResponsibleId = otherCongResp.id

    const otherCongTemplate = await tx.eventTemplate.create({
      data: { name: 'Foreign Template', key: `foreign-${ts}`, congregationId: otherCongId },
    })
    templateOtherCongId = otherCongTemplate.id

    const foreignRole = await tx.role.create({
      data: { key: `foreign-responsable-${ts}`, name: 'Responsable etranger', congregationId: otherCongId },
    })
    await tx.userRoleAssignment.create({
      data: { userId: otherCongResponsibleId, roleId: foreignRole.id, kind: 'leader', congregationId: otherCongId },
    })

    await tx.templateResponsible.create({
      data: { templateId: templateOtherCongId, roleId: foreignRole.id, congregationId: otherCongId },
    })
  })
})

afterAll(async () => {
  // Let those fire-and-forget audits land first: one still in flight would write after the delete below.
  await flushPendingAuditWrites()
  for (const congId of [primaryCongId, otherCongId]) {
    if (!congId) continue
    await withScope(congId, async tx => {
      // A fire-and-forget audit writes on its own connection: its row outlives a rolled-back test and would hold the
      // congregation (AuditLog_congregationId_fkey).
      await tx.auditLog.deleteMany({})
      await tx.eventServicePart.deleteMany({})
      await tx.event.deleteMany({})
      await tx.templateResponsible.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userRoleAssignment.deleteMany({})
      await tx.role.deleteMany({})
      await tx.userAccount.deleteMany({})
      // A failed assertion skips a test's own cleanup: the deputies' record would then hold the congregation (Restrict).
      await tx.member.deleteMany({})
    })
  }
  await testDb.congregation.deleteMany({ where: { id: { in: [primaryCongId, otherCongId] } } })
  await testDb.$disconnect()
})

describe('canChangeEvent (integration)', () => {
  it('returns true for ProgramManager regardless of templateId (incl. freeform)', async () => {
    const onTemplate = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowOnly(Permission.CanManagePrograms), managerId, templateOtherId, primaryCongId),
    )
    const freeform = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowOnly(Permission.CanManagePrograms), managerId, null, primaryCongId),
    )
    expect(onTemplate).toBe(true)
    expect(freeform).toBe(true)
  })

  it('returns true for the responsible only on their own template', async () => {
    const owned = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowNone, responsibleId, templateOwnedId, primaryCongId),
    )
    const foreign = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowNone, responsibleId, templateOtherId, primaryCongId),
    )
    expect(owned).toBe(true)
    expect(foreign).toBe(false)
  })

  it('returns false for a plain non-manager user on any template', async () => {
    const owned = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowNone, plainId, templateOwnedId, primaryCongId),
    )
    const other = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowNone, plainId, templateOtherId, primaryCongId),
    )
    const freeform = await withScope(primaryCongId, tx =>
      canChangeEventsOfKind(tx, allowNone, plainId, null, primaryCongId),
    )
    expect(owned).toBe(false)
    expect(other).toBe(false)
    expect(freeform).toBe(false)
  })
})

describe('listApplicableTemplates (integration)', () => {
  // Moving an event to a kind hands it to that kind's responsibles: the list offers only the kinds whose events the
  // caller may change, so « Changer le type » never hands the event to someone else.
  it('lists every template of the congregation for a programme manager, by name — never a system one', async () => {
    const result = await withScope(primaryCongId, tx =>
      listApplicableTemplates(tx, allowOnly(Permission.CanManagePrograms), managerId, primaryCongId),
    )
    expect(result).toEqual([
      { id: templateOtherId, name: 'Other Template' },
      { id: templateOwnedId, name: 'Owned Template' },
    ])
  })

  it('lists only the kinds whose own responsible the caller is', async () => {
    const result = await withScope(primaryCongId, tx =>
      listApplicableTemplates(tx, allowNone, responsibleId, primaryCongId),
    )
    expect(result).toEqual([{ id: templateOwnedId, name: 'Owned Template' }])
  })

  // D54: a schedule template's responsible gets no event right from it, the services' included.
  it('lists no kind for its services responsible, who fills its services only', async () => {
    const result = await withScope(primaryCongId, tx =>
      listApplicableTemplates(tx, allowNone, serviceResponsibleId, primaryCongId),
    )
    expect(result).toEqual([])
  })
})

describe('canManageAnyProgram (integration)', () => {
  it('returns true for ProgramManager without consulting responsibles', async () => {
    const result = await withScope(primaryCongId, tx => canManageAnyProgram(tx, allowAll, managerId, primaryCongId))
    expect(result).toBe(true)
  })

  it('returns true for a non-manager who is responsible for at least one kind', async () => {
    const result = await withScope(primaryCongId, tx =>
      canManageAnyProgram(tx, allowNone, responsibleId, primaryCongId),
    )
    expect(result).toBe(true)
  })

  it('returns false for a plain non-manager user', async () => {
    const result = await withScope(primaryCongId, tx => canManageAnyProgram(tx, allowNone, plainId, primaryCongId))
    expect(result).toBe(false)
  })
})

// The reason the indirection exists. None of this was expressible while the responsible was
// a direct FK to a UserAccount: a handover meant an UPDATE on every template the outgoing
// holder was named on.
describe('handover through the role (integration)', () => {
  it('moves the delegated access when the role is reseated, without touching the template', async () => {
    const outgoing = await withScope(primaryCongId, tx =>
      tx.userAccount.create({
        data: {
          email: `auth-outgoing-${ts}@test.com`,
          password: 'hashed',
          firstname: 'Otto',
          lastname: 'Outgoing',
          active: true,
          congregationId: primaryCongId,
        },
      }),
    )
    const incoming = await withScope(primaryCongId, tx =>
      tx.userAccount.create({
        data: {
          email: `auth-incoming-${ts}@test.com`,
          password: 'hashed',
          firstname: 'Ida',
          lastname: 'Incoming',
          active: true,
          congregationId: primaryCongId,
        },
      }),
    )

    const role = await withScope(primaryCongId, tx =>
      tx.role.create({
        data: {
          key: `handover-${ts}`,
          name: 'Responsable handover',
          isSinglePerson: true,
          congregationId: primaryCongId,
        },
      }),
    )
    const template = await withScope(primaryCongId, tx =>
      tx.eventTemplate.create({
        // The role is the kind's own responsible too (D54), which is what changing its events asks.
        data: {
          name: 'Handover Template',
          key: `handover-tpl-${ts}`,
          responsibleRoleId: role.id,
          congregationId: primaryCongId,
        },
      }),
    )

    await withScope(primaryCongId, async tx => {
      await tx.userRoleAssignment.create({
        data: { userId: outgoing.id, roleId: role.id, kind: 'leader', congregationId: primaryCongId },
      })
      await tx.templateResponsible.create({
        data: { templateId: template.id, roleId: role.id, congregationId: primaryCongId },
      })
      // As Réglages does: the template holds a part, so it has a programme schedule template, which takes the role.
      await tx.templatePart.create({
        data: { name: 'Discours', order: 0, templateId: template.id, congregationId: primaryCongId },
      })
      await syncTemplateScheduleTemplates(tx, template.id, primaryCongId)
      await setScheduleResponsible(tx, template.id, role.id, primaryCongId)
    })

    expect(
      await withScope(primaryCongId, tx =>
        canChangeEventsOfKind(tx, allowNone, outgoing.id, template.id, primaryCongId),
      ),
    ).toBe(true)
    expect(
      await withScope(primaryCongId, tx =>
        canChangeEventsOfKind(tx, allowNone, incoming.id, template.id, primaryCongId),
      ),
    ).toBe(false)

    // The handover: one write on the seat. Nothing touches TemplateResponsible.
    await withScope(primaryCongId, async tx => {
      await tx.userRoleAssignment.deleteMany({ where: { userId: outgoing.id, roleId: role.id } })
      await tx.userRoleAssignment.create({
        data: { userId: incoming.id, roleId: role.id, kind: 'leader', congregationId: primaryCongId },
      })
    })

    expect(
      await withScope(primaryCongId, tx =>
        canChangeEventsOfKind(tx, allowNone, incoming.id, template.id, primaryCongId),
      ),
    ).toBe(true)
    expect(
      await withScope(primaryCongId, tx =>
        canChangeEventsOfKind(tx, allowNone, outgoing.id, template.id, primaryCongId),
      ),
    ).toBe(false)

    // The template row is untouched by the handover — that is the whole claim.
    const row = await withScope(primaryCongId, tx =>
      tx.templateResponsible.findFirst({ where: { templateId: template.id } }),
    )
    expect(row?.roleId).toBe(role.id)

    await withScope(primaryCongId, async tx => {
      await tx.templateResponsible.deleteMany({ where: { templateId: template.id } })
      await tx.eventTemplate.deleteMany({ where: { id: template.id } })
      await tx.userRoleAssignment.deleteMany({ where: { roleId: role.id } })
      await tx.role.deleteMany({ where: { id: role.id } })
      await tx.userAccount.deleteMany({ where: { id: { in: [outgoing.id, incoming.id] } } })
    })
  })
})

// A schedule's responsible role (plan PR 3 onwards) must keep this: a role is held by its leader and by its deputies
// (« adjoints »), and both answer for its templates, whether the seat is on the account or on the publisher record.
describe('deputies of the responsible role (integration)', () => {
  it('count as responsible beside the leader, through an account seat or a record seat', async () => {
    const people = await withScope(primaryCongId, async tx => {
      const account = (name: string, memberId?: number) =>
        tx.userAccount.create({
          data: {
            email: `auth-${name}-${ts}@test.com`,
            password: 'hashed',
            firstname: name,
            active: true,
            congregationId: primaryCongId,
            ...(memberId == null ? {} : { memberId }),
          },
        })
      const record = await tx.member.create({
        data: { firstname: 'Denis', lastname: 'DEPUTY', congregationId: primaryCongId },
      })
      return {
        leader: await account('leader'),
        accountDeputy: await account('account-deputy'),
        recordDeputy: await account('record-deputy', record.id),
        recordId: record.id,
      }
    })
    const role = await withScope(primaryCongId, tx =>
      tx.role.create({
        data: { key: `deputies-${ts}`, name: 'Responsable sono', isSinglePerson: true, congregationId: primaryCongId },
      }),
    )
    const template = await withScope(primaryCongId, tx =>
      tx.eventTemplate.create({
        // The role is the kind's own responsible too (D54), which is what changing its events asks.
        data: {
          name: 'Deputies Template',
          key: `deputies-tpl-${ts}`,
          responsibleRoleId: role.id,
          congregationId: primaryCongId,
        },
      }),
    )
    await withScope(primaryCongId, async tx => {
      await tx.userRoleAssignment.createMany({
        data: [
          { userId: people.leader.id, roleId: role.id, kind: 'leader', congregationId: primaryCongId },
          { userId: people.accountDeputy.id, roleId: role.id, kind: 'deputy', congregationId: primaryCongId },
        ],
      })
      await tx.memberRoleAssignment.create({
        data: { memberId: people.recordId, roleId: role.id, kind: 'deputy', congregationId: primaryCongId },
      })
      await tx.templateResponsible.create({
        data: { templateId: template.id, roleId: role.id, congregationId: primaryCongId },
      })
      // As Réglages does: the template holds a part, so it has a programme schedule template, which takes the role.
      await tx.templatePart.create({
        data: { name: 'Discours', order: 0, templateId: template.id, congregationId: primaryCongId },
      })
      await syncTemplateScheduleTemplates(tx, template.id, primaryCongId)
      await setScheduleResponsible(tx, template.id, role.id, primaryCongId)
    })

    for (const person of [people.leader, people.accountDeputy, people.recordDeputy]) {
      expect(
        await withScope(primaryCongId, tx =>
          canChangeEventsOfKind(tx, allowNone, person.id, template.id, primaryCongId),
        ),
      ).toBe(true)
    }

    await withScope(primaryCongId, async tx => {
      await tx.templateResponsible.deleteMany({ where: { templateId: template.id } })
      await tx.eventTemplate.deleteMany({ where: { id: template.id } })
      await tx.userRoleAssignment.deleteMany({ where: { roleId: role.id } })
      await tx.memberRoleAssignment.deleteMany({ where: { roleId: role.id } })
      await tx.role.deleteMany({ where: { id: role.id } })
      await tx.userAccount.deleteMany({
        where: { id: { in: [people.leader.id, people.accountDeputy.id, people.recordDeputy.id] } },
      })
      await tx.member.deleteMany({ where: { id: people.recordId } })
    })
  })
})

describe('responsibility scope (integration)', () => {
  // The scopes decide no right (schedule-rights.server.integration.test.ts does): the sync reads them, until 6a-2.
  it('still allows only one role per scope on a template', async () => {
    await expect(
      withScope(primaryCongId, tx =>
        tx.templateResponsible.create({
          data: {
            templateId: templateOwnedId,
            roleId: unrelatedRoleId,
            scope: ResponsibilityScope.Service,
            congregationId: primaryCongId,
          },
        }),
      ),
    ).rejects.toThrow()
  })

  // The CHECK constraint. The sync reads the two scopes only: an unrecognised one would silently delegate to
  // nobody, so it has to fail at the write instead.
  it('rejects a scope outside the catalogue', async () => {
    await expect(
      withScope(primaryCongId, tx =>
        tx.$executeRawUnsafe(
          `INSERT INTO "TemplateResponsible" ("templateId", "roleId", "scope", "congregationId")
           VALUES (${templateOwnedId}, ${unrelatedRoleId}, 'territories', ${primaryCongId})`,
        ),
      ),
    ).rejects.toThrow()
  })
})

// The delegation is per template, but the assignment writers look their row up by
// (assignmentId, congregationId) alone. Without this pairing check, Sam — authorised on his
// own event — could post the id of a service part belonging to a template he has nothing to
// do with, and the write would land.
describe('assignmentBelongsToEvent (integration)', () => {
  it('accepts the service part that really sits on the event', async () => {
    const result = await withScope(primaryCongId, tx =>
      assignmentBelongsToEvent(tx, 'service', ownedServicePartId, ownedEventId, primaryCongId),
    )
    expect(result).toBe(true)
  })

  it("refuses another event's service part posted against an authorised event", async () => {
    const authorised = await withScope(primaryCongId, tx =>
      canFillSchedule(
        tx,
        allowNone,
        serviceResponsibleId,
        { id: ownedEventId, templateId: templateOwnedId },
        'service',
        primaryCongId,
      ),
    )
    const belongs = await withScope(primaryCongId, tx =>
      assignmentBelongsToEvent(tx, 'service', foreignServicePartId, ownedEventId, primaryCongId),
    )

    // Authorised on the event, and still refused on the row — which is the point.
    expect(authorised).toBe(true)
    expect(belongs).toBe(false)
  })

  it('accepts the programme part that really sits on the event', async () => {
    const result = await withScope(primaryCongId, async tx => {
      const part = await tx.eventPart.create({
        data: { name: 'Discours', eventId: ownedEventId, congregationId: primaryCongId },
      })
      await settleFixtureSchedules(tx, primaryCongId)
      const item = await tx.item.findUniqueOrThrow({ where: { legacyPartId: part.id } })
      const belongs = await assignmentBelongsToEvent(tx, 'part', item.id, ownedEventId, primaryCongId)
      await tx.eventPart.delete({ where: { id: part.id } })
      return belongs
    })
    expect(result).toBe(true)
  })

  it('does not accept a service part id when asked about a programme part', async () => {
    const result = await withScope(primaryCongId, tx =>
      assignmentBelongsToEvent(tx, 'part', ownedServicePartId, ownedEventId, primaryCongId),
    )
    expect(result).toBe(false)
  })
})

// Same pairing for the template editor: a template's responsible may edit it, and the writers look a part or a
// service up by (id, congregationId) alone. A posted id from another template must not ride on that check.
describe('templateItemBelongsToTemplate (integration)', () => {
  let ownedPartId: number
  let otherPartId: number
  let ownedServiceId: number
  let otherServiceId: number

  beforeAll(async () => {
    await withScope(primaryCongId, async tx => {
      const part = { order: 0, congregationId: primaryCongId }
      ownedPartId = (await tx.templatePart.create({ data: { name: 'Lecture', templateId: templateOwnedId, ...part } }))
        .id
      otherPartId = (await tx.templatePart.create({ data: { name: 'Lecture', templateId: templateOtherId, ...part } }))
        .id
      const service = { name: 'Sono', key: `sono-${ts}`, congregationId: primaryCongId }
      ownedServiceId = (await tx.templateServicePart.create({ data: { templateId: templateOwnedId, ...service } })).id
      otherServiceId = (await tx.templateServicePart.create({ data: { templateId: templateOtherId, ...service } })).id
    })
  })

  // The editor posts the template item's id (plan 9c): the old rows' ids are translated through the items they mirror.
  const itemOf = (legacyPartId: number | null, legacyServiceId: number | null) =>
    withScope(primaryCongId, tx =>
      tx.templateItem.findFirstOrThrow({
        where: { congregationId: primaryCongId, legacyPartId, legacyServiceId },
        select: { id: true },
      }),
    ).then(item => item.id)

  it('accepts a part and a service of the template, by their item ids', async () => {
    const [ownedPart, ownedService] = [await itemOf(ownedPartId, null), await itemOf(null, ownedServiceId)]
    const part = await withScope(primaryCongId, tx =>
      templateItemBelongsToTemplate(tx, 'part', ownedPart, templateOwnedId, primaryCongId),
    )
    const service = await withScope(primaryCongId, tx =>
      templateItemBelongsToTemplate(tx, 'service', ownedService, templateOwnedId, primaryCongId),
    )
    expect([part, service]).toEqual([true, true])
  })

  it('refuses a part and a service of another template', async () => {
    const [otherPart, otherService] = [await itemOf(otherPartId, null), await itemOf(null, otherServiceId)]
    const part = await withScope(primaryCongId, tx =>
      templateItemBelongsToTemplate(tx, 'part', otherPart, templateOwnedId, primaryCongId),
    )
    const service = await withScope(primaryCongId, tx =>
      templateItemBelongsToTemplate(tx, 'service', otherService, templateOwnedId, primaryCongId),
    )
    expect([part, service]).toEqual([false, false])
  })

  it('refuses a malformed id', async () => {
    const result = await withScope(primaryCongId, tx =>
      templateItemBelongsToTemplate(tx, 'part', Number.NaN, templateOwnedId, primaryCongId),
    )
    expect(result).toBe(false)
  })

  it('translates an old row id to its item, and an item id to the same item', async () => {
    const ownedItem = await itemOf(ownedPartId, null)
    const byLegacy = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { legacyId: ownedPartId }, 'part', templateOwnedId, primaryCongId),
    )
    const byItem = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { templateItemId: ownedItem }, 'part', templateOwnedId, primaryCongId),
    )
    expect(byLegacy).toEqual({ id: ownedItem })
    expect(byItem).toEqual({ id: ownedItem })
  })

  it('lets the item id win over the old row id beside it, never reading the old id as another item’s', async () => {
    const ownedItem = await itemOf(ownedPartId, null)
    const otherItem = await itemOf(otherPartId, null)
    // The item named is not the template's: the old id of the owned part does not rescue it.
    const notOwned = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { templateItemId: otherItem, legacyId: ownedPartId }, 'part', templateOwnedId, primaryCongId),
    )
    // The item named is the template's: the other template’s old id beside it is ignored.
    const owned = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { templateItemId: ownedItem, legacyId: otherPartId }, 'part', templateOwnedId, primaryCongId),
    )
    expect(notOwned).toBeNull()
    expect(owned).toEqual({ id: ownedItem })
  })

  it('refuses an old row id of another template', async () => {
    const translated = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { legacyId: otherPartId }, 'part', templateOwnedId, primaryCongId),
    )
    expect(translated).toBeNull()
  })

  // The page ids of a direct item are negative (plan 9c, round 4): no legacy lookup may match them, and an old id that
  // happens to equal another item's own id must not reach that item.
  it('refuses a non-positive old id: a page id of a direct item never matches a row', async () => {
    const ownedItem = await itemOf(ownedPartId, null)
    const negative = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { legacyId: -ownedItem }, 'part', templateOwnedId, primaryCongId),
    )
    const zero = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { legacyId: 0 }, 'part', templateOwnedId, primaryCongId),
    )
    expect([negative, zero]).toEqual([null, null])
  })

  it('never reads an old id as an item id: it answers only the item that mirrors that old row', async () => {
    const ownedItem = await itemOf(ownedPartId, null)
    // An old id equal to the owned item's own id is looked up as a legacy key: it answers the owned template's item
    // mirroring that old row, if any, and never the item whose id it equals.
    const mirror = await withScope(primaryCongId, tx =>
      tx.templateItem.findFirst({
        where: { congregationId: primaryCongId, templateId: templateOwnedId, legacyPartId: ownedItem },
        select: { id: true },
      }),
    )
    const translated = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { legacyId: ownedItem }, 'part', templateOwnedId, primaryCongId),
    )
    expect(translated).toEqual(mirror == null ? null : { id: mirror.id })
  })

  it('refuses a non-positive item id even beside a valid old id: the item id wins and is refused', async () => {
    const ownedPart = await withScope(primaryCongId, tx =>
      templateOfItem(tx, { templateItemId: -1, legacyId: ownedPartId }, 'part', templateOwnedId, primaryCongId),
    )
    expect(ownedPart).toBeNull()
  })
})

// The facts shown while assigning (absences, rotation, other duties) are for whoever may assign that slot, on the
// event they were authorised on — not for anyone who can read programmes.
describe('mayReadSlotFacts (integration)', () => {
  const owned = () => ({ id: ownedEventId, templateId: templateOwnedId })

  it('lets the programme responsible read the facts of a part of their event', async () => {
    const result = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowNone, responsibleId, owned(), primaryCongId, { kind: 'part', assignmentId: null }),
    )
    expect(result).toBe(true)
  })

  // D31: the template names a services responsible too, so its duties are theirs alone.
  it('refuses the programme responsible a duty of a template that names a services responsible', async () => {
    const result = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowNone, responsibleId, owned(), primaryCongId, {
        kind: 'service',
        assignmentId: ownedServicePartId,
      }),
    )
    expect(result).toBe(false)
  })

  // As the duties' responsible, who may read this event's duties: only the slot's event refuses.
  it('refuses a slot that belongs to another event', async () => {
    const result = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowNone, serviceResponsibleId, owned(), primaryCongId, {
        kind: 'service',
        assignmentId: foreignServicePartId,
      }),
    )
    expect(result).toBe(false)
  })

  it('lets the services responsible read a service slot, but not a part', async () => {
    const service = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowNone, serviceResponsibleId, owned(), primaryCongId, {
        kind: 'service',
        assignmentId: ownedServicePartId,
      }),
    )
    const part = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowNone, serviceResponsibleId, owned(), primaryCongId, {
        kind: 'part',
        assignmentId: null,
      }),
    )
    expect([service, part]).toEqual([true, false])
  })

  // A meeting may hold several duties schedules (user, 2026-11-27): their slot's own schedule decides, not every one.
  it('lets the services responsible read their slot beside another duties schedule they do not answer for', async () => {
    const other = await withScope(primaryCongId, async tx => {
      const template = await tx.scheduleTemplate.create({
        data: { name: 'Visio', kind: 'duty', congregationId: primaryCongId },
      })
      const schedule = await tx.schedule.create({
        data: {
          eventId: ownedEventId,
          kind: 'duty',
          order: 2,
          name: 'Visio',
          scheduleTemplateId: template.id,
          congregationId: primaryCongId,
        },
      })
      return { template: template.id, schedule: schedule.id }
    })
    try {
      const result = await withScope(primaryCongId, tx =>
        mayReadSlotFacts(tx, allowNone, serviceResponsibleId, owned(), primaryCongId, {
          kind: 'service',
          assignmentId: ownedServicePartId,
        }),
      )
      expect(result).toBe(true)
    } finally {
      await withScope(primaryCongId, async tx => {
        await tx.schedule.delete({ where: { id: other.schedule } })
        await tx.scheduleTemplate.delete({ where: { id: other.template } })
      })
    }
  })

  it('refuses someone who may only read programmes', async () => {
    const result = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowOnly(Permission.CanViewPrograms), plainId, owned(), primaryCongId, {
        kind: 'part',
        assignmentId: null,
      }),
    )
    expect(result).toBe(false)
  })

  it('lets anyone allowed to assign parts read them', async () => {
    const result = await withScope(primaryCongId, tx =>
      mayReadSlotFacts(tx, allowOnly(Permission.CanAssignProgramParts), plainId, owned(), primaryCongId, {
        kind: 'part',
        assignmentId: null,
      }),
    )
    expect(result).toBe(true)
  })
})
