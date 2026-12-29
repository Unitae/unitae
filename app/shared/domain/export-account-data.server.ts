import type { TransactionClient } from '~/shared/infra/db.server'

export interface UserDataExport {
  exportDate: string
  exportVersion: string
  user: Record<string, unknown>
  permissions: Record<string, unknown>[]
  publisherActivities: Record<string, unknown>[]
  attributions: Record<string, unknown>[]
  publisherGroup: Record<string, unknown> | null
  eventsCreated: Record<string, unknown>[]
  absences: Record<string, unknown>[]
  boardDocumentsViewed: Record<string, unknown>[]
  boardDocumentVersionUploads: Record<string, unknown>[]
  consentRecords: Record<string, unknown>[]
}

/**
 * Exporte toutes les donnees personnelles d'un utilisateur au format JSON.
 * Couvre les Articles 15 (droit d'acces) et 20 (portabilite) du RGPD.
 *
 * `userId` is a UserAccount id. Member-bound data (publisher activities,
 * attributions, group membership) is read via the linked Member when present.
 */
export async function exportAccountData(
  db: TransactionClient,
  userId: number,
  congregationId: number,
): Promise<UserDataExport> {
  const account = await db.userAccount.findUnique({
    where: { id_congregationId: { id: userId, congregationId } },
    select: {
      id: true,
      firstname: true,
      lastname: true,
      email: true,
      active: true,
      platformAdmin: true,
      anonymizedAt: true,
      locale: true,
      memberId: true,
      member: {
        select: {
          id: true,
          firstname: true,
          lastname: true,
          phone: true,
          address: true,
          isMale: true,
          birthDate: true,
          baptismDate: true,
          isPublisher: true,
          // Pioneer service, month by month (it replaced the old Member.type).
          pioneerEnrolments: {
            select: { type: true, startMonth: true, startYear: true, endMonth: true, endYear: true, monthlyGoal: true },
            orderBy: [{ startYear: 'asc' }, { startMonth: 'asc' }],
          },
          isHelder: true,
          isServant: true,
          isAnointed: true,
          publisherGroupId: true,
          leftAt: true,
          inactiveAt: true,
          anonymizedAt: true,
          arrivedAt: true,
          publisherSince: true,
          lastPastoralVisitAt: true,
        },
      },
    },
  })

  if (!account) {
    throw new Error(`Utilisateur introuvable : ${userId}`)
  }

  const memberId = account.memberId

  // One query at a time: the transaction client runs one query at a time.
  const [permissions, events, absences, documentsViewed, documentVersionUploads, consentRecords] = [
    // Permissions reach an account through the roles it holds, or the roles its
    // linked Member holds. The export reports what was granted, so `admin` is
    // listed as itself rather than expanded into the full enum.
    await db.rolePermission.findMany({
      where: {
        role: {
          OR: [
            { members: { some: { userId } } },
            { memberAssignments: { some: { member: { account: { id: userId } } } } },
          ],
        },
      },
      select: { permission: { select: { key: true } } },
    }),
    await db.event.findMany({
      where: { createdById: userId },
      select: {
        name: true,
        description: true,
        startDate: true,
        endDate: true,
        template: { select: { name: true, key: true } },
        createdAt: true,
      },
      orderBy: { startDate: 'desc' },
    }),
    // The person's absences: by their record when the account has one — including those declared from a login since
    // deleted, which stay on the record — by the account otherwise (the rule the absence lists follow).
    await db.absence.findMany({
      where: memberId != null ? { congregationId, memberId } : { congregationId, accountId: userId, memberId: null },
      select: { startDate: true, endDate: true, note: true, createdAt: true },
      orderBy: { startDate: 'desc' },
    }),
    // When each read happened, where it is known: reads recorded before dates were kept carry none.
    await db.boardDocumentView
      .findMany({
        where: { userId },
        select: { viewedAt: true, document: { select: { title: true, type: true, createdAt: true } } },
        orderBy: { document: { createdAt: 'desc' } },
      })
      .then(views => views.map(view => ({ ...view.document, viewedAt: view.viewedAt }))),
    await db.boardDocumentVersion.findMany({
      where: { uploadedById: userId },
      select: {
        documentId: true,
        versionNumber: true,
        createdAt: true,
        document: { select: { title: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    await db.consentRecord.findMany({
      where: { userId },
      select: {
        purpose: true,
        consentedAt: true,
        withdrawnAt: true,
        consentVersion: true,
      },
      orderBy: { consentedAt: 'desc' },
    }),
  ]

  const [activities, attributions, group] = memberId
    ? [
        await db.publisherActivity.findMany({
          where: { publisherId: memberId },
          select: {
            month: true,
            year: true,
            hours: true,
            studies: true,
            type: true,
            isPublisher: true,
            notes: true,
          },
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
        }),
        await db.attribution.findMany({
          where: { publisherId: memberId },
          select: {
            territory: { select: { number: true, kind: { select: { key: true, name: true } } } },
            type: true,
            startDate: true,
            endDate: true,
            lateDate: true,
            notes: true,
          },
          orderBy: { startDate: 'desc' },
        }),
        await db.publisherGroup.findFirst({
          where: {
            OR: [{ members: { some: { id: memberId } } }, { responsibleId: memberId }, { deputyId: memberId }],
          },
          select: {
            name: true,
            adress: true,
            responsibleId: true,
            deputyId: true,
          },
        }),
      ]
    : [[], [], null]

  return {
    exportDate: new Date().toISOString(),
    exportVersion: '2.1',
    user: account,
    permissions: [...new Set(permissions.map(p => p.permission.key))].map(key => ({ key })),
    publisherActivities: activities,
    attributions: attributions.map(a => ({
      // The type by the name its congregation gave it, else by its key, as every download had it before.
      territory: { number: a.territory.number, type: a.territory.kind.name ?? a.territory.kind.key },
      type: a.type,
      startDate: a.startDate,
      endDate: a.endDate,
      lateDate: a.lateDate,
      notes: a.notes,
    })),
    publisherGroup: group,
    eventsCreated: events,
    absences,
    boardDocumentsViewed: documentsViewed,
    boardDocumentVersionUploads: documentVersionUploads.map(v => ({
      documentTitle: v.document.title,
      versionNumber: v.versionNumber,
      createdAt: v.createdAt,
    })),
    consentRecords,
  }
}

/**
 * The export as a download: a JSON file named after the account. Used by the person's own « Mon compte » and by
 * the administrators' user page.
 */
export function accountDataDownload(data: UserDataExport, accountId: number): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="unitae-account-${accountId}.json"`,
    },
  })
}
