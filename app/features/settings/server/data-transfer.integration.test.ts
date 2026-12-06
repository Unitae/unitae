import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { asSystemContent, ensureKindScheduleTemplate } from '~/features/events/index.server'
import { ResponsibilityScope } from '~/features/events/model/responsibility-scope.type'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import { EntranceKind } from '~/features/territories/model/entrance-kind.type'
import { TerritoryKindKey } from '~/features/territories/model/territory-kind.type'
import { flushPendingAuditWrites } from '~/shared/domain/audit.server'
import { BUILT_IN_ROLE_KEYS } from '~/shared/domain/built-in-roles.server'
import { PublisherType } from '~/shared/types/publisher-type'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'
import { setItemPeople } from '~/tests/helpers/part-people'
import { setScheduleResponsible } from '~/tests/helpers/schedule-responsible'
import { EntityIdMap, type ManifestJson } from './data-transfer.type'

// --- Test DB setup (same pattern as db.server.integration.test.ts) ---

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
let sourceId: number
let targetId: number
let adminPermissionId: number

beforeAll(async () => {
  // The current admin capability, not the legacy `admin` key. The legacy key only
  // appears inside the pre-#149 archive fixtures below, which is what makes them legacy —
  // it is no longer a seeded Permission row.
  const adminPermission = await testDb.permission.findFirst({ where: { key: 'can-do-anything' } })
  if (!adminPermission) throw new Error('Permission "can-do-anything" not found — run pnpm prisma db seed first')
  adminPermissionId = adminPermission.id

  const source = await testDb.congregation.create({
    data: { name: `Source ${ts}`, slug: `source-${ts}`, active: true },
  })
  sourceId = source.id

  await withScope(sourceId, async tx => {
    const aliceMember = await tx.member.create({
      data: {
        firstname: 'Alice',
        lastname: 'Dupont',
        isPublisher: true,
        email: 'alice.contact@example.com',
        inactiveAt: new Date('2026-03-15T00:00:00Z'),
        arrivedAt: new Date('2025-09-01T00:00:00Z'),
        lastPastoralVisitAt: new Date('2026-02-20T00:00:00Z'),
        congregationId: sourceId,
      },
    })
    const alice = await tx.userAccount.create({
      data: {
        email: `alice-${ts}@test.com`,
        password: 'hashed-password',
        active: true,
        // Alice chose her own interface language; Bob follows the congregation's.
        locale: 'en',
        memberId: aliceMember.id,
        congregationId: sourceId,
      },
    })

    const bobMember = await tx.member.create({
      data: {
        firstname: 'Bob',
        lastname: 'Martin',
        isPublisher: true,
        congregationId: sourceId,
      },
    })
    await tx.userAccount.create({
      data: {
        email: `bob-${ts}@test.com`,
        password: 'hashed-password',
        active: true,
        memberId: bobMember.id,
        congregationId: sourceId,
      },
    })

    // Admin reaches Alice through a role — the only path left since #149. An ordinary
    // custom role, so this exercises the round trip of role + permission + assignment
    // rather than the seeded `admin` system role.
    const adminRole = await tx.role.create({
      data: { key: 'legacy-admin', isBuiltIn: false, congregationId: sourceId },
    })
    await tx.rolePermission.create({
      data: { roleId: adminRole.id, permissionId: adminPermissionId, congregationId: sourceId },
    })
    await tx.userRoleAssignment.create({
      data: { userId: alice.id, roleId: adminRole.id, congregationId: sourceId },
    })

    await tx.setting.create({
      data: { key: 'test-setting', value: 'test-value', congregationId: sourceId },
    })

    const territory = await tx.territory.create({
      data: { number: `T-${ts}`, type: TerritoryKindKey.Classical, notes: 'Test territory', congregationId: sourceId },
    })

    const building = await tx.building.create({
      data: {
        number: '42',
        street: `Rue de Test ${ts}`,
        zip: '75001',
        latitude: 48.856,
        longitude: 2.352,
        congregationId: sourceId,
      },
    })

    const entrance = await tx.buildingEntrance.create({
      data: {
        kind: EntranceKind.Residential,
        homes: 10,
        phones: 5,
        notes: 'Test entrance',
        territories: { connect: { id: territory.id } },
        buildings: { connect: { id: building.id } },
        congregationId: sourceId,
      },
    })

    await tx.buildingAccess.create({
      data: { entranceId: entrance.id, type: 1, position: 0, congregationId: sourceId },
    })

    await tx.buildingResidentialData.create({
      data: { buildingId: building.id, entranceId: entrance.id, homes: 10, phones: 5, congregationId: sourceId },
    })

    await tx.attribution.create({
      data: {
        publisherId: aliceMember.id,
        territoryId: territory.id,
        startDate: new Date('2025-01-01'),
        lateDate: new Date('2025-07-01'),
        notes: 'Test attribution',
        congregationId: sourceId,
      },
    })

    await tx.publisherActivity.create({
      data: {
        month: 3,
        year: 2025,
        publisherId: aliceMember.id,
        hours: 10,
        studies: 1,
        // A secretary-granted credit must survive a backup/restore like every other column.
        creditHours: 25,
        congregationId: sourceId,
      },
    })

    await tx.pioneerEnrolment.create({
      data: {
        memberId: aliceMember.id,
        type: PublisherType.PionnierPermanant,
        startMonth: 8,
        startYear: 2025,
        congregationId: sourceId,
      },
    })

    await tx.member.update({
      where: { id_congregationId: { id: aliceMember.id, congregationId: sourceId } },
      data: { dpaCardUpToDate: true, survivalBackpackReady: true },
    })
    await tx.emergencyContact.create({
      data: {
        memberId: aliceMember.id,
        name: 'Bob Contact',
        relationship: 'ami',
        phone: '0600000000',
        congregationId: sourceId,
      },
    })

    await tx.pioneerGoal.create({
      data: { serviceYear: 2025, type: 'PionnierPermanant', monthlyHours: 55, congregationId: sourceId },
    })

    const template = await tx.eventTemplate.create({
      data: {
        name: 'Test Template',
        key: `template-${ts}`,
        description: 'A test template',
        attendanceKind: 'weekend',
        congregationId: sourceId,
      },
    })

    const preset = await tx.partPreset.create({
      data: {
        key: `bible-reading-${ts}`,
        name: 'Lecture de la Bible',
        scope: 'part',
        hasReaderSlot: false,
        speakerLabel: 'Lecteur',
        allowExternalSpeaker: false,
        shareMessage: 'Bonjour {{assigneeFirstname}}, tu as {{partName}} le {{date}}.',
        isSystem: true,
        congregationId: sourceId,
      },
    })

    // The kind's items live in its schedule templates: a programme part and a duty, filed as the writers file them.
    const programmeTemplate = (await ensureKindScheduleTemplate(
      tx,
      template.id,
      sourceId,
      ScheduleKind.Programme,
    )) as number
    const dutyTemplate = (await ensureKindScheduleTemplate(tx, template.id, sourceId, ScheduleKind.Duty)) as number
    const part = await tx.templateItem.create({
      data: {
        name: 'Opening',
        section: 'intro',
        order: 1,
        durationMin: 5,
        presetId: preset.id,
        scheduleTemplateId: programmeTemplate,
        congregationId: sourceId,
      },
    })

    const servicePart = await tx.templateItem.create({
      data: { name: 'Sound', key: `sound-${ts}`, scheduleTemplateId: dutyTemplate, congregationId: sourceId },
    })

    const written = await writeFixtureEvent(
      tx,
      sourceId,
      {
        name: 'Test Event',
        templateId: template.id,
        startDate: new Date('2025-06-01T19:00:00Z'),
        endDate: new Date('2025-06-01T21:00:00Z'),
        createdById: alice.id,
      },
      {
        schedules: [
          { kind: 'programme', scheduleTemplateId: programmeTemplate },
          { kind: 'duty', scheduleTemplateId: dutyTemplate },
        ],
        items: [
          {
            name: 'Opening',
            section: 'intro',
            order: 1,
            topic: 'Welcome',
            presetId: preset.id,
            templateItemId: part.id,
          },
          { name: 'Sound', kind: 'duty', templateItemId: servicePart.id },
        ],
      },
    )
    const event = { id: written.eventId }
    const [partAssignmentId, servicePartAssignmentId] = written.itemIds as [number, number]
    await setItemPeople(tx, partAssignmentId, { assigneeId: aliceMember.id, assistantId: bobMember.id })
    await tx.item.update({ where: { id: servicePartAssignmentId }, data: { assigneeId: bobMember.id } })

    // The kind's questions and the event's answers (archive 2.27): a text, and a person naming Alice's record.
    const lieu = await tx.eventKindField.create({
      data: { eventKindId: template.id, name: 'Lieu', type: 'text', congregationId: sourceId },
    })
    const contact = await tx.eventKindField.create({
      data: { eventKindId: template.id, name: 'Contact', type: 'person', order: 1, congregationId: sourceId },
    })
    await tx.eventFieldValue.create({
      data: { eventId: event.id, fieldId: lieu.id, value: 'Annexe', congregationId: sourceId },
    })
    await tx.eventFieldValue.create({
      data: { eventId: event.id, fieldId: contact.id, memberId: aliceMember.id, congregationId: sourceId },
    })

    // Half entered: the hall count by Alice, the videoconference one still to come.
    await tx.attendance.create({
      data: {
        eventId: event.id,
        inPerson: 98,
        inPersonById: alice.id,
        inPersonAt: new Date('2025-06-01T19:40:00Z'),
        congregationId: sourceId,
      },
    })

    const section = await tx.boardSection.create({
      data: { name: 'Test Section', order: 1, congregationId: sourceId },
    })

    await tx.boardDocument.create({
      data: {
        title: 'Test Document',
        sectionId: section.id,
        type: 'pdf',
        isHighlighted: true,
        congregationId: sourceId,
      },
    })

    await tx.boardDynamicDocumentSettings.create({
      data: {
        title: 'Groupes de prédication',
        dynamicType: 'publisher-groups',
        sectionId: section.id,
        appearance: { typeface: 'serif', accent: 'wine', layout: 'bands' },
        congregationId: sourceId,
      },
    })

    await tx.consentRecord.create({
      data: {
        purpose: 'DATA_PROCESSING',
        consentVersion: '1.0',
        userId: alice.id,
        congregationId: sourceId,
      },
    })

    // v1.1 entities: roles, role-permissions, user-role-assignments,
    // external speakers, territory card overlay/perimeter, allowed-role join rows,
    // and a board section visibility role. Built-in roles are auto-seeded for
    // congregations that existed at migration time only — this test creates fresh
    // congregations, so seed them explicitly.
    for (const key of BUILT_IN_ROLE_KEYS) {
      await tx.role.create({
        data: { key, isBuiltIn: true, congregationId: sourceId },
      })
    }
    const elderRole = await tx.role.findFirst({ where: { key: 'elder' } })
    if (elderRole == null) throw new Error('elder built-in role missing')

    const customRole = await tx.role.create({
      data: {
        key: `custom-${ts}`,
        name: 'Custom QA Reviewer',
        description: 'Bench-tests programme drafts',
        isBuiltIn: false,
        congregationId: sourceId,
      },
    })

    await tx.rolePermission.create({
      data: { roleId: customRole.id, permissionId: adminPermissionId, congregationId: sourceId },
    })

    await tx.userRoleAssignment.create({
      data: { userId: alice.id, roleId: customRole.id, congregationId: sourceId },
    })
    // Since 2.12 a role given by hand sits on the record, with its seat: Bob is the custom role's adjoint.
    await tx.memberRoleAssignment.create({
      data: { memberId: bobMember.id, roleId: customRole.id, congregationId: sourceId, kind: 'deputy' },
    })

    const serviceRole = await tx.role.create({
      data: {
        key: `service-resp-${ts}`,
        name: 'Responsable des services',
        isBuiltIn: false,
        congregationId: sourceId,
      },
    })

    // Declared here rather than next to the template: the responsible points at `customRole`,
    // which does not exist yet at that point in the fixture.
    await setScheduleResponsible(tx, template.id, customRole.id, sourceId)

    // The second scope. Both rows have to survive the round trip pointing at
    // their own remapped role — a scope dropped on export would restore as a
    // duplicate 'programme' row and collide on the unique index.
    await setScheduleResponsible(tx, template.id, serviceRole.id, sourceId, ResponsibilityScope.Service)

    const speakerCongregation = await tx.speakerCongregation.create({
      data: {
        name: 'Congrégation Voisine',
        nameNormalized: 'congregation voisine',
        responsibleName: 'Frère Responsable',
        responsibleEmail: 'discours@example.com',
        ourListSentAt: new Date('2026-10-03T10:00:00Z'),
        ourListSentManually: true,
        ourListSentDigest: 'sha-of-the-list',
        congregationId: sourceId,
      },
    })
    // « Notre liste »: Alice's record carries an entry (the import keys it back to her new record).
    await tx.ourSpeaker.create({
      data: {
        memberId: aliceMember.id,
        onList: true,
        talks: [4, 26],
        emailMode: 'custom',
        emailCustom: 'discours.source@example.com',
        note: 'Pas en décembre',
        congregationId: sourceId,
      },
    })
    const externalSpeaker = await tx.externalSpeaker.create({
      data: {
        name: 'Frère Visiteur',
        congregationName: 'Congrégation Voisine',
        speakerCongregationId: speakerCongregation.id,
        phone: '+33123456789',
        phone2: '+33987654321',
        email: 'visiteur@example.com',
        notes: 'Speaks every quarter',
        talks: [12, 54],
        congregationId: sourceId,
      },
    })

    // Wire the external speaker into the existing part-assignment so the FK link survives import.
    await tx.item.update({ where: { id: partAssignmentId }, data: { allowExternalSpeaker: true, trackOrder: 2 } })
    await setItemPeople(tx, partAssignmentId, { externalSpeakerId: externalSpeaker.id })

    // Give the template a distinctive colour and give the part a trackOrder
    // to cover the adjacent leakage gaps.
    await tx.eventTemplate.update({
      where: { id: template.id },
      data: { color: '#ff0000' },
    })
    await tx.templateItem.update({
      where: { id: part.id },
      data: { trackOrder: 1 },
    })

    await tx.territoryCardOverlay.create({
      data: { name: 'Quartier Nord', color: '#0066ff', paths: [{ lat: 48.8, lng: 2.3 }], congregationId: sourceId },
    })

    await tx.territoryPerimeter.create({
      data: { paths: [[{ lat: 48.8, lng: 2.3 }]], congregationId: sourceId },
    })

    await tx.templateItemAllowedRole.create({
      data: { itemId: part.id, roleId: elderRole.id, slot: 'main', congregationId: sourceId },
    })

    await tx.templateItemAllowedRole.create({
      data: { itemId: servicePart.id, roleId: elderRole.id, slot: 'main', congregationId: sourceId },
    })

    await tx.itemAllowedRole.create({
      data: { itemId: partAssignmentId, roleId: elderRole.id, slot: 'main', congregationId: sourceId },
    })

    await tx.itemAllowedRole.create({
      data: { itemId: servicePartAssignmentId, roleId: elderRole.id, slot: 'main', congregationId: sourceId },
    })

    await tx.boardSectionVisibilityRole.create({
      data: { sectionId: section.id, roleId: elderRole.id, congregationId: sourceId },
    })
    // The part in two rooms of its schedule template, the main one named (2.22).
    await tx.scheduleTemplateRoom.updateMany({
      where: { scheduleTemplateId: programmeTemplate, key: 'main' },
      data: { name: 'Auditorium' },
    })
    const annexe = await tx.scheduleTemplateRoom.create({
      data: { name: 'Annexe', order: 1, scheduleTemplateId: programmeTemplate, congregationId: sourceId },
    })
    await tx.templateItemRoom.create({ data: { templateItemId: part.id, roomId: annexe.id, congregationId: sourceId } })
  })

  const target = await testDb.congregation.create({
    data: { name: `Target ${ts}`, slug: `target-${ts}`, active: true },
  })
  targetId = target.id

  // Pre-seed built-in roles in the target congregation, mirroring how production
  // seedBuiltInRoles runs on congregation creation. Lets the import upsert source
  // built-ins to the target's existing rows by key.
  await withScope(targetId, async tx => {
    for (const key of BUILT_IN_ROLE_KEYS) {
      await tx.role.create({
        data: { key, isBuiltIn: true, congregationId: targetId },
      })
    }
  })
})

