import { memberAggregate } from '~/features/publishers/index.server'
import { removeOurSpeakerEntry } from '~/features/speakers/index.server'
import { AuditAction, audit } from '~/shared/domain/audit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import type { MemberId } from '~/shared/types/branded'

const logger = createLogger('anonymize-retention')

/**
 * Returns the ids of Members whose `leftAt` is older than `retentionMonths`
 * ago AND have not yet been anonymized. Callers must have already opened
 * a `withScope` transaction on the target congregation.
 */
export async function findRetentionCandidates(
  db: TransactionClient,
  congregationId: number,
  retentionMonths: number,
  now: Date,
): Promise<number[]> {
  const cutoff = new Date(now.getTime())
  // UTC math avoids DST drift — a September→March window would otherwise
  // slide by an hour depending on the runner's TZ.
  cutoff.setUTCMonth(cutoff.getUTCMonth() - retentionMonths)

  const rows = await db.member.findMany({
    where: {
      congregationId,
      anonymizedAt: null,
      leftAt: { not: null, lte: cutoff },
    },
    select: { id: true },
    // A stable order: a transaction lost commits nothing, so the same leaver fails it each night, and can be found.
    orderBy: { id: 'asc' },
  })

  return rows.map(r => r.id)
}

/**
 * Runs `memberAggregate.anonymize` for every retention candidate. A group's
 * overseer is anonymized like anyone else: marking them as left is refused
 * now, but it was not always. Skips any candidate whose anonymize throws. Each candidate runs in a
 * savepoint of its own, one after the other: a statement that fails undoes
 * that candidate only, where it would otherwise abort the congregation's
 * transaction, skip every later candidate and discard the ones done. A
 * savepoint lost (the transaction aborted) goes through.
 *
 * Emits an audit event when at least one candidate existed (even if every
 * candidate was skipped), so auditors can see "we tried and skipped
 * everyone" instead of the sweep looking as though it never ran. Runs
 * that found zero candidates stay silent — otherwise the audit log fills
 * with heartbeat rows.
 *
 * `actorId = 0` is the convention for system-driven writes: the audit row
 * carries no human actor and downstream UI can render it as "auto".
 *
 * Signature follows the aggregate contract: `(db, ...domainParams, actorId)`.
 */
export async function autoAnonymizeRetentionCandidates(
  db: TransactionClient,
  congregationId: number,
  retentionMonths: number,
  now: Date,
  actorId: number,
): Promise<{ anonymized: number; skipped: number }> {
  const candidates = await findRetentionCandidates(db, congregationId, retentionMonths, now)

  let anonymized = 0
  let skipped = 0

  for (const memberId of candidates) {
    try {
      await inSavepoint(db, async () => {
        // Off our list of speakers, with the phones and e-mails shared there, first: anonymize writes its audit row last
        // (outside the transaction), so nothing in its own step can fail after it and roll back a leaver the log calls
        // anonymized. A transaction lost later still can (the batch-level gap of an audit written outside it).
        await removeOurSpeakerEntry(db, congregationId, memberId)
        await memberAggregate.anonymize(db, memberId as MemberId, congregationId, actorId, { evenGroupOverseer: true })
      })
      anonymized++
    } catch (error) {
      if (error instanceof SavepointLostError) {
        logger.error('Retention sweep lost its transaction', { congregationId, memberId, cause: causeOf(error) })
        throw error
      }
      logger.warn('Retention anonymize skipped', {
        congregationId,
        memberId,
        reason: error instanceof Error ? error.message : String(error),
      })
      skipped++
    }
  }

  if (candidates.length > 0) {
    audit({
      action: AuditAction.RetentionAutoAnonymized,
      congregationId,
      actorId,
      metadata: { anonymized, skipped, retentionMonths },
    })
  }

  return { anonymized, skipped }
}

/** A lost savepoint's cause, as a log can show it: Prisma's code (P2028, the transaction timed out) and message. */
export function causeOf(error: Error): { message: string; code?: string } {
  const cause = error.cause
  if (!(cause instanceof Error)) return { message: String(cause) }
  const code = (cause as { code?: unknown }).code
  return { message: cause.message, ...(typeof code === 'string' && { code }) }
}
