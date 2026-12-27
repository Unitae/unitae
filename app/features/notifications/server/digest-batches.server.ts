import { createLogger } from '~/shared/infra/logger.server'
import { noticeExpiresAt } from './notification-types.server'
import { batchKeyOf } from './render-notification-email.server'

const logger = createLogger('notification-email')

export interface DigestEvent {
  type: string
  entityType: string
  entityId: number
  payload: string
}

/**
 * The digest's events, those told in one e-mail together (batchKeyOf), in the order of the first of each. Only for a named
 * recipient: a role's are sent as they come.
 */
export function batchesOf(data: {
  recipientId: number
  events: DigestEvent[]
  notificationEventIds: number[]
}): { events: [DigestEvent, ...DigestEvent[]]; ids: number[] }[] {
  const batches = new Map<string, { events: [DigestEvent, ...DigestEvent[]]; ids: number[] }>()
  data.events.forEach((event, index) => {
    const shared = data.recipientId === 0 ? null : batchKeyOf(event.type, event.payload)
    const key = shared == null ? `alone:${index}` : `${event.type}:${shared}`
    const id = data.notificationEventIds[index]
    const ids = typeof id === 'number' ? [id] : []
    const batch = batches.get(key)
    if (batch == null) batches.set(key, { events: [event], ids })
    else {
      batch.events.push(event)
      batch.ids.push(...ids)
    }
  })
  return [...batches.values()]
}

/**
 * What names a batch's delivery, for its bell row and its e-mail's key: its NotificationEvent ids, so a digest run again
 * writes the row once and mails once. With no ids (a digest queued before they were carried), a random one: no
 * deduplication of either.
 */
export function digestSource(ids: number[], event: DigestEvent): string {
  if (ids.length > 0) return `event:${ids.join(',')}`
  return `event:${event.type}:${event.entityId}:${crypto.randomUUID()}`
}

interface DigestData {
  congregationId: number
  recipientId: number
  events: DigestEvent[]
  notificationEventIds: number[]
}

/**
 * The digest without its notices past their definition's `expiresAt`: queued in time, it waited in the queue (a stopped
 * worker) until a reminder of "tomorrow" came too late. flush-settled drops those it finds; these are the rest.
 */
export function dropExpired<D extends DigestData>(data: D, now: Date): { live: D; expiredIds: number[] } {
  const events: DigestEvent[] = []
  const ids: number[] = []
  const expiredIds: number[] = []
  data.events.forEach((event, index) => {
    const id = data.notificationEventIds[index]
    const expiresAt = noticeExpiresAt({ id, type: event.type, payload: event.payload })
    if (expiresAt != null && expiresAt <= now) {
      if (typeof id === 'number') expiredIds.push(id)
      return
    }
    events.push(event)
    if (typeof id === 'number') ids.push(id)
  })
  if (events.length < data.events.length) {
    logger.warn('Dropped notices that waited in the queue until they were no longer worth sending', {
      congregationId: data.congregationId,
      recipientId: data.recipientId,
      dropped: data.events.length - events.length,
      eventIds: expiredIds,
      types: [...new Set(data.events.filter(event => !events.includes(event)).map(event => event.type))],
    })
  }
  return { live: { ...data, events, notificationEventIds: ids }, expiredIds }
}
