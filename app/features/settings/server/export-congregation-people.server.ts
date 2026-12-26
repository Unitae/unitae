import type { TransactionClient } from '~/shared/infra/db.server'
import type { ExportStep } from './export-steps.type'

export function congregationPeopleSteps(db: TransactionClient, congregationId: number): ExportStep[] {
  return [
    {
      name: 'congregation',
      export: async () => {
        const c = await db.congregation.findUniqueOrThrow({
          where: { id: congregationId },
          select: {
            name: true,
            slug: true,
            domain: true,
            displayName: true,
            emailFromName: true,
            emailFromAddress: true,
            baseUrl: true,
            locale: true,
            timezone: true,
          },
        })
        return [c]
      },
    },
    {
      name: 'settings',
      export: () =>
        db.setting.findMany({
          select: { key: true, value: true },
        }),
    },
    {
      name: 'roles',
      export: () =>
        db.role.findMany({
          select: {
            id: true,
            key: true,
            name: true,
            description: true,
            isBuiltIn: true,
            // Organigram. `parentRoleId` is a *source* id — the importer translates it through
            // the id map in a second pass, because target ids are assigned on insert.
            parentRoleId: true,
            showInOrganigram: true,
            organigramOrder: true,
            organigramNote: true,
            isSinglePerson: true,
          },
        }),
    },
    {
      name: 'role-permissions',
      export: async () => {
        const grants = await db.rolePermission.findMany({
          select: {
            roleId: true,
            permission: { select: { key: true } },
          },
        })
        return grants.map(g => ({ roleId: g.roleId, permissionKey: g.permission.key }))
      },
    },
    {
      name: 'members',
      export: () =>
        db.member.findMany({
          select: {
            id: true,
            firstname: true,
            lastname: true,
            isPublisher: true,
            isMale: true,
            phone: true,
            address: true,
            email: true,
            birthDate: true,
            baptismDate: true,
            isHelder: true,
            isServant: true,
            isAnointed: true,
            dpaCardUpToDate: true,
            survivalBackpackReady: true,
            leftAt: true,
            inactiveAt: true,
            anonymizedAt: true,
            arrivedAt: true,
            publisherSince: true,
            lastPastoralVisitAt: true,
            publisherGroupId: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
    },
    {
      name: 'user-accounts',
      export: () =>
        db.userAccount.findMany({
          select: {
            id: true,
            memberId: true,
            firstname: true,
            lastname: true,
            email: true,
            active: true,
            emailVerifiedAt: true,
            platformAdmin: true,
            anonymizedAt: true,
            locale: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
    },
    {
      name: 'user-role-assignments',
      export: () =>
        db.userRoleAssignment.findMany({
          // `kind` decides who leads a service. Dropping it on restore would quietly demote
          // every responsable to a plain member — a change in who may do what.
          select: { userId: true, roleId: true, kind: true },
        }),
    },
    {
      name: 'member-role-assignments',
      export: () =>
        db.memberRoleAssignment.findMany({
          // Since 2.12 the record also holds the roles given by hand, with their seat.
          select: { memberId: true, roleId: true, kind: true },
        }),
    },
    // No `congregation-user-permissions` entry: the direct user→permission edge
    // was dropped in #149. Everything it carried now travels as `roles`,
    // `role-permissions` and `user-role-assignments` above. The importer still
    // reads the old file so archives taken before that keep restoring.
    {
      name: 'publisher-groups',
      export: () =>
        db.publisherGroup.findMany({
          select: {
            id: true,
            name: true,
            adress: true,
            responsibleId: true,
            deputyId: true,
          },
        }),
    },
    {
      name: 'publisher-activities',
      export: () =>
        db.publisherActivity.findMany({
          select: {
            id: true,
            month: true,
            year: true,
            publisherId: true,
            hours: true,
            studies: true,
            type: true,
            isPublisher: true,
            notes: true,
            creditHours: true,
          },
        }),
    },
    {
      name: 'pioneer-enrolments',
      export: () =>
        db.pioneerEnrolment.findMany({
          select: {
            id: true,
            memberId: true,
            type: true,
            startMonth: true,
            startYear: true,
            endMonth: true,
            endYear: true,
            monthlyGoal: true,
          },
        }),
    },
    {
      name: 'emergency-contacts',
      export: () =>
        db.emergencyContact.findMany({
          select: {
            id: true,
            memberId: true,
            name: true,
            relationship: true,
            phone: true,
          },
        }),
    },
    {
      name: 'pioneer-goals',
      // Congregation-scoped, no cross-entity references: the natural key is
      // (serviceYear, type, congregationId). Ids are not exported — the importer
      // upserts on that key (congregationId comes from the import scope).
      export: () =>
        db.pioneerGoal.findMany({
          select: {
            serviceYear: true,
            type: true,
            monthlyHours: true,
          },
        }),
    },
    {
      // The PDF of each congregation's latest list stays out of the archive: it is a copy of what they sent.
      name: 'speaker-congregations',
      export: () =>
        db.speakerCongregation.findMany({
          select: {
            id: true,
            name: true,
            responsibleName: true,
            responsiblePhone: true,
            responsibleEmail: true,
            coordinatorName: true,
            coordinatorPhone: true,
            coordinatorEmail: true,
            listDate: true,
            notes: true,
            ourListSentAt: true,
            ourListSentManually: true,
            ourListSentDigest: true,
          },
        }),
    },
    {
      // Deleted speakers go too, nameless: imported programmes then still read « Orateur extérieur · <assemblée> ».
      name: 'external-speakers',
      export: () =>
        db.externalSpeaker.findMany({
          select: {
            id: true,
            name: true,
            congregationName: true,
            speakerCongregationId: true,
            phone: true,
            phone2: true,
            email: true,
            email2: true,
            notes: true,
            talks: true,
            archivedAt: true,
            anonymizedAt: true,
          },
        }),
    },
    {
      // « Notre liste »: what of each brother goes on the list we send, keyed to his record.
      name: 'our-speakers',
      export: () =>
        db.ourSpeaker.findMany({
          select: {
            memberId: true,
            onList: true,
            talks: true,
            phoneMode: true,
            phoneCustom: true,
            phone2: true,
            emailMode: true,
            emailCustom: true,
            email2: true,
            note: true,
          },
        }),
    },
  ]
}
