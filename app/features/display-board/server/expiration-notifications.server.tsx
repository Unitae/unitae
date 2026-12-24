import { notify } from '~/features/notifications/index.server'
import { unscopedDb, withScope } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'

const EXPIRING_TYPE = 'board.document.expiring'
const WINDOW_MS = 48 * 60 * 60 * 1000
// The announcement is an instant notice, so the bell is the only record of it: a document is looked for in the bells
// written this far back. A document announced in the window has been in it for at most the window's length.
const ANNOUNCED_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000

/**
 * Checks all documents whose visibility expires within the next 48 hours and notifies display board validators through
 * the notification pipeline. The cron runs daily, so a document stays in the window for two runs: it is announced once,
 * by the first run that finds it, and a run skips any document already in a validator's bell (`announcedDocuments`).
 */
export async function checkExpiringDocuments(now: Date = new Date()): Promise<{
  congregationsNotified: number
  documentsFound: number
}> {
  const in48h = new Date(now.getTime() + WINDOW_MS)

  const expiringDocuments = await unscopedDb.boardDocument.findMany({
    where: {
      visibleUntil: {
        gte: now,
        lte: in48h,
      },
    },
    select: {
      id: true,
      title: true,
      congregationId: true,
    },
  })

  if (expiringDocuments.length === 0) {
    return { congregationsNotified: 0, documentsFound: 0 }
  }

  const announced = await announcedDocuments(now)
  const byCongregation = new Map<number, { id: number; title: string }[]>()
  for (const doc of expiringDocuments) {
    if (announced.has(`${doc.congregationId}:${doc.id}`)) continue

    const existing = byCongregation.get(doc.congregationId)
    if (existing) {
      existing.push({ id: doc.id, title: doc.title })
    } else {
      byCongregation.set(doc.congregationId, [{ id: doc.id, title: doc.title }])
    }
  }

  let congregationsNotified = 0

  for (const [congregationId, documents] of byCongregation) {
    try {
      await withScope(congregationId, db =>
        notify(db, {
          type: EXPIRING_TYPE,
          entityType: 'Congregation',
          entityId: congregationId,
          congregationId,
          payload: { documents },
        }),
      )
      congregationsNotified++
    } catch (error) {
      logger.error('Failed to process expiration notifications for congregation', { congregationId, error })
    }
  }

  return { congregationsNotified, documentsFound: expiringDocuments.length }
}

/** `congregationId:documentId` of the documents already in a validator's bell as expiring, in the lookback. */
async function announcedDocuments(now: Date): Promise<Set<string>> {
  const rows = await unscopedDb.inboxNotification.findMany({
    where: {
      type: EXPIRING_TYPE,
      createdAt: { gte: new Date(now.getTime() - ANNOUNCED_LOOKBACK_MS) },
    },
    select: { congregationId: true, payloads: true },
  })
  const announced = new Set<string>()
  for (const row of rows) {
    const payloads: unknown[] = Array.isArray(row.payloads) ? row.payloads : [row.payloads]
    for (const payload of payloads) {
      for (const id of documentIdsOf(payload)) announced.add(`${row.congregationId}:${id}`)
    }
  }
  return announced
}

/** The ids in one stored notice payload (`{ documents: [{ id, title }] }`); none when it has another shape. */
function documentIdsOf(payload: unknown): number[] {
  if (
    typeof payload !== 'object' ||
    payload == null ||
    !('documents' in payload) ||
    !Array.isArray(payload.documents)
  ) {
    return []
  }
  return payload.documents.flatMap((document: unknown) =>
    typeof document === 'object' && document != null && 'id' in document && typeof document.id === 'number'
      ? [document.id]
      : [],
  )
}
