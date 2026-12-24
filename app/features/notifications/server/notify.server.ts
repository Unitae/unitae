import { afterCommit } from '~/shared/infra/after-commit.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { emailQueue } from '~/shared/infra/email-queue.server'
import { createLogger } from '~/shared/infra/logger.server'
import { inSavepoint, SavepointLostError } from '~/shared/infra/savepoint.server'
import { isCancellationType } from '../model/notification-event.type'
import { NOTIFICATION_TYPES } from './notification-types.server'

const logger = createLogger('notifications')

export interface NotifyParams {
  type: string
  entityType: string
  entityId: number
  congregationId: number
  recipientId?: number
  recipientRole?: string
  actorId?: number
  payload?: Record<string, unknown>
  /**
   * When it leaves, in place of the type's own delay: for notices written one after the other that must leave together
   * (a definition's `batch`), or for one that must leave at once yet be written as a waiting row (a reminder, which the
   * next run reads to remind nobody twice).
   */
  leavesAt?: Date
}

/**
 * Returns whether the notice was written (a waiting row, or a cancellation with its fallback) or queued for after the
 * commit. False when it was dropped (its write failed, see bestEffortWrite) or its type is unknown: a sweep that must
 * count what it wrote counts the false as a failure.
 */
export async function notify(db: TransactionClient, params: NotifyParams): Promise<boolean> {
  const config = NOTIFICATION_TYPES[params.type]
  if (!config) {
    logger.warn('Unknown notification type, skipping', { type: params.type })
    return false
  }

  // Resolve recipientRole from config if not explicitly provided
  const resolvedParams = { ...params }
  if (!resolvedParams.recipientRole && !isCancellationType(config) && config.recipientRole) {
    resolvedParams.recipientRole = config.recipientRole
  }

  if (isCancellationType(config)) {
    // For cancellation types, resolve role from the fallback config
    if (!resolvedParams.recipientRole && config.fallback.recipientRole) {
      resolvedParams.recipientRole = config.fallback.recipientRole
    }
    return bestEffortWrite(db, resolvedParams, () =>
      handleCancellation(db, resolvedParams, config.cancels, config.fallback),
    )
  }

  if (config.debounceMinutes > 0) {
    return bestEffortWrite(db, resolvedParams, () => queueDebounced(db, resolvedParams, config.debounceMinutes))
  }

  // Instant: pushed to BullMQ once the transaction commits, so a change that rolls back never e-mails anyone.
  await afterCommit(db, () => pushToEmailQueue(resolvedParams))
  return true
}

/**
 * The notice's own writes, in a savepoint: a failure drops this notice (logged) and the caller's action goes on, since
 * notify never blocks the change it announces. A lost transaction is rethrown: its commit would drop the action too.
 */
async function bestEffortWrite(
  db: TransactionClient,
  params: NotifyParams,
  write: () => Promise<void>,
): Promise<boolean> {
  try {
    await inSavepoint(db, write)
    return true
  } catch (error) {
    if (error instanceof SavepointLostError) throw error
    logger.error('Notification not written: the action goes on without it', {
      type: params.type,
      entityType: params.entityType,
      entityId: params.entityId,
      error,
    })
    return false
  }
}

async function handleCancellation(
  db: TransactionClient,
  params: NotifyParams,
  cancels: string[],
  fallback: { debounceMinutes: number; recipientStrategy: string; recipientRole?: string },
): Promise<void> {
  const debounceKey = buildDebounceKey(params)

  // Try to cancel matching pending events
  const { count: cancelledCount } = await db.notificationEvent.updateMany({
    where: {
      debounceKey,
      status: 'pending',
      type: { in: cancels },
    },
    data: {
      status: 'cancelled',
      processedAt: new Date(),
    },
  })

  if (cancelledCount > 0) {
    logger.info('Cancelled pending notifications', {
      type: params.type,
      debounceKey,
      cancelledCount,
    })
    return
  }

  // Nothing to cancel — send fallback notification
  if (fallback.debounceMinutes > 0 || params.leavesAt != null) {
    await queueDebounced(db, params, fallback.debounceMinutes)
  } else {
    await afterCommit(db, () => pushToEmailQueue(params))
  }
}

async function queueDebounced(db: TransactionClient, params: NotifyParams, debounceMinutes: number): Promise<void> {
  const debounceKey = buildDebounceKey(params)

  // Replace any existing pending event with the same key and type
  await db.notificationEvent.updateMany({
    where: {
      debounceKey,
      status: 'pending',
      type: params.type,
    },
    data: {
      status: 'cancelled',
      processedAt: new Date(),
    },
  })

  const debounceUntil = params.leavesAt ?? new Date(Date.now() + debounceMinutes * 60 * 1000)

  await db.notificationEvent.create({
    data: {
      type: params.type,
      entityType: params.entityType,
      entityId: params.entityId,
      congregationId: params.congregationId,
      recipientId: params.recipientId ?? null,
      recipientRole: params.recipientRole ?? null,
      actorId: params.actorId ?? null,
      payload: JSON.stringify(params.payload ?? {}),
      debounceKey,
      debounceUntil,
    },
  })

  logger.info('Queued debounced notification', {
    type: params.type,
    debounceKey,
    debounceUntil: debounceUntil.toISOString(),
  })
}

async function pushToEmailQueue(params: NotifyParams): Promise<void> {
  try {
    await emailQueue.add('notification-instant', {
      type: 'notification-instant',
      congregationId: params.congregationId,
      notificationType: params.type,
      recipientId: params.recipientId ?? null,
      recipientRole: params.recipientRole ?? null,
      payload: JSON.stringify(params.payload ?? {}),
      deliveryId: crypto.randomUUID(),
    })
  } catch (error) {
    // Fire-and-forget: a missed notification email is less critical than a failed business write
    logger.error('Failed to enqueue instant notification', { type: params.type, error })
  }
}

function buildDebounceKey(params: NotifyParams): string {
  const recipientPart = params.recipientId != null ? `user:${params.recipientId}` : `role:${params.recipientRole ?? ''}`
  return `${params.entityType}:${params.entityId}:${recipientPart}`
}
