import * as m from '~/i18n/paraglide/messages'

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value)
}

function written(value: unknown): string {
  if (value == null || value === '') return '—'
  if (typeof value === 'boolean') return value ? m.common_yes() : m.common_no()
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value) && value.every(each => typeof each !== 'object' || each == null))
    return value.length ? value.map(written).join(', ') : '—'
  if (isRecord(value) && Object.keys(value).length === 2 && 'from' in value && 'to' in value)
    return `${written(value.from)} → ${written(value.to)}`
  return JSON.stringify(value)
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * What an audit row recorded (its values, stored as JSON), as lines to read: each key with its value, a change as
 * « before → after », a list joined, a flag as yes or no. The keys are the ones the code stored; any other shape is
 * written as stored, and text that is not an object of values says nothing.
 */
export function auditDetails(
  metadata: string | null,
  /**
   * The current names of what a row names by id (`member:<id>`, `externalSpeaker:<id>`, `publisherGroup:<id>`), when
   * the page read them.
   */
  holders: ReadonlyMap<string, string> = new Map(),
  /** The row's action: a change of group stores the two groups' ids as its `from` and `to`. */
  action?: string,
): { key: string; value: string }[] {
  const values = metadata ? parsed(metadata) : null
  if (!isRecord(values)) return []
  return Object.entries(values).flatMap(([key, value]) => {
    if (action === GROUP_CHANGE && (key === 'from' || key === 'to'))
      return [{ key, value: holders.get(`publisherGroup:${String(value)}`) ?? written(value) }]
    const named = HOLDER_KEYS[key] != null ? holders.get(`${HOLDER_KEYS[key]}:${String(value)}`) : undefined
    return named != null ? [{ key: 'who', value: written(named) }] : [{ key, value: written(value) }]
  })
}

/** A publisher moved from a group to another, or put in one, or taken out of it. */
const GROUP_CHANGE = 'publisher.group.membership_changed'

/** The id keys whose person the page names by their current name, with the holder kind each one is. */
const HOLDER_KEYS: Record<string, string> = { memberId: 'member', externalSpeakerId: 'externalSpeaker' }