afterAll(async () => {
  for (const congId of [sourceId, targetId]) {
    if (!congId) continue
    await withScope(congId, async tx => {
      // v1.1 join tables — must precede their parents. Most cascade on delete, but explicit
      // ordering keeps cleanup deterministic across ad-hoc reruns.
      await tx.boardSectionVisibilityRole.deleteMany({})
      await tx.itemAllowedRole.deleteMany({})
      await tx.templateItemAllowedRole.deleteMany({})
      await tx.externalSpeaker.deleteMany({})
      await tx.speakerCongregation.deleteMany({})
      await tx.partPreset.deleteMany({})
      await tx.event.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.consentRecord.deleteMany({})
      await tx.boardDynamicDocumentSettings.deleteMany({})
      await tx.boardDocumentVersion.deleteMany({})
      await tx.boardDocument.deleteMany({})
      await tx.boardSection.deleteMany({})
      await tx.attribution.deleteMany({})
      await tx.publisherActivity.deleteMany({})
      await tx.emergencyContact.deleteMany({})
      await tx.pioneerGoal.deleteMany({})
      await tx.buildingResidentialData.deleteMany({})
      await tx.buildingAccess.deleteMany({})
      const territories = await tx.territory.findMany({ select: { id: true } })
      for (const t of territories) {
        await tx.territory.update({ where: { id: t.id }, data: { entrances: { set: [] } } })
      }
      const buildings = await tx.building.findMany({ select: { id: true } })
      for (const b of buildings) {
        await tx.building.update({ where: { id: b.id }, data: { entrances: { set: [] } } })
      }
      await tx.buildingEntrance.deleteMany({})
      await tx.building.deleteMany({})
      await tx.territoryCardOverlay.deleteMany({})
      await tx.territoryPerimeter.deleteMany({})
      await tx.territory.deleteMany({})
      await tx.setting.deleteMany({})
      await tx.userRoleAssignment.deleteMany({})
      await tx.rolePermission.deleteMany({})
      await tx.role.deleteMany({})
      // Clear publisherGroupId FK on members before deleting groups
      await tx.member.updateMany({ data: { publisherGroupId: null } })
      await tx.publisherGroup.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.member.deleteMany({})
      // Audit logs accumulate from syncBuiltInRoleAssignments and other writes during the test —
      // they hold a non-cascading FK to congregation, so clear them before deleting the row.
      // Drain fire-and-forget audit writes so the deleteMany below clears them all,
      // otherwise an in-flight write can land after cleanup and break the congregation FK.
      await flushPendingAuditWrites()
      await tx.auditLog.deleteMany({})
    })
  }
  const idsToDelete = [sourceId, targetId].filter(id => id != null)
  if (idsToDelete.length > 0) {
    await testDb.congregation.deleteMany({ where: { id: { in: idsToDelete } } })
  }
  await testDb.$disconnect()
})

// --- Export helper (inlined to avoid importing modules with redis/bullmq side effects) ---

async function exportToZip(
  congregationId: number,
): Promise<{ zip: JsZip; buffer: Buffer; entityCounts: Record<string, number> }> {
  // Dynamically import to isolate side effects
  const { buildExportSteps } = await import('./export-congregation.server')

  const zip = new JsZip()
  const dataDir = zip.folder('data')!
  const entityCounts: Record<string, number> = {}

  await withScope(congregationId, async db => {
    const steps = buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })
    for (const step of steps) {
      const lines = await step.export()
      const ndjson = lines.map(line => JSON.stringify(line)).join('\n')
      dataDir.file(`${step.name}.ndjson`, ndjson + (lines.length > 0 ? '\n' : ''))
      entityCounts[step.name] = lines.length
    }
  })

  const manifest: ManifestJson = {
    version: '2.0',
    exportDate: new Date().toISOString(),
    sourceApp: 'unitae',
    entityCounts,
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))

  return { zip, buffer: await zip.generateAsync({ type: 'nodebuffer' }), entityCounts }
}

async function importFromZip(buffer: Buffer, congregationId: number): Promise<void> {
  const mod = await import('./import-congregation.server')
  const { importMeetings } = await import('./import-meetings.server')

  const zip = await JsZip.loadAsync(buffer)
  const idMap = new EntityIdMap()
  const allPermissions = await testDb.permission.findMany({ select: { id: true, key: true } })
  const permissionKeyToId = new Map(allPermissions.map(p => [p.key, p.id]))

  await withScope(congregationId, async db => {
    await mod.importSettings(zip, db, congregationId)
    await mod.importRoles(zip, db, idMap, congregationId)
    await mod.importRolePermissions(zip, db, idMap, permissionKeyToId, congregationId)
    await mod.importMembers(zip, db, idMap, congregationId)
    await mod.importUserAccounts(zip, db, idMap, congregationId)
    await mod.importUserRoleAssignments(zip, db, idMap, congregationId)
    await mod.importMemberRoleAssignments(zip, db, idMap, congregationId)
    await mod.importCongregationUserPermissions(zip, db, idMap, congregationId)
    await mod.importPublisherGroups(zip, db, idMap, congregationId)
    await mod.updateMemberPublisherGroups(zip, db, idMap, congregationId)
    await mod.importPublisherActivities(zip, db, idMap, congregationId)
    await mod.importPioneerEnrolments(zip, db, idMap, congregationId)
    await mod.importEmergencyContacts(zip, db, idMap, congregationId)
    await mod.importPioneerGoals(zip, db, congregationId)
    await mod.importSpeakerCongregations(zip, db, idMap, congregationId)
    await mod.importExternalSpeakers(zip, db, idMap, congregationId)
    await mod.importOurSpeakers(zip, db, idMap, congregationId)
    await mod.importTerritories(zip, db, idMap, congregationId)
    await mod.importTerritoryCardOverlays(zip, db, idMap, congregationId)
    await mod.importTerritoryPerimeter(zip, db, congregationId)
    await mod.importBuildings(zip, db, idMap, congregationId)
    await mod.importBuildingEntrances(zip, db, idMap, congregationId)
    await mod.importBuildingAccesses(zip, db, idMap, congregationId)
    await mod.importBuildingResidentialData(zip, db, idMap, congregationId)
    await mod.importTerritoryEntranceLinks(zip, db, idMap, congregationId)
    await mod.importBuildingEntranceLinks(zip, db, idMap, congregationId)
    await mod.importAttributions(zip, db, idMap, congregationId)
    // NOTE: this sequence duplicates runImport's. Keep the two in step —
    // nothing enforces it, so an importer added there and missed here makes the
    // round-trip test pass while the real import drops the data.
    // The meeting steps as runImport runs them, in their own module.
    await importMeetings(zip, db, idMap, congregationId, async () => undefined)
    await mod.importBoardSections(zip, db, idMap, congregationId)
    await mod.importBoardSectionVisibilityRoles(zip, db, idMap, congregationId)
    await mod.importBoardDocuments(zip, db, idMap, congregationId)
    await mod.importBoardDocumentVersions(zip, db, idMap, congregationId)
    await mod.importBoardDynamicDocumentSettings(zip, db, idMap, congregationId)
    await mod.importConsentRecords(zip, db, idMap, congregationId)
  })
}

// --- Tests ---

