import { batchKeyOf } from './render-notification-email.server'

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
 * The bell row's source for a batch: its NotificationEvent ids, so a digest run again writes the row once. With no ids
 * (a digest queued before they were carried), a random one: no deduplication.
 */
export function digestSource(ids: number[], event: DigestEvent): string {
  if (ids.length > 0) return `event:${ids.join(',')}`
  return `event:${event.type}:${event.entityId}:${crypto.randomUUID()}`
}