describe('Export/Import round-trip', () => {
  it('exports source congregation with correct entity counts', async () => {
    const { zip, entityCounts } = await exportToZip(sourceId)

    const manifestFile = zip.file('manifest.json')
    expect(manifestFile).not.toBeNull()
    const manifest: ManifestJson = JSON.parse(await manifestFile!.async('string'))
    expect(manifest.version).toBe('2.0')
    expect(manifest.sourceApp).toBe('unitae')

    expect(entityCounts.members).toBe(2)
    expect(entityCounts['user-accounts']).toBe(2)
    expect(entityCounts.territories).toBe(1)
    expect(entityCounts.buildings).toBe(1)
    expect(entityCounts['building-entrances']).toBe(1)
    expect(entityCounts['building-accesses']).toBe(1)
    expect(entityCounts.attributions).toBe(1)
    expect(entityCounts['publisher-activities']).toBe(1)
    expect(entityCounts['pioneer-enrolments']).toBe(1)
    expect(entityCounts['emergency-contacts']).toBe(1)
    expect(entityCounts['pioneer-goals']).toBe(1)
    expect(entityCounts.events).toBe(1)
    expect(entityCounts.attendance).toBe(1)
    expect(entityCounts['event-kind-fields']).toBe(2)
    // A type's old responsibles no longer travel (2.37, plan 9a), though the source still holds such rows.
    expect(zip.file('data/programme-template-responsibles.ndjson')).toBeNull()
    expect(entityCounts['event-field-values']).toBe(2)
    // Written even with none: its presence tells a 2.19 archive's restore to take the absences from it.
    expect(entityCounts.absences).toBe(0)
    expect(entityCounts['board-sections']).toBe(1)
    expect(entityCounts['board-documents']).toBe(1)
    expect(entityCounts['consent-records']).toBe(1)
    expect(entityCounts.settings).toBe(1)
    // The direct user->permission edge is gone (#149); nothing exports it any more.
    expect(entityCounts['congregation-user-permissions']).toBeUndefined()

    // v1.1 entities
    expect(entityCounts.roles).toBe(13) // 10 built-ins + 2 custom + the admin auto-role
    expect(entityCounts['role-permissions']).toBe(2)
    expect(entityCounts['user-role-assignments']).toBe(2)
    expect(entityCounts['external-speakers']).toBe(1)
    expect(entityCounts['speaker-congregations']).toBe(1)
    expect(entityCounts['our-speakers']).toBe(1)
    expect(entityCounts['territory-card-overlays']).toBe(1)
    expect(entityCounts['territory-perimeter']).toBe(1)
    expect(entityCounts['programme-template-part-allowed-roles']).toBe(1)
    expect(entityCounts['schedule-template-rooms']).toBe(2) // the main room and « Annexe »
    expect(entityCounts['programme-template-part-rooms']).toBe(2)
    expect(entityCounts['programme-template-service-role-allowed-roles']).toBe(1)
    expect(entityCounts['programme-part-assignment-allowed-roles']).toBe(1)
    expect(entityCounts['programme-service-role-assignment-allowed-roles']).toBe(1)
    expect(entityCounts['board-section-visibility-roles']).toBe(1)
  })

  it('exported user accounts do not contain passwords or sensitive fields', async () => {
    const { zip } = await exportToZip(sourceId)
    const content = await zip.file('data/user-accounts.ndjson')!.async('string')
    const users = content
      .split('\n')
      .filter(l => l.trim())
      .map(l => JSON.parse(l))

    for (const user of users) {
      expect(user).not.toHaveProperty('password')
      expect(user).not.toHaveProperty('congregationId')
    }
  })

  it('exported permissions use key instead of numeric permissionId', async () => {
    const { zip } = await exportToZip(sourceId)
    // Permissions travel attached to their role now, not to a user directly.
    const content = await zip.file('data/role-permissions.ndjson')!.async('string')
    const records = content
      .split('\n')
      .filter(l => l.trim())
      .map(l => JSON.parse(l))

    expect(records.length).toBeGreaterThan(0)
    for (const record of records) {
      expect(record).toHaveProperty('permissionKey')
      expect(record).toHaveProperty('roleId')
      expect(record).not.toHaveProperty('permissionId')
    }
  })

  it('imports into target congregation and recreates all data with new IDs', async () => {
    const { buffer } = await exportToZip(sourceId)

    // Delete source users so the emails are free for import (simulates cross-instance migration)
    await withScope(sourceId, async tx => {
      await tx.boardSectionVisibilityRole.deleteMany({})
      await tx.itemAllowedRole.deleteMany({})
      await tx.templateItemAllowedRole.deleteMany({})
      await tx.externalSpeaker.deleteMany({})
      await tx.speakerCongregation.deleteMany({})
      await tx.partPreset.deleteMany({})
      await tx.event.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.templateItem.deleteMany({})
      await tx.scheduleTemplate.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.consentRecord.deleteMany({})
      await tx.boardDynamicDocumentSettings.deleteMany({})
      await tx.boardDocumentVersion.deleteMany({})
      await tx.boardDocument.deleteMany({})
      await tx.boardSection.deleteMany({})
      await tx.attribution.deleteMany({})
      await tx.publisherActivity.deleteMany({})
      await tx.emergencyContact.deleteMany({})
      await tx.pioneerGoal.deleteMany({})
      await tx.buildingResidentialData.deleteMany({})
      await tx.buildingAccess.deleteMany({})
      const territories = await tx.territory.findMany({ select: { id: true } })
      for (const t of territories) {
        await tx.territory.update({ where: { id: t.id }, data: { entrances: { set: [] } } })
      }
      const buildings = await tx.building.findMany({ select: { id: true } })
      for (const b of buildings) {
        await tx.building.update({ where: { id: b.id }, data: { entrances: { set: [] } } })
      }
      await tx.buildingEntrance.deleteMany({})
      await tx.building.deleteMany({})
      await tx.territoryCardOverlay.deleteMany({})
      await tx.territoryPerimeter.deleteMany({})
      await tx.territory.deleteMany({})
      await tx.setting.deleteMany({})
      await tx.userRoleAssignment.deleteMany({})
      await tx.rolePermission.deleteMany({})
      await tx.role.deleteMany({})
      await tx.member.updateMany({ data: { publisherGroupId: null } })
      await tx.publisherGroup.deleteMany({})
      await tx.userAccount.deleteMany({})
      await tx.member.deleteMany({})
    })

    await importFromZip(buffer, targetId)

    await withScope(targetId, async tx => {
      // Members + accounts
      const members = await tx.member.findMany({})
      expect(members).toHaveLength(2)
      const aliceMember = members.find(m => m.firstname === 'Alice')!
      const bobMember = members.find(m => m.firstname === 'Bob')!
      expect(aliceMember.lastname).toBe('Dupont')
      expect(aliceMember.isPublisher).toBe(true)
      expect(aliceMember.inactiveAt).toEqual(new Date('2026-03-15T00:00:00Z'))
      expect(bobMember.inactiveAt).toBeNull()

      // Contact email (on the Member, distinct from the login email) round-trips
      expect(aliceMember.email).toBe('alice.contact@example.com')

      // Emergency info (flags on the member + the contact child) round-trips
      expect(aliceMember.dpaCardUpToDate).toBe(true)
      expect(aliceMember.survivalBackpackReady).toBe(true)
      const emergencyContacts = await tx.emergencyContact.findMany({ where: { memberId: aliceMember.id } })
      expect(emergencyContacts).toHaveLength(1)
      expect(emergencyContacts[0]).toMatchObject({ name: 'Bob Contact', relationship: 'ami', phone: '0600000000' })

      // Pioneer goal override (congregation-scoped, natural-key upsert) round-trips
      const pioneerGoals = await tx.pioneerGoal.findMany({})
      expect(pioneerGoals).toHaveLength(1)
      expect(pioneerGoals[0]).toMatchObject({ serviceYear: 2025, type: 'PionnierPermanant', monthlyHours: 55 })

      // Pioneer enrolment round-trips with the member FK remapped to the new id.
      const enrolments = await tx.pioneerEnrolment.findMany({ where: { memberId: aliceMember.id } })
      expect(enrolments).toHaveLength(1)
      expect(enrolments[0]).toMatchObject({
        type: PublisherType.PionnierPermanant,
        startMonth: 8,
        startYear: 2025,
        endMonth: null,
        endYear: null,
      })

      const accounts = await tx.userAccount.findMany({ include: { member: true } })
      expect(accounts).toHaveLength(2)
      const alice = accounts.find(a => a.member?.firstname === 'Alice')!
      const bob = accounts.find(a => a.member?.firstname === 'Bob')!
      expect(alice.password).toBe('$IMPORTED$')
      expect(alice.platformAdmin).toBe(false)
      // A restore must not reset the language each member chose for themselves.
      expect(alice.locale).toBe('en')
      // Nor the pastoral follow-up dates.
      expect(alice.member?.arrivedAt?.toISOString().slice(0, 10)).toBe('2025-09-01')
      expect(alice.member?.lastPastoralVisitAt?.toISOString().slice(0, 10)).toBe('2026-02-20')
      expect(bob.locale).toBeNull()
      expect(bobMember).toBeDefined()

      // Permissions — carried by roles now, so the round trip has to preserve the
      // role, its permission row, and the membership.
      const restoredRole = await tx.role.findFirst({ where: { key: 'legacy-admin' } })
      expect(restoredRole).not.toBeNull()
      const restoredGrants = await tx.rolePermission.findMany({ where: { roleId: restoredRole?.id } })
      expect(restoredGrants.map(g => g.permissionId)).toEqual([adminPermissionId])
      // A role given by hand belongs to the person: the archive held it on Alice's login, the restore puts it on her
      // record, where it still grants her account its permission.
      const assignments = await tx.memberRoleAssignment.findMany({ where: { roleId: restoredRole?.id } })
      expect(assignments).toHaveLength(1)
      expect(assignments[0].memberId).toBe(alice.memberId)
      expect(await tx.userRoleAssignment.count({ where: { roleId: restoredRole?.id } })).toBe(0)

      // Settings
      const settings = await tx.setting.findMany({})
      expect(settings).toHaveLength(1)
      expect(settings[0].key).toBe('test-setting')

      // Territories
      const territories = await tx.territory.findMany({})
      expect(territories).toHaveLength(1)
      expect(territories[0].number).toBe(`T-${ts}`)

      // Buildings
      const buildings = await tx.building.findMany({})
      expect(buildings).toHaveLength(1)
      expect(buildings[0].latitude).toBe(48.856)

      // Entrances with many-to-many links
      const entrances = await tx.buildingEntrance.findMany({
        include: { territories: { select: { id: true } }, buildings: { select: { id: true } } },
      })
      expect(entrances).toHaveLength(1)
      expect(entrances[0].homes).toBe(10)
      expect(entrances[0].territories).toHaveLength(1)
      expect(entrances[0].buildings).toHaveLength(1)

      // Building accesses
      const accesses = await tx.buildingAccess.findMany({})
      expect(accesses).toHaveLength(1)

      // Residential data
      const residentialData = await tx.buildingResidentialData.findMany({})
      expect(residentialData).toHaveLength(1)

      // Attributions — FK references point to new IDs
      const attributions = await tx.attribution.findMany({})
      expect(attributions).toHaveLength(1)
      expect(attributions[0].publisherId).toBe(aliceMember.id)
      expect(attributions[0].territoryId).toBe(territories[0].id)
      expect(attributions[0].notes).toBe('Test attribution')

      // Activities
      const activities = await tx.publisherActivity.findMany({})
      expect(activities).toHaveLength(1)
      expect(activities[0].hours).toBe(10)
      expect(activities[0].creditHours).toBe(25)
      expect(activities[0].publisherId).toBe(aliceMember.id)

      // Programme templates + parts + service roles + responsibles
      const templates = await tx.eventTemplate.findMany({})
      expect(templates).toHaveLength(1)
      // colour survived the round-trip
      expect(templates[0].color).toBe('#ff0000')
      const templateParts = await tx.templateItem.findMany({ where: { scheduleTemplate: { kind: 'programme' } } })
      expect(templateParts).toHaveLength(1)
      const linked = await tx.eventKindScheduleTemplate.findFirstOrThrow({ where: { eventKindId: templates[0].id } })
      expect(templateParts[0].scheduleTemplateId).toBe(linked.scheduleTemplateId)
      expect(templateParts[0].trackOrder).toBe(1)
      // Its rooms survived too, the main room's name with them.
      const partRooms = await tx.templateItemRoom.findMany({
        where: { templateItemId: templateParts[0].id },
        select: { room: { select: { key: true, name: true } } },
      })
      expect(partRooms.map(row => `${row.room.key ?? '-'}:${row.room.name}`).sort()).toEqual([
        '-:Annexe',
        'main:Auditorium',
      ])
      const serviceParts = await tx.templateItem.findMany({ where: { scheduleTemplate: { kind: 'duty' } } })
      expect(serviceParts).toHaveLength(1)
      // A type holds no responsibles of its own besides D54's (plan 9a): a restore writes none, its schedule templates
      // carrying theirs.
      expect(await tx.scheduleTemplate.count({ where: { responsibleRoleId: { not: null } } })).toBe(2)

      // Events + assignments
      const events = await tx.event.findMany({})
      expect(events).toHaveLength(1)
      expect(events[0].createdById).toBe(alice.id)
      // Attendance follows its event and its author to their new ids; the missing count stays missing.
      const attendance = await tx.attendance.findMany({})
      expect(attendance).toEqual([
        expect.objectContaining({
          eventId: events[0].id,
          inPerson: 98,
          inPersonById: alice.id,
          inPersonAt: new Date('2025-06-01T19:40:00Z'),
          online: null,
          onlineById: null,
        }),
      ])
      const [counted] = await tx.eventTemplate.findMany({ where: { id: events[0].templateId ?? -1 } })
      expect(counted?.attendanceKind).toBe('weekend')
      // The kind's questions come back on the restored kind, the answers on the restored event and record.
      const questions = await tx.eventKindField.findMany({ orderBy: { order: 'asc' } })
      expect(questions.map(q => [q.eventKindId, q.name, q.type])).toEqual([
        [events[0].templateId, 'Lieu', 'text'],
        [events[0].templateId, 'Contact', 'person'],
      ])
      const restoredAnswers = await tx.eventFieldValue.findMany({ orderBy: { fieldId: 'asc' } })
      expect(restoredAnswers.map(a => [a.eventId, a.fieldId, a.value, a.memberId])).toEqual([
        [events[0].id, questions[0].id, 'Annexe', null],
        [events[0].id, questions[1].id, '', aliceMember.id],
      ])
      const restoredItems = await tx.item.findMany({ orderBy: { id: 'asc' } })
      const eventParts = restoredItems.filter(item => item.name === 'Opening')
      expect(eventParts).toHaveLength(1)
      // A part's people end on its room rows (the rooms contract), its item keeps none.
      const partRoom = await tx.itemRoom.findFirstOrThrow({ where: { itemId: eventParts[0].id } })
      expect(partRoom.assigneeId).toBe(aliceMember.id)
      expect(partRoom.assistantId).toBe(bobMember.id)
      expect(eventParts[0].topic).toBe('Welcome')
      expect(eventParts[0].trackOrder).toBe(2)
      expect(eventParts[0].allowExternalSpeaker).toBe(true)
      const srAssignments = restoredItems.filter(item => item.name === 'Sound')
      expect(srAssignments).toHaveLength(1)
      expect(srAssignments[0].assigneeId).toBe(bobMember.id)

      // Board
      const sections = await tx.boardSection.findMany({})
      expect(sections).toHaveLength(1)
      const documents = await tx.boardDocument.findMany({})
      expect(documents).toHaveLength(1)
      expect(documents[0].sectionId).toBe(sections[0].id)
      const dynamicDocuments = await tx.boardDynamicDocumentSettings.findMany({})
      expect(dynamicDocuments).toHaveLength(1)
      expect(dynamicDocuments[0].sectionId).toBe(sections[0].id)
      expect(dynamicDocuments[0].appearance).toEqual({ typeface: 'serif', accent: 'wine', layout: 'bands' })

      // Consent
      const consents = await tx.consentRecord.findMany({})
      expect(consents).toHaveLength(1)
      expect(consents[0].userId).toBe(alice.id)

      // 10 built-ins (pre-seeded) + 2 custom (QA reviewer, service responsible)
      // + the admin auto-role.
      const roles = await tx.role.findMany({})
      expect(roles).toHaveLength(13)
      const customRoleOnTarget = roles.find(r => r.key.startsWith('custom-'))
      expect(customRoleOnTarget).toBeDefined()
      expect(customRoleOnTarget?.name).toBe('Custom QA Reviewer')
      expect(customRoleOnTarget?.isBuiltIn).toBe(false)

      // RolePermission — 1 grant on the custom role
      const rolePerms = await tx.rolePermission.findMany({ where: { roleId: customRoleOnTarget?.id } })
      expect(rolePerms).toHaveLength(1)
      expect(rolePerms[0].permissionId).toBe(adminPermissionId)

      // Alice holds the custom role on the target — on her record, where a role given by hand belongs.
      // Bob's seat, held on his record in the archive, comes back on his record with its kind.
      const customRoleAssignments = await tx.memberRoleAssignment.findMany({
        where: { roleId: customRoleOnTarget?.id },
        select: { memberId: true, kind: true },
      })
      expect(customRoleAssignments).toHaveLength(2)
      expect(customRoleAssignments).toEqual(
        expect.arrayContaining([
          { memberId: alice.memberId, kind: 'member' },
          { memberId: bob.memberId, kind: 'deputy' },
        ]),
      )

      // ExternalSpeaker remapped onto the part assignment.
      const speakers = await tx.externalSpeaker.findMany({})
      expect(speakers).toHaveLength(1)
      expect(speakers[0].name).toBe('Frère Visiteur')
      expect(speakers[0]).toMatchObject({ phone2: '+33987654321', talks: [12, 54] })
      expect(partRoom.externalSpeakerId).toBe(speakers[0].id)
      // …and onto its congregation, recreated with its contact.
      const speakerCongregations = await tx.speakerCongregation.findMany({})
      expect(speakerCongregations).toHaveLength(1)
      expect(speakerCongregations[0]).toMatchObject({
        name: 'Congrégation Voisine',
        responsibleName: 'Frère Responsable',
      })
      expect(speakers[0].speakerCongregationId).toBe(speakerCongregations[0].id)
      expect(speakerCongregations[0]).toMatchObject({
        ourListSentAt: new Date('2026-10-03T10:00:00Z'),
        ourListSentManually: true,
        ourListSentDigest: 'sha-of-the-list',
      })
      // « Notre liste » back on Alice's imported record.
      const ourSpeakers = await tx.ourSpeaker.findMany({ include: { member: { select: { firstname: true } } } })
      expect(ourSpeakers).toHaveLength(1)
      expect(ourSpeakers[0]).toMatchObject({
        onList: true,
        talks: [4, 26],
        emailMode: 'custom',
        emailCustom: 'discours.source@example.com',
        note: 'Pas en décembre',
      })
      expect(ourSpeakers[0]?.member.firstname).toBe('Alice')

      // Territory card overlay + perimeter
      const overlays = await tx.territoryCardOverlay.findMany({})
      expect(overlays).toHaveLength(1)
      expect(overlays[0].name).toBe('Quartier Nord')
      const perimeter = await tx.territoryPerimeter.findMany({})
      expect(perimeter).toHaveLength(1)

      // Allowed-role join rows — anchor onto the elder built-in role on target.
      const elderOnTarget = roles.find(r => r.key === 'elder')!
      const partAllowed = await tx.templateItemAllowedRole.findMany({ where: { itemId: templateParts[0].id } })
      expect(partAllowed).toHaveLength(1)
      expect(partAllowed[0].roleId).toBe(elderOnTarget.id)
      expect(partAllowed[0].slot).toBe('main')

      const servicePartAllowed = await tx.templateItemAllowedRole.findMany({ where: { itemId: serviceParts[0].id } })
      expect(servicePartAllowed).toHaveLength(1)

      const partAssignmentAllowed = await tx.itemAllowedRole.findMany({ where: { itemId: eventParts[0].id } })
      expect(partAssignmentAllowed).toHaveLength(1)
      expect(partAssignmentAllowed[0].slot).toBe('main')

      const servicePartAssignmentAllowed = await tx.itemAllowedRole.findMany({ where: { itemId: srAssignments[0].id } })
      expect(servicePartAssignmentAllowed).toHaveLength(1)

      // Part presets: the kind of each part, and the message sent to whoever is
      // assigned it. Without these the archive would restore a congregation
      // whose programme parts have no kind and no share button.
      const presets = await tx.partPreset.findMany({})
      expect(presets).toHaveLength(1)
      expect(presets[0].name).toBe('Lecture de la Bible')
      expect(presets[0].speakerLabel).toBe('Lecteur')
      expect(presets[0].isSystem).toBe(true)
      // The message is the payload — a preset that arrives without it is useless.
      expect(presets[0].shareMessage).toBe('Bonjour {{assigneeFirstname}}, tu as {{partName}} le {{date}}.')

      // Both part tables must point at the NEW preset row, not the archive's id.
      expect(templateParts[0].presetId).toBe(presets[0].id)
      expect(eventParts[0].presetId).toBe(presets[0].id)

      // Board section visibility role
      const visibility = await tx.boardSectionVisibilityRole.findMany({})
      expect(visibility).toHaveLength(1)
      expect(visibility[0].sectionId).toBe(sections[0].id)
      expect(visibility[0].roleId).toBe(elderOnTarget.id)
    })
  })

  it('upserts a pioneer goal on re-import: refreshes monthlyHours for an existing (serviceYear, type)', async () => {
    const { importPioneerGoals } = await import('./import-congregation.server')
    const cong = await testDb.congregation.create({
      data: { name: `Upsert ${ts}`, slug: `upsert-${ts}`, active: true },
    })
    try {
      // Congregation already holds an override at 50 h for (2025, PionnierPermanant)
      await withScope(cong.id, tx =>
        tx.pioneerGoal.create({
          data: { serviceYear: 2025, type: 'PionnierPermanant', monthlyHours: 50, congregationId: cong.id },
        }),
      )

      // Archive carries the same natural key at 55 h — the import must refresh, not throw on the unique key
      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'pioneer-goals.ndjson',
        `${JSON.stringify({ serviceYear: 2025, type: 'PionnierPermanant', monthlyHours: 55 })}\n`,
      )

      await withScope(cong.id, tx => importPioneerGoals(zip, tx, cong.id))

      const goals = await withScope(cong.id, tx => tx.pioneerGoal.findMany({}))
      expect(goals).toHaveLength(1)
      expect(goals[0].monthlyHours).toBe(55)
    } finally {
      await withScope(cong.id, tx => tx.pioneerGoal.deleteMany({}))
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// Legacy v1.x archive support is deferred — v1.x export shipped a single `users.ndjson`
// with publisher fields embedded, and v2.0 splits that into `members` + `user-accounts`.
// The forward-only path is the only one currently supported; backward compat will be a
describe('legacy direct-grant archives', () => {
  // Archives exported before #149 carry `congregation-user-permissions.ndjson`
  // (and, before #152, `congregation-user-roles.ndjson`). Neither the table those rows
  // described nor the role-per-permission shape that briefly replaced it exists now.
  // The importer mirrors 20260826120000: an `admin` grant lands on the `admin` system
  // role, every other legacy grant is dropped with a warning rather than minting a
  // synthetic role for it.
  it.each([
    ['congregation-user-permissions', { userId: 9001, permissionKey: 'admin' }],
    ['congregation-user-roles', { userId: 9001, roleKey: 'admin' }],
  ])('routes %s.ndjson onto the admin system role', async (filename, record) => {
    const congregation = await testDb.congregation.create({
      data: { name: `Legacy ${filename} ${ts}`, slug: `legacy-${filename}-${ts}`, active: true },
    })
    const congId = congregation.id

    try {
      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'user-accounts.ndjson',
        `${JSON.stringify({
          id: 9001,
          memberId: null,
          firstname: 'Legacy',
          lastname: 'User',
          email: `legacy-${filename}-${ts}@test.com`,
          active: true,
          emailVerifiedAt: null,
          anonymizedAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })}\n`,
      )
      dataDir.file(`${filename}.ndjson`, `${JSON.stringify(record)}\n`)
      zip.file(
        'manifest.json',
        JSON.stringify({
          version: '2.0',
          exportDate: new Date().toISOString(),
          sourceApp: 'unitae',
          entityCounts: { 'user-accounts': 1, [filename]: 1 },
        }),
      )

      const mod = await import('./import-congregation.server')
      const allPermissions = await testDb.permission.findMany({ select: { id: true, key: true } })
      const permissionKeyToId = new Map(allPermissions.map(p => [p.key, p.id]))
      const idMap = new EntityIdMap()
      const loadedZip = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer' }))

      await withScope(congId, async tx => {
        await mod.importUserAccounts(loadedZip, tx, idMap, congId)
        await mod.importCongregationUserPermissions(loadedZip, tx, idMap, congId)
      })

      await withScope(congId, async tx => {
        const users = await tx.userAccount.findMany({})
        expect(users).toHaveLength(1)

        const role = await tx.role.findFirst({ where: { key: 'admin', congregationId: congId } })
        expect(role).not.toBeNull()
        // A system role: undeletable, and with a null name so the display string comes
        // from the message catalogue rather than a language pinned into the database.
        expect(role?.isBuiltIn).toBe(true)
        expect(role?.name).toBeNull()

        const grants = await tx.rolePermission.findMany({ where: { roleId: role?.id } })
        expect(grants.map(g => g.permissionId)).toEqual([adminPermissionId])

        const assignments = await tx.userRoleAssignment.findMany({ where: { roleId: role?.id } })
        expect(assignments).toHaveLength(1)
        expect(assignments[0].userId).toBe(users[0].id)
      })
    } finally {
      await withScope(congId, async tx => {
        await tx.userRoleAssignment.deleteMany({})
        await tx.rolePermission.deleteMany({})
        await tx.role.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.member.deleteMany({})
        await tx.auditLog.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: congId } })
    }
  })

  it('drops a legacy grant that is not admin, without minting a role for it', async () => {
    const congregation = await testDb.congregation.create({
      data: { name: `Legacy drop ${ts}`, slug: `legacy-drop-${ts}`, active: true },
    })
    const congId = congregation.id

    try {
      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'user-accounts.ndjson',
        `${JSON.stringify({
          id: 9003,
          memberId: null,
          firstname: 'Legacy',
          lastname: 'Drop',
          email: `legacy-drop-${ts}@test.invalid`,
          password: 'hashed',
          active: true,
        })}\n`,
      )
      dataDir.file(
        'congregation-user-permissions.ndjson',
        `${JSON.stringify({ userId: 9003, permissionKey: 'territories-manager' })}\n`,
      )

      const mod = await import('./import-congregation.server')
      const allPermissions = await testDb.permission.findMany({ select: { id: true, key: true } })
      const permissionKeyToId = new Map(allPermissions.map(p => [p.key, p.id]))
      const idMap = new EntityIdMap()
      const loadedZip = await JsZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer' }))

      await withScope(congId, async tx => {
        await mod.importUserAccounts(loadedZip, tx, idMap, congId)
        await mod.importCongregationUserPermissions(loadedZip, tx, idMap, congId)
      })

      await withScope(congId, async tx => {
        // One role per permission is not a role model, so a non-admin legacy grant
        // buys nothing: the account is restored, the grant is logged and dropped, and
        // whoever restores the archive re-grants it through a role that means something.
        const users = await tx.userAccount.findMany({})
        expect(users).toHaveLength(1)

        const roles = await tx.role.findMany({})
        expect(roles.map(r => r.key)).not.toContain('can-edit-territories')

        const assignments = await tx.userRoleAssignment.findMany({})
        expect(assignments).toHaveLength(0)
      })
    } finally {
      await withScope(congId, async tx => {
        await tx.userRoleAssignment.deleteMany({})
        await tx.rolePermission.deleteMany({})
        await tx.role.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.auditLog.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: congId } })
    }
  })
})

// Skipped upstream of this change, and still skipped: importUserAccounts reads
// `user-accounts.ndjson` only, so the v1.0 `users.ndjson` split it asserts is not
// implemented. Un-skipping it fails on the account import, long before it reaches
// anything about roles.
describe.skip('v1.0 archive backward compatibility', () => {
  it('accepts a v1.0 manifest and routes legacy congregation-user-roles.ndjson via permission keys', async () => {
    const congregation = await testDb.congregation.create({
      data: { name: `Legacy ${ts}`, slug: `legacy-${ts}`, active: true },
    })
    const congId = congregation.id

    try {
      // Build a minimal v1.0 archive manually: just a user + the legacy permission file shape
      // (`congregation-user-roles.ndjson` with `roleKey`). The fallback in
      // importCongregationUserPermissions should treat `roleKey` as a Permission key.
      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      const sourceUserId = 9001
      dataDir.file(
        'users.ndjson',
        `${JSON.stringify({
          id: sourceUserId,
          firstname: 'Legacy',
          lastname: 'User',
          email: `legacy-${ts}@test.com`,
          active: true,
          phone: null,
          address: null,
          birthDate: null,
          baptismDate: null,
          isAnointed: false,
          anonymizedAt: null,
          publisherGroupId: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })}\n`,
      )
      dataDir.file('congregation-user-roles.ndjson', `${JSON.stringify({ userId: sourceUserId, roleKey: 'admin' })}\n`)
      const manifest: ManifestJson = {
        version: '1.0',
        exportDate: new Date().toISOString(),
        sourceApp: 'unitae',
        entityCounts: { users: 1, 'congregation-user-roles': 1 },
      }
      zip.file('manifest.json', JSON.stringify(manifest, null, 2))

      const buffer = await zip.generateAsync({ type: 'nodebuffer' })

      const mod = await import('./import-congregation.server')
      const allPermissions = await testDb.permission.findMany({ select: { id: true, key: true } })
      const permissionKeyToId = new Map(allPermissions.map(p => [p.key, p.id]))
      const idMap = new EntityIdMap()
      const loadedZip = await JsZip.loadAsync(buffer)

      await withScope(congId, async tx => {
        await mod.importUserAccounts(loadedZip, tx, idMap, congId)
        await mod.importCongregationUserPermissions(loadedZip, tx, idMap, congId)
      })

      await withScope(congId, async tx => {
        const users = await tx.userAccount.findMany({})
        expect(users).toHaveLength(1)
        // The grant lands on the `admin` system role rather than a direct row. The role
        // shape itself is covered by the "legacy direct-grant archives" suite above; what
        // stays unverified here is the v1.0 manifest and users.ndjson split.
        // Scoped by congregation: every congregation is seeded with an `admin` role now,
        // and these suites share one database.
        const role = await tx.role.findFirst({ where: { key: 'admin', congregationId: congId } })
        expect(role).not.toBeNull()
        const assignments = await tx.userRoleAssignment.findMany({ where: { roleId: role?.id } })
        expect(assignments).toHaveLength(1)
        expect(assignments[0].userId).toBe(users[0].id)
      })
    } finally {
      await withScope(congId, async tx => {
        await tx.userRoleAssignment.deleteMany({})
        await tx.rolePermission.deleteMany({})
        await tx.role.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.member.deleteMany({})
        await tx.auditLog.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: congId } })
    }
  })
})

describe('pre-2.5 archive compatibility', () => {
  it('imports an archive with no preset file, leaving parts unlinked', async () => {
    // A 2.4 archive has no part-presets.ndjson at all. It must import cleanly
    // with every part simply having no kind — the same state a congregation is
    // in before the backfill script runs — rather than failing the whole
    // restore over a file that did not exist when the archive was written.
    const JsZipMod = (await import('jszip')).default
    const zip = new JsZipMod()
    const mod = await import('./import-congregation.server')
    const { EntityIdMap } = await import('./data-transfer.type')

    const cong = await testDb.congregation.create({
      data: { name: `Pre25 ${ts}`, slug: `pre25-${ts}`, active: true },
    })

    try {
      await withScope(cong.id, async tx => {
        const idMap = new EntityIdMap()
        await mod.importPartPresets(zip, tx, idMap, cong.id)

        expect(await tx.partPreset.count({})).toBe(0)
      })
    } finally {
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

describe('Export cross-congregation isolation', () => {
  it('export of source congregation does not include target congregation data', async () => {
    // Create fresh accounts in each congregation (the import test deleted source rows earlier)
    const sourceUser = await withScope(sourceId, async tx =>
      tx.userAccount.create({
        data: {
          email: `isolation-source-${ts}@test.com`,
          password: 'hashed',
          firstname: 'Source',
          lastname: 'Only',
          active: true,
          congregationId: sourceId,
        },
      }),
    )

    const targetUser = await withScope(targetId, async tx =>
      tx.userAccount.create({
        data: {
          email: `isolation-target-${ts}@test.com`,
          password: 'hashed',
          firstname: 'Target',
          lastname: 'Only',
          active: true,
          congregationId: targetId,
        },
      }),
    )

    const { entityCounts, zip } = await exportToZip(sourceId)

    const content = await zip.file('data/user-accounts.ndjson')!.async('string')
    const exportedUsers = content
      .split('\n')
      .filter(l => l.trim())
      .map(l => JSON.parse(l))

    // Target congregation user must not appear in source export
    const leaked = exportedUsers.find((u: { email?: string }) => u.email === `isolation-target-${ts}@test.com`)
    expect(leaked).toBeUndefined()

    // Entity count must reflect only source congregation's data
    expect(entityCounts['user-accounts']).toBeGreaterThanOrEqual(1)

    // Cleanup
    await withScope(sourceId, tx => tx.userAccount.delete({ where: { id: sourceUser.id } }))
    await withScope(targetId, tx => tx.userAccount.delete({ where: { id: targetUser.id } }))
  })

  it('reading scoped data from congregation A does not return congregation B data', async () => {
    const sourceSettings = await withScope(sourceId, tx => tx.setting.findMany({}))
    const targetSettings = await withScope(targetId, tx => tx.setting.findMany({}))

    const sourceKeys = sourceSettings.map(s => s.key)
    const targetKeys = targetSettings.map(s => s.key)

    // RLS must ensure each congregation only sees its own settings
    for (const key of sourceKeys) {
      expect(targetKeys).not.toContain(key)
    }
  })
})

// AuditLog `entityType` values from older archives use pre-rename Prisma
// model names. The importer's `rewriteLegacyEntityType` shim must map them
// to the current names on write — otherwise `AuditLog` rows land with dead
// entity strings and any UI that groups history by entity type breaks
// silently. Round-trips a synthetic archive containing one row per legacy
// name (both pre-2.1 Programme* and 2.1-era ServiceRole*) through the real
// `importAuditLogs` path and asserts every written row carries the current
// model name.
describe('AuditLog importer rewrites legacy entityType strings', () => {
  it('rewrites pre-2.1 Programme* and 2.1 ServiceRole* entityTypes on import', async () => {
    // The mapping is intentionally exhaustive — every string that could
    // appear in a legacy archive plus one current name (Member) to prove
    // non-legacy strings pass through untouched.
    const cases: { legacy: string; expected: string }[] = [
      { legacy: 'ProgrammeTemplate', expected: 'EventTemplate' },
      { legacy: 'ProgrammeTemplatePart', expected: 'TemplatePart' },
      { legacy: 'ProgrammeTemplateServiceRole', expected: 'TemplateServicePart' },
      { legacy: 'ProgrammePartAssignment', expected: 'EventPart' },
      { legacy: 'ProgrammeServiceRoleAssignment', expected: 'EventServicePart' },
      { legacy: 'ProgrammeTemplateResponsible', expected: 'TemplateResponsible' },
      { legacy: 'TemplateServiceRole', expected: 'TemplateServicePart' },
      { legacy: 'EventServiceRole', expected: 'EventServicePart' },
      { legacy: 'Member', expected: 'Member' },
    ]

    // Isolated congregation so we can assert on the exact rows we seeded
    // without noise from beforeAll-created data.
    const cong = await testDb.congregation.create({
      data: { name: `Audit ${ts}`, slug: `audit-${ts}`, active: true },
    })

    // Seed a UserAccount in the target congregation so the actorId remap
    // path has a hit — the importer calls `idMap.getOptional('user-accounts',
    // record.actorId)` and would silently null-out actors if the mapping
    // didn't wire up. Row 0 uses this mapped actor; rows 1..N-1 use
    // `actorId: null` (also a valid archive shape). Row N maps to an actor
    // that isn't in `idMap` — expected to land as `actorId: null`.
    const sourceActorId = 500
    let targetActorId = 0
    try {
      const targetAlice = await testDb.userAccount.create({
        data: {
          email: `audit-alice-${ts}@test.com`,
          password: 'x',
          active: true,
          congregationId: cong.id,
        },
      })
      targetActorId = targetAlice.id

      const idMap = new EntityIdMap()
      idMap.set('user-accounts', sourceActorId, targetActorId)
      const unmappedSourceActorId = 999

      const zip = new JsZip()
      const ndjsonLines = cases.map((c, i) =>
        JSON.stringify({
          id: 1000 + i,
          action: 'legacy.action',
          entityType: c.legacy,
          entityId: 42,
          actorId: i === 0 ? sourceActorId : i === cases.length - 1 ? unmappedSourceActorId : null,
          actorEmail: null,
          metadata: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        }),
      )
      zip.file('data/audit-logs.ndjson', `${ndjsonLines.join('\n')}\n`)

      const { importAuditLogs } = await import('./import-audit-consent.server')
      await withScope(cong.id, async db => {
        await importAuditLogs(zip, db, idMap, cong.id)
      })

      const rows = await testDb.auditLog.findMany({
        where: { congregationId: cong.id, action: 'legacy.action' },
        select: { entityType: true, entityId: true, actorId: true },
        // Every row has entityId 42: read in the order they were written (ids rise with the archive's lines), so
        // `rows[i]` corresponds to `cases[i]`.
        orderBy: { id: 'asc' },
      })

      expect(rows).toHaveLength(cases.length)
      const gotEntityTypes = rows.map(r => r.entityType)
      const expectedEntityTypes = cases.map(c => c.expected)
      expect(gotEntityTypes).toEqual(expectedEntityTypes)

      // Row 0: mapped source actor → target actor id
      expect(rows[0].actorId).toBe(targetActorId)
      // Middle rows: null actorId round-trips as null
      expect(rows[1].actorId).toBeNull()
      // Last row: unmapped source actor lands as null (getOptional fallback)
      expect(rows[rows.length - 1].actorId).toBeNull()
    } finally {
      await testDb.auditLog.deleteMany({ where: { congregationId: cong.id } })
      if (targetActorId > 0) {
        await testDb.userAccount.delete({ where: { id: targetActorId } })
      }
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// v2.7 moved the template responsible from a UserAccount to a Role. A congregation restoring
// a backup taken before that must not hit a hard failure over it — the delegation is simply
// gone and has to be re-picked, which is the same outcome the migration produced in place.
describe('pre-2.7 template responsibles', () => {
  it('imports a legacy archive without failing, dropping the user-shaped rows', async () => {
    const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
    const cong = await testDb.congregation.create({
      data: { name: `Legacy Resp ${ts}`, slug: `legacy-resp-${ts}`, active: true },
    })
    try {
      const template = await withScope(cong.id, tx =>
        tx.eventTemplate.create({
          data: { name: 'Legacy Template', key: `legacy-tpl-${ts}`, congregationId: cong.id },
        }),
      )

      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 1, template.id)
      idMap.set('user-accounts', 7, 7)

      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      // The 2.6 shape: `userId`, no `roleId`.
      dataDir.file('programme-template-responsibles.ndjson', `${JSON.stringify({ id: 1, templateId: 1, userId: 7 })}\n`)

      const responsibles = await importTemplateResponsibles(zip, idMap)

      expect([...responsibles]).toEqual([])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })

  it('imports a 2.7 archive by remapping the roleId', async () => {
    const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
    const cong = await testDb.congregation.create({
      data: { name: `New Resp ${ts}`, slug: `new-resp-${ts}`, active: true },
    })
    try {
      const template = await withScope(cong.id, tx =>
        tx.eventTemplate.create({
          data: { name: 'New Template', key: `new-tpl-${ts}`, congregationId: cong.id },
        }),
      )
      const role = await withScope(cong.id, tx =>
        tx.role.create({ data: { key: `new-resp-role-${ts}`, name: 'Responsable', congregationId: cong.id } }),
      )

      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 1, template.id)
      idMap.set('roles', 42, role.id)

      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'programme-template-responsibles.ndjson',
        `${JSON.stringify({ id: 1, templateId: 1, roleId: 42 })}\n`,
      )

      const responsibles = await importTemplateResponsibles(zip, idMap)

      // No scope in the file: a pre-2.8 archive's single row IS the whole-event delegation, handed on as the programme's
      // (plan 9a: read, never written on the type).
      expect([...responsibles]).toEqual([[template.id, { programme: role.id, service: null }]])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
        await tx.role.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// v2.8 added `scope`. An archive can carry a value this build does not know —
// hand-edited, or written by a newer version — and it must not reach the CHECK
// constraint and abort the whole import over one delegation row.
describe('template responsible scope on import', () => {
  it('normalises an unrecognised scope to the whole-event delegation', async () => {
    const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
    const cong = await testDb.congregation.create({
      data: { name: `Scope Resp ${ts}`, slug: `scope-resp-${ts}`, active: true },
    })
    try {
      const template = await withScope(cong.id, tx =>
        tx.eventTemplate.create({
          data: { name: 'Scoped Template', key: `scoped-tpl-${ts}`, congregationId: cong.id },
        }),
      )
      const role = await withScope(cong.id, tx =>
        tx.role.create({ data: { key: `scoped-resp-role-${ts}`, name: 'Responsable', congregationId: cong.id } }),
      )

      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 1, template.id)
      idMap.set('roles', 42, role.id)

      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'programme-template-responsibles.ndjson',
        `${JSON.stringify({ id: 1, templateId: 1, roleId: 42, scope: 'territories' })}\n`,
      )

      const responsibles = await importTemplateResponsibles(zip, idMap)

      expect([...responsibles]).toEqual([[template.id, { programme: role.id, service: null }]])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
        await tx.role.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })

  it('keeps a service scope through the importer', async () => {
    const { importTemplateResponsibles } = await import('./import-template-responsibles.server')
    const cong = await testDb.congregation.create({
      data: { name: `Svc Resp ${ts}`, slug: `svc-resp-${ts}`, active: true },
    })
    try {
      const template = await withScope(cong.id, tx =>
        tx.eventTemplate.create({
          data: { name: 'Svc Template', key: `svc-tpl-${ts}`, congregationId: cong.id },
        }),
      )
      const role = await withScope(cong.id, tx =>
        tx.role.create({ data: { key: `svc-resp-role-${ts}`, name: 'Responsable', congregationId: cong.id } }),
      )

      const idMap = new EntityIdMap()
      idMap.set('programme-templates', 1, template.id)
      idMap.set('roles', 42, role.id)

      const zip = new JsZip()
      const dataDir = zip.folder('data')!
      dataDir.file(
        'programme-template-responsibles.ndjson',
        `${JSON.stringify({ id: 1, templateId: 1, roleId: 42, scope: 'service' })}\n`,
      )

      const responsibles = await importTemplateResponsibles(zip, idMap)

      expect([...responsibles]).toEqual([[template.id, { programme: null, service: role.id }]])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
        await tx.role.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// v2.17 carries each service's `order`. An older archive has none, and its rows come in no particular order (the export
// had no ORDER BY): its services come back by their id in the archive — the order they were created in, the migration's
// rule — each template and each event counting from 0 in steps of 5.
describe('the order of services on import', () => {
  let runs = 0
  async function importServices(lines: { templates: object[]; events: object[] }) {
    runs += 1
    const { importTemplateServiceParts } = await import('./import-template-items.server')
    const { importEventServiceParts } = await import('./import-event-items.server')
    const cong = await testDb.congregation.create({
      data: { name: `Services order ${ts}`, slug: `services-order-${ts}-${runs}`, active: true },
    })
    try {
      return await withScope(cong.id, async tx => {
        const template = await tx.eventTemplate.create({
          data: { name: 'Semaine', key: `services-order-${ts}-${runs}`, congregationId: cong.id },
        })
        const day = new Date('2026-11-19T17:00:00Z')
        const event = await tx.event.create({
          data: { name: 'Réunion', startDate: day, endDate: day, congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('programme-templates', 1, template.id)
        idMap.set('events', 1, event.id)

        const zip = new JsZip()
        const dataDir = zip.folder('data')!
        const ndjson = (rows: object[]) => rows.map(row => `${JSON.stringify(row)}\n`).join('')
        dataDir.file('programme-template-service-roles.ndjson', ndjson(lines.templates))
        dataDir.file('programme-service-role-assignments.ndjson', ndjson(lines.events))

        await importTemplateServiceParts(zip, tx, idMap, cong.id)
        await importEventServiceParts(zip, tx, idMap, cong.id, new Map())

        const byOrder = { orderBy: [{ order: 'asc' as const }, { id: 'asc' as const }], select: { name: true } }
        return {
          template: (await tx.templateItem.findMany(byOrder)).map(row => row.name),
          event: (await tx.item.findMany(byOrder)).map(row => row.name),
        }
      })
    } finally {
      await withScope(cong.id, async tx => {
        await tx.event.deleteMany({})
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  }

  const service = (id: number, name: string, order?: number) => ({
    template: { id, name, key: name.toLowerCase(), templateId: 1, ...(order == null ? {} : { order }) },
    event: {
      id,
      name,
      note: '',
      hasConflict: false,
      eventId: 1,
      servicePartId: null,
      assigneeId: null,
      ...(order == null ? {} : { order }),
    },
  })

  it('keeps the order a 2.17 archive carries', async () => {
    const rows = [service(1, 'Accueil', 10), service(2, 'Sono', 0), service(3, 'Estrade', 5)]

    const imported = await importServices({ templates: rows.map(r => r.template), events: rows.map(r => r.event) })

    expect(imported).toEqual({ template: ['Sono', 'Estrade', 'Accueil'], event: ['Sono', 'Estrade', 'Accueil'] })
  })

  it('restores an older archive’s services in the order they were created, whatever the file’s order', async () => {
    // Sono was updated after the others, so the table, and the export, listed it last.
    const rows = [service(2, 'Accueil'), service(3, 'Estrade'), service(1, 'Sono')]

    const imported = await importServices({ templates: rows.map(r => r.template), events: rows.map(r => r.event) })

    expect(imported).toEqual({ template: ['Sono', 'Accueil', 'Estrade'], event: ['Sono', 'Accueil', 'Estrade'] })
  })

  it('numbers an older archive’s services in steps of 5', async () => {
    const { importTemplateServiceParts } = await import('./import-template-items.server')
    const cong = await testDb.congregation.create({
      data: { name: `Services steps ${ts}`, slug: `services-steps-${ts}`, active: true },
    })
    try {
      const orders = await withScope(cong.id, async tx => {
        const template = await tx.eventTemplate.create({
          data: { name: 'Semaine', key: `services-steps-${ts}`, congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('programme-templates', 1, template.id)
        const zip = new JsZip()
        zip
          .folder('data')!
          .file(
            'programme-template-service-roles.ndjson',
            [service(9, 'Estrade'), service(4, 'Sono')].map(r => `${JSON.stringify(r.template)}\n`).join(''),
          )
        await importTemplateServiceParts(zip, tx, idMap, cong.id)
        const rows = await tx.templateItem.findMany({
          orderBy: { order: 'asc' },
          select: { name: true, order: true },
        })
        return rows.map(row => `${row.order} ${row.name}`)
      })
      expect(orders).toEqual(['0 Sono', '5 Estrade'])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// v2.18 carries each event's `origin`. An older archive has none: an event without an author and with nothing on it —
// what an empty meeting was — comes back as the job's, so it still moves with its template; any other as « import ».
describe('the origin of restored events', () => {
  it('keeps a 2.18 archive’s origin and gives an older one’s by the migration’s rule', async () => {
    const { importEvents, settleImportedEventOrigins } = await import('./import-events.server')
    const { importEventParts, importEventServiceParts } = await import('./import-event-items.server')
    const { importAttendance } = await import('./import-attendance.server')
    const cong = await testDb.congregation.create({
      data: { name: `Origins ${ts}`, slug: `origins-${ts}`, active: true },
    })
    try {
      const origins = await withScope(cong.id, async tx => {
        const author = await tx.userAccount.create({
          data: { email: `origins-${ts}@test.com`, password: 'x', congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('user-accounts', 70, author.id)
        const day = '2027-02-02T18:00:00.000Z'
        const event = (id: number, name: string, extra: object = {}) => ({
          id,
          name,
          description: '',
          startDate: day,
          endDate: day,
          templateId: null,
          createdById: null,
          createdAt: day,
          status: 'draft',
          ...extra,
        })
        const zip = new JsZip()
        const dataDir = zip.folder('data')!
        dataDir.file(
          'events.ndjson',
          [
            event(1, 'old, empty, no author'),
            event(2, 'old, an author', { createdById: 70 }),
            event(3, 'old, a part'),
            event(7, 'old, a service'),
            event(8, 'old, counts'),
            event(4, 'new, made by hand', { origin: 'manual' }),
            event(5, 'new, the job’s', { origin: 'job' }),
            event(6, 'new, unknown', { origin: 'bogus' }),
          ]
            .map(row => `${JSON.stringify(row)}\n`)
            .join(''),
        )
        dataDir.file(
          'programme-part-assignments.ndjson',
          `${JSON.stringify({
            ...{ id: 1, topic: '', note: '', hasConflict: false, name: 'Cantique', section: '', track: '' },
            ...{ order: 0, durationMin: null, eventId: 3, partId: null, assigneeId: null, assistantId: null },
          })}\n`,
        )

        dataDir.file(
          'programme-service-role-assignments.ndjson',
          `${JSON.stringify({ id: 1, note: '', hasConflict: false, name: 'Sono', eventId: 7, servicePartId: null, assigneeId: null })}\n`,
        )
        dataDir.file(
          'attendance.ndjson',
          `${JSON.stringify({ eventId: 8, inPerson: 40, inPersonById: null, inPersonAt: null, online: null, onlineById: null, onlineAt: null })}\n`,
        )

        // In runImport's order (no absences file here): the events, their counts, parts and services, then the origins.
        const withoutOrigin = await importEvents(zip, tx, idMap, cong.id)
        await importAttendance(zip, tx, idMap, cong.id)
        await importEventParts(zip, tx, idMap, cong.id, new Map())
        await importEventServiceParts(zip, tx, idMap, cong.id, new Map())
        await settleImportedEventOrigins(tx, withoutOrigin, cong.id)

        const rows = await tx.event.findMany({ select: { name: true, origin: true } })
        return Object.fromEntries(rows.map(row => [row.name, row.origin]))
      })

      expect(origins).toEqual({
        'old, empty, no author': 'job',
        'old, an author': 'import',
        'old, a part': 'import',
        'old, a service': 'import',
        'old, counts': 'import',
        'new, made by hand': 'manual',
        'new, the job’s': 'job',
        'new, unknown': 'import',
      })
    } finally {
      await withScope(cong.id, async tx => {
        await tx.event.deleteMany({})
        await tx.userAccount.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// An archive before 2.19 has no absences file: a restored day-off gets its Absence row from its author, the owner's
// record when the restored account has one, as the migration does. From 2.19 the rows come from absences.ndjson.
describe('restored absences', () => {
  it('gives each restored day-off of an older archive its Absence row, with the owner’s record', async () => {
    const { importEvents } = await import('./import-events.server')
    const cong = await testDb.congregation.create({
      data: { name: `Restored absences ${ts}`, slug: `restored-absences-${ts}`, active: true },
    })
    try {
      const rows = await withScope(cong.id, async tx => {
        // No day-off template here: a congregation has none since they were dropped.
        const member = await tx.member.create({
          data: { firstname: 'Paul', lastname: 'MARTIN', congregationId: cong.id },
        })
        const withRecord = await tx.userAccount.create({
          data: { email: `paul-restored-${ts}@test.com`, password: 'x', memberId: member.id, congregationId: cong.id },
        })
        const withoutRecord = await tx.userAccount.create({
          data: { email: `sans-restored-${ts}@test.com`, password: 'x', congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('user-accounts', 70, withRecord.id)
        idMap.set('user-accounts', 71, withoutRecord.id)
        const absence = (id: number, createdById: number) => ({
          id,
          name: 'Absence',
          description: 'Vacances',
          startDate: '2027-05-03T00:00:00.000Z',
          endDate: '2027-05-07T23:59:00.000Z',
          templateId: 9,
          createdById,
          createdAt: '2027-04-01T08:00:00.000Z',
          status: 'released',
          origin: 'manual',
        })
        const zip = new JsZip()
        const dataDir = zip.folder('data')!
        // The archive's own day-off template: what tells its day-offs apart.
        dataDir.file('programme-templates.ndjson', `${JSON.stringify({ id: 9, name: 'Absence', key: 'day-off' })}\n`)
        dataDir.file('events.ndjson', [absence(1, 70), absence(2, 71)].map(row => `${JSON.stringify(row)}\n`).join(''))

        await importEvents(zip, tx, idMap, cong.id)

        return {
          ids: { member: member.id, withRecord: withRecord.id, withoutRecord: withoutRecord.id },
          absences: await tx.absence.findMany({
            select: { note: true, memberId: true, accountId: true, startDate: true },
            orderBy: { accountId: 'asc' },
          }),
          events: await tx.event.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
        }
      })

      // An absence is its row alone: the day-off events are not restored.
      expect(rows.events).toEqual([])
      expect(rows.absences).toEqual([
        {
          note: 'Vacances',
          memberId: rows.ids.member,
          accountId: rows.ids.withRecord,
          startDate: new Date('2027-05-03T00:00:00.000Z'),
        },
        {
          note: 'Vacances',
          memberId: null,
          accountId: rows.ids.withoutRecord,
          startDate: new Date('2027-05-03T00:00:00.000Z'),
        },
      ])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.absence.deleteMany({})
        await tx.event.deleteMany({})
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.member.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

describe('restored absences from a 2.19 archive', () => {
  it('takes each absence from the absences file, once, with its person, account and event when they came', async () => {
    const { importEvents } = await import('./import-events.server')
    const { importAbsences } = await import('./import-absences.server')
    const cong = await testDb.congregation.create({
      data: { name: `Absences file ${ts}`, slug: `absences-file-${ts}`, active: true },
    })
    try {
      const rows = await withScope(cong.id, async tx => {
        // No day-off template here: a congregation has none since they were dropped.
        const member = await tx.member.create({
          data: { firstname: 'Paul', lastname: 'MARTIN', congregationId: cong.id },
        })
        const withRecord = await tx.userAccount.create({
          data: { email: `paul-file-${ts}@test.com`, password: 'x', memberId: member.id, congregationId: cong.id },
        })
        const withoutRecord = await tx.userAccount.create({
          data: { email: `sans-file-${ts}@test.com`, password: 'x', congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('members', 50, member.id)
        idMap.set('user-accounts', 70, withRecord.id)
        idMap.set('user-accounts', 71, withoutRecord.id)
        const when = { startDate: '2027-05-03T00:00:00.000Z', endDate: '2027-05-07T23:59:00.000Z' }
        const declared = '2027-04-01T08:00:00.000Z'
        const event = {
          ...{ id: 1, name: 'Absence', description: '', ...when, templateId: 9, createdById: 70 },
          ...{ createdAt: declared, status: 'released', origin: 'manual' },
        }
        const absence = (id: number, owner: object) => ({ id, ...when, note: '', createdAt: declared, ...owner })
        const zip = new JsZip()
        const dataDir = zip.folder('data')!
        dataDir.file('programme-templates.ndjson', `${JSON.stringify({ id: 9, name: 'Absence', key: 'day-off' })}\n`)
        // The second day-off has no Absence row behind it (a version before the absences table wrote it): its absence
        // comes back from the event.
        dataDir.file('events.ndjson', `${JSON.stringify(event)}\n${JSON.stringify({ ...event, id: 2 })}\n`)
        dataDir.file(
          'absences.ndjson',
          [
            // Its day-off came too: written once, not again from the event.
            absence(1, { memberId: 50, accountId: 70, legacyEventId: 1, note: 'du fichier' }),
            // Its account and event did not come (skipped by this restore, or an earlier one): the record keeps it.
            absence(2, { memberId: 50, accountId: null, legacyEventId: null }),
            absence(3, { memberId: null, accountId: 71, legacyEventId: null }),
            // Nobody it could belong to came with the archive.
            absence(4, { memberId: 51, accountId: 72, legacyEventId: null }),
          ]
            .map(row => `${JSON.stringify(row)}\n`)
            .join(''),
        )

        // In runImport's order.
        await importEvents(zip, tx, idMap, cong.id)
        await importAbsences(zip, tx, idMap, cong.id)

        const events = await tx.event.count()
        const absences = await tx.absence.findMany({
          select: { note: true, memberId: true, accountId: true, createdAt: true },
          orderBy: { id: 'asc' },
        })
        return {
          member: member.id,
          withRecord: withRecord.id,
          withoutRecord: withoutRecord.id,
          events,
          absences,
        }
      })

      // No day-off event comes back; neither row names one.
      expect(rows.events).toBe(0)
      expect(rows.absences).toEqual([
        // Rebuilt from its uncovered day-off, written first, while the events are read.
        {
          note: '',
          memberId: rows.member,
          accountId: rows.withRecord,
          createdAt: new Date('2027-04-01T08:00:00.000Z'),
        },
        // From the file, its covered day-off not rebuilt beside it.
        {
          note: 'du fichier',
          memberId: rows.member,
          accountId: rows.withRecord,
          createdAt: new Date('2027-04-01T08:00:00.000Z'),
        },
        { note: '', memberId: rows.member, accountId: null, createdAt: new Date('2027-04-01T08:00:00.000Z') },
        { note: '', memberId: null, accountId: rows.withoutRecord, createdAt: new Date('2027-04-01T08:00:00.000Z') },
      ])
    } finally {
      await withScope(cong.id, async tx => {
        await tx.absence.deleteMany({})
        await tx.event.deleteMany({})
        await tx.templateItem.deleteMany({})
        await tx.scheduleTemplate.deleteMany({})
        await tx.eventTemplate.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.member.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// A restore can link an existing account to a record from the archive. Its absences are the person's: their rows move
// to that record, as when an account is linked by hand, so conflicts keep following them.
describe('an existing account linked to a record by a restore', () => {
  it('moves the account’s absences to the record the archive gives it', async () => {
    const { importUserAccounts } = await import('./import-user-accounts.server')
    const cong = await testDb.congregation.create({
      data: { name: `Relinked ${ts}`, slug: `relinked-${ts}`, active: true },
    })
    try {
      const result = await withScope(cong.id, async tx => {
        const account = await tx.userAccount.create({
          data: { email: `relinked-${ts}@test.com`, password: 'x', congregationId: cong.id },
        })
        // Declared before the restore, from an account without a record.
        await tx.absence.create({
          data: { startDate: new Date(), endDate: new Date(), accountId: account.id, congregationId: cong.id },
        })
        const member = await tx.member.create({
          data: { firstname: 'Paul', lastname: 'MARTIN', congregationId: cong.id },
        })
        const idMap = new EntityIdMap()
        idMap.set('members', 5, member.id)
        const zip = new JsZip()
        zip.folder('data')!.file(
          'user-accounts.ndjson',
          `${JSON.stringify({
            id: 50,
            email: `relinked-${ts}@test.com`,
            firstname: null,
            lastname: null,
            active: true,
            memberId: 5,
            emailVerifiedAt: null,
            anonymizedAt: null,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          })}\n`,
        )

        await importUserAccounts(zip, tx, idMap, cong.id)

        const absence = await tx.absence.findFirstOrThrow({
          where: { accountId: account.id },
          select: { memberId: true },
        })
        return { memberId: absence.memberId, expected: member.id }
      })

      expect(result.memberId).toBe(result.expected)
    } finally {
      await withScope(cong.id, async tx => {
        await tx.absence.deleteMany({})
        await tx.userAccount.deleteMany({})
        await tx.member.deleteMany({})
      })
      await testDb.congregation.delete({ where: { id: cong.id } })
    }
  })
})

// A template's ids in the archive (plan 9c): from 2.38 the template parts, duties, rooms and allowed roles, the
// events' parts and duties and a repetition's assignees are keyed by the template item's id; 2.37 and older keep the old
// rows' ids. The same archive, in either shape, restores the same template and the same meetings.
describe('a template archive keyed by template items (2.38)', () => {
  /**
   * Its own source congregation, with a programme template in a schedule template room, a duties template, roles and
   * their allowed roles: the other tests of this file empty the shared source's templates as they go.
   */
  async function templateSource(): Promise<number> {
    const cong = await testDb.congregation.create({
      data: { name: `Ids source ${ts}`, slug: `ids-source-${ts}`, active: true },
    })
    await withScope(cong.id, async tx => {
      const elder = await tx.role.create({ data: { key: `ids-elder-${ts}`, name: 'Ancien', congregationId: cong.id } })
      const template = await tx.eventTemplate.create({
        data: { name: 'Ids', key: `ids-${ts}`, attendanceKind: 'weekend', congregationId: cong.id },
      })
      const schedule = await tx.scheduleTemplate.create({
        data: { name: 'Programme', kind: 'programme', congregationId: cong.id },
      })
      const room = await tx.scheduleTemplateRoom.create({
        data: { name: 'Annexe', scheduleTemplateId: schedule.id, order: 1, congregationId: cong.id },
      })
      // The 2.37 rows as a previous image wrote them: the mirror triggers copy them into the items, which keep their ids
      // (legacyPartId, legacyServiceId) for the old archive shape below.
      const [part] = await tx.$queryRawUnsafe<{ id: number }[]>(
        `INSERT INTO "TemplatePart" ("name", "section", "order", "templateId", "scheduleTemplateId", "congregationId")
         VALUES ('Discours', 'Joyaux', 1, $1, $2, $3) RETURNING "id"`,
        template.id,
        schedule.id,
        cong.id,
      )
      await tx.$executeRawUnsafe(
        `INSERT INTO "TemplatePartAllowedRole" ("partId", "roleId", "asKind", "congregationId") VALUES ($1, $2, 'speaker', $3)`,
        part.id,
        elder.id,
        cong.id,
      )
      await tx.$executeRawUnsafe(
        `INSERT INTO "TemplatePartRoom" ("templatePartId", "roomId", "congregationId") VALUES ($1, $2, $3)`,
        part.id,
        room.id,
        cong.id,
      )
      const [service] = await tx.$queryRawUnsafe<{ id: number }[]>(
        `INSERT INTO "TemplateServicePart" ("name", "key", "order", "templateId", "congregationId")
         VALUES ('Sono', $1, 2, $2, $3) RETURNING "id"`,
        `sono-${ts}`,
        template.id,
        cong.id,
      )
      await tx.$executeRawUnsafe(
        `INSERT INTO "TemplateServicePartAllowedRole" ("servicePartId", "roleId", "congregationId") VALUES ($1, $2, $3)`,
        service.id,
        elder.id,
        cong.id,
      )
    })
    return cong.id
  }

  /** A 2.38 archive turned back into the 2.37 shape, its template ids the old rows' (what an older version wrote). */
  async function toOldShape(buffer: Buffer, fromId: number): Promise<Buffer> {
    const zip = await JsZip.loadAsync(buffer)
    const items = await testDb.$queryRawUnsafe<
      { id: number; legacyPartId: number | null; legacyServiceId: number | null }[]
    >(`SELECT "id", "legacyPartId", "legacyServiceId" FROM "TemplateItem" WHERE "congregationId" = $1`, fromId)
    const partOf = new Map(items.flatMap(i => (i.legacyPartId == null ? [] : [[i.id, i.legacyPartId]])))
    const serviceOf = new Map(items.flatMap(i => (i.legacyServiceId == null ? [] : [[i.id, i.legacyServiceId]])))
    const rewrite = async (name: string, field: string, from: Map<number, number>) => {
      const file = zip.file(`data/${name}.ndjson`)
      if (file == null) return
      const lines = (await file.async('string')).split('\n').filter(line => line !== '')
      const out = lines.map(line => {
        const row = JSON.parse(line) as Record<string, unknown>
        const legacy = from.get(row[field] as number)
        if (legacy != null) row[field] = legacy
        return JSON.stringify(row)
      })
      zip.file(`data/${name}.ndjson`, `${out.join('\n')}\n`)
    }
    await rewrite('programme-template-parts', 'id', partOf)
    await rewrite('programme-template-part-rooms', 'templatePartId', partOf)
    await rewrite('programme-template-part-allowed-roles', 'partId', partOf)
    await rewrite('programme-part-assignments', 'partId', partOf)
    await rewrite('programme-template-service-roles', 'id', serviceOf)
    await rewrite('programme-template-service-role-allowed-roles', 'servicePartId', serviceOf)
    await rewrite('programme-service-role-assignments', 'servicePartId', serviceOf)
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as ManifestJson
    zip.file('manifest.json', JSON.stringify({ ...manifest, version: '2.37' }))
    return zip.generateAsync({ type: 'nodebuffer' })
  }

  /** The template side and the meetings' parts and duties, by their names and places, not their ids. */
  function shapeOf(congregationId: number): Promise<string[]> {
    return withScope(congregationId, async tx => {
      const templates = new Map(
        (await tx.eventTemplate.findMany({ where: { congregationId }, select: { id: true, key: true } })).map(t => [
          t.id,
          t.key,
        ]),
      )
      const roles = new Map(
        (await tx.role.findMany({ where: { congregationId }, select: { id: true, key: true } })).map(r => [
          r.id,
          r.key,
        ]),
      )
      const items = await tx.templateItem.findMany({
        where: { congregationId },
        select: {
          name: true,
          section: true,
          order: true,
          key: true,
          scheduleTemplate: { select: { kind: true, eventKinds: { select: { eventKindId: true } } } },
          allowedRoles: { select: { roleId: true, slot: true } },
          rooms: { select: { room: { select: { name: true, key: true } } } },
        },
      })
      const templateRows = items.map(item =>
        JSON.stringify({
          name: item.name,
          section: item.section,
          order: item.order,
          key: item.key,
          template: templates.get(item.scheduleTemplate?.eventKinds[0]?.eventKindId ?? -1) ?? null,
          kind: item.scheduleTemplate?.kind ?? null,
          roles: item.allowedRoles.map(role => `${role.slot}:${roles.get(role.roleId)}`).sort(),
          rooms: item.rooms.map(row => row.room.key ?? row.room.name).sort(),
        }),
      )
      const meetings = await tx.item.findMany({
        where: { congregationId },
        select: {
          name: true,
          order: true,
          event: { select: { startDate: true } },
          templateItem: { select: { name: true, order: true } },
        },
      })
      const meetingRows = meetings.map(item =>
        JSON.stringify({
          name: item.name,
          order: item.order,
          day: item.event.startDate.toISOString(),
          of: item.templateItem ? `${item.templateItem.name} ${item.templateItem.order}` : null,
        }),
      )
      return [...templateRows.sort(), ...meetingRows.sort()]
    })
  }

  it('restores a 2.38 archive and its 2.37 rewrite to the same template and meetings', async () => {
    // Accounts' e-mails are unique across the instance, so the two targets get none (nothing here is about them).
    const fromId = await templateSource()
    const { buffer: full } = await exportToZip(fromId)
    const zip = await JsZip.loadAsync(full)
    zip.remove('data/user-accounts.ndjson')
    zip.remove('data/user-role-assignments.ndjson')
    const buffer = await zip.generateAsync({ type: 'nodebuffer' })
    const oldBuffer = await toOldShape(buffer, fromId)
    const targets = await Promise.all(
      ['new', 'old'].map(name =>
        testDb.congregation.create({ data: { name: `Ids ${name} ${ts}`, slug: `ids-${name}-${ts}`, active: true } }),
      ),
    )
    const [newId, oldId] = targets.map(target => target.id)
    try {
      await importFromZip(buffer, newId)
      await importFromZip(oldBuffer, oldId)
      const shape = await shapeOf(newId)
      expect(shape.length).toBeGreaterThan(0)
      expect(await shapeOf(oldId)).toEqual(shape)
      expect(shape.join('\n')).toContain('"section":"Joyaux"')
    } finally {
      // Best effort: a restored congregation holds rows a plain delete cannot order (its board, its accounts), and its name
      // is unique to this run, so a leftover one stays out of the way. A failure here must not hide the assertions.
      await flushPendingAuditWrites()
      for (const id of [newId, oldId]) {
        await testDb.auditLog.deleteMany({ where: { congregationId: id } }).catch(() => undefined)
        await testDb.congregation.delete({ where: { id } }).catch(() => undefined)
      }
    }
  })
})

describe('the untouched mark and the schedules of a 2.39 archive', () => {
  /**
   * A job meeting holding only the schedule the job gave it (system content: no mark), a job meeting a person changed
   * since (the mark set by hand, its content gone), and a manual meeting holding a draft schedule a person added.
   */
  async function markSource(): Promise<{ congregationId: number }> {
    const suffix = `${ts}-${Math.random().toString(36).slice(2, 8)}`
    const cong = await testDb.congregation.create({
      data: { name: `Mark source ${suffix}`, slug: `mark-source-${suffix}`, active: true },
    })
    const day = new Date('2026-11-19T18:00:00.000Z')
    const end = new Date('2026-11-19T19:45:00.000Z')
    await withScope(cong.id, async tx => {
      const job = await tx.event.create({
        data: { name: 'Job meeting', startDate: day, endDate: end, origin: 'job', congregationId: cong.id },
      })
      await asSystemContent(tx, () =>
        tx.schedule.create({
          data: {
            eventId: job.id,
            key: 'programme',
            kind: 'programme',
            status: 'published',
            congregationId: cong.id,
          },
        }),
      )
      const changed = await tx.event.create({
        data: {
          name: 'Changed meeting',
          startDate: new Date('2026-11-26T18:00:00.000Z'),
          endDate: new Date('2026-11-26T19:45:00.000Z'),
          origin: 'job',
          congregationId: cong.id,
        },
      })
      await tx.event.update({
        where: { id: changed.id },
        data: { contentChangedAt: new Date('2026-11-02T09:00:00.000Z') },
      })
      const manual = await tx.event.create({
        data: {
          name: 'Manual meeting',
          startDate: new Date('2026-12-03T18:00:00.000Z'),
          endDate: new Date('2026-12-03T19:45:00.000Z'),
          origin: 'manual',
          congregationId: cong.id,
        },
      })
      await tx.schedule.create({
        data: { eventId: manual.id, key: 'programme', kind: 'programme', congregationId: cong.id },
      })
    })
    return { congregationId: cong.id }
  }

  /** A restored congregation's events by name, with their schedules' statuses and their marks. */
  function restoredOf(congregationId: number) {
    return withScope(congregationId, async tx => {
      const events = await tx.event.findMany({
        where: { congregationId },
        select: {
          name: true,
          origin: true,
          changedOnce: true,
          contentChangedAt: true,
          schedules: { select: { kind: true, status: true } },
        },
      })
      return new Map(events.map(event => [event.name, event]))
    })
  }

  /** A 2.39 archive turned back into the 2.38 shape: events carry their status, and no mark. */
  async function toV238(buffer: Buffer): Promise<Buffer> {
    const zip = await JsZip.loadAsync(buffer)
    const statusByName: Record<string, string> = {
      'Job meeting': 'released',
      'Changed meeting': 'draft',
      'Manual meeting': 'released',
    }
    const file = zip.file('data/events.ndjson')!
    const lines = (await file.async('string')).split('\n').filter(line => line !== '')
    const names = new Map<number, string>()
    const out = lines.map(line => {
      const row = JSON.parse(line) as Record<string, unknown>
      names.set(row.id as number, row.name as string)
      delete row.contentChangedAt
      return JSON.stringify({ ...row, status: statusByName[row.name as string] })
    })
    zip.file('data/events.ndjson', `${out.join('\n')}\n`)
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as ManifestJson
    zip.file('manifest.json', JSON.stringify({ ...manifest, version: '2.38' }))
    return zip.generateAsync({ type: 'nodebuffer' })
  }

  async function restoreOf(buildArchive: (buffer: Buffer, fromId: number) => Promise<Buffer>) {
    const { congregationId: fromId } = await markSource()
    const { buffer: full } = await exportToZip(fromId)
    const zip = await JsZip.loadAsync(full)
    zip.remove('data/user-accounts.ndjson')
    zip.remove('data/user-role-assignments.ndjson')
    const archive = await buildArchive(await zip.generateAsync({ type: 'nodebuffer' }), fromId)
    const target = await testDb.congregation.create({
      data: { name: `Mark target ${ts}`, slug: `mark-target-${ts}-${Math.random()}`, active: true },
    })
    try {
      await importFromZip(archive, target.id)
      return await restoredOf(target.id)
    } finally {
      await flushPendingAuditWrites()
      await testDb.auditLog.deleteMany({ where: { congregationId: target.id } }).catch(() => undefined)
      await testDb.congregation.delete({ where: { id: target.id } }).catch(() => undefined)
      await testDb.auditLog.deleteMany({ where: { congregationId: fromId } }).catch(() => undefined)
      await testDb.congregation.delete({ where: { id: fromId } }).catch(() => undefined)
    }
  }

  it('exports no event status, and each event its mark', async () => {
    const { congregationId } = await markSource()
    const { zip } = await exportToZip(congregationId)
    const rows = (await zip.file('data/events.ndjson')!.async('string')).split('\n').filter(line => line !== '')
    for (const row of rows) {
      const event = JSON.parse(row) as Record<string, unknown>
      expect(event).not.toHaveProperty('status')
      expect(event).toHaveProperty('contentChangedAt')
    }
    await testDb.congregation.delete({ where: { id: congregationId } }).catch(() => undefined)
  })

  it('restores a schedule’s own status and each event’s mark from a 2.39 archive', async () => {
    const restored = await restoreOf(async buffer => buffer)
    const job = restored.get('Job meeting')!
    // Its schedule was given by the job: no mark, so it is still the job's untouched meeting.
    expect(job.contentChangedAt).toBeNull()
    expect(job.schedules).toEqual([{ kind: 'programme', status: 'published' }])
    // A person changed it, and it holds nothing now: the archived mark comes back as it was.
    expect(restored.get('Changed meeting')!.contentChangedAt).toEqual(new Date('2026-11-02T09:00:00.000Z'))
    expect(restored.get('Changed meeting')!.schedules).toEqual([])
    // A manual meeting holding a draft schedule a person added is marked: the content came back with its mark.
    expect(restored.get('Manual meeting')!.contentChangedAt).not.toBeNull()
    expect(restored.get('Manual meeting')!.schedules).toEqual([{ kind: 'programme', status: 'draft' }])
  })

  it('restores a 2.38 archive as before: the content marks the events it holds, and nothing else', async () => {
    const restored = await restoreOf(toV238)
    // Holding a schedule, the restored job meeting is marked by the writes that gave it back (prepared), as it was.
    expect(restored.get('Job meeting')!.contentChangedAt).not.toBeNull()
    expect(restored.get('Job meeting')!.schedules).toEqual([{ kind: 'programme', status: 'published' }])
    // Holding nothing, the archive's mark is not read: it comes back unmarked.
    expect(restored.get('Changed meeting')!.contentChangedAt).toBeNull()
    // A schedule the archive carries keeps its own status, whatever its event's archived status says.
    expect(restored.get('Manual meeting')!.schedules).toEqual([{ kind: 'programme', status: 'draft' }])
  })
})
