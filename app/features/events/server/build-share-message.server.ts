import { partPresetShareMessage } from '~/features/events/model/part-preset-defaults'
import { type PartRoomView, roomKey } from '~/features/events/model/part-room-view'
import { ScheduleKind, ScheduleStatus } from '~/features/events/model/schedule.type'
import { renderShareMessage } from '~/features/events/model/share-message'
import { isLocale } from '~/i18n/paraglide/runtime'
import { formatEventDate, formatEventTime } from '~/shared/utils/event-time'
import { type ExternalSpeakerLabelSource, externalSpeakerLabel } from '~/shared/utils/external-speaker-label'
import { DEFAULT_LOCALE } from '~/shared/utils/language'

interface PersonName {
  firstname: string | null
  lastname: string | null
}

export interface ShareablePart {
  name: string
  section: string
  topic: string
  note: string
  durationMin: number | null
  assignee: PersonName | null
  assistant: PersonName | null
  externalSpeaker: ExternalSpeakerLabelSource | null
  preset: { key: string; shareMessage: string | null } | null
}

export interface BuildShareTextArgs {
  part: ShareablePart
  /** Whole days (D14) share their day, or their first and last, and no time. */
  event: { name: string; startDate: Date; allDay?: boolean; endDate?: Date | null }
  /** Path from resolveProgrammeLink — relative, and made absolute here. */
  link: string
  /** CongregationInfo.baseUrl: honours a custom domain or tenant subdomain. */
  baseUrl: string
  congregationName: string
  locale: string
  timezone: string
}

function fullName(person: PersonName | null): string | null {
  if (!person) return null
  return `${person.firstname ?? ''} ${person.lastname ?? ''}`.trim() || null
}

/**
 * Renders the message a programme manager sends to whoever is assigned to a
 * part, or null when there is nothing to send.
 *
 * Null rather than an empty string on purpose: the caller uses it to decide
 * whether the share button appears at all, so "no assignee", "no kind" and "a
 * kind with no wording" all collapse to the same absent-button outcome instead
 * of offering a button that would share a blank message.
 *
 * Built server-side and handed to the client ready to send. navigator.share
 * must run inside the user's click, and awaiting a fetch first spends that
 * activation — Safari then refuses with NotAllowedError.
 */
export function buildAssignmentShareText(args: BuildShareTextArgs): string | null {
  const { part, event, link, baseUrl, congregationName, locale, timezone } = args

  // Null on the kind means it never set one, so the catalogue supplies the body
  // in the congregation's language; empty means someone cleared it deliberately
  // and this kind sends nothing.
  const body = part.preset ? partPresetShareMessage(part.preset, isLocale(locale) ? locale : DEFAULT_LOCALE) : null
  if (!body || body.trim() === '') return null

  // An external speaker is assigned just like a member is, and the manager has
  // as much reason to message them.
  const assignee = fullName(part.assignee) ?? (part.externalSpeaker ? externalSpeakerLabel(part.externalSpeaker) : null)
  if (!assignee) return null

  const text = renderShareMessage(body, {
    assignee,
    assigneeFirstname: part.assignee?.firstname ?? assignee,
    assistant: fullName(part.assistant),
    partName: part.name,
    section: part.section,
    topic: part.topic,
    duration: part.durationMin == null ? null : `${part.durationMin} min`,
    date: shareDate(event, timezone, locale),
    time: event.allDay ? null : formatEventTime(event.startDate, timezone, locale),
    eventName: event.name,
    note: part.note,
    congregation: congregationName,
    // Relative on its own, and a relative path in an SMS goes nowhere.
    link: `${baseUrl}${link}`,
  })

  // A body whose lines all render away leaves nothing to send. Returning '' here
  // would happen to work — the caller tests truthiness — but the contract above
  // says null, and relying on the coincidence is how it stops being true.
  return text === '' ? null : text
}

/** « jeudi 3 septembre », or for whole days running past one, « lundi 7 décembre – mardi 8 décembre ». */
function shareDate(event: BuildShareTextArgs['event'], timezone: string, locale: string): string {
  const dayOf = (date: Date) =>
    formatEventDate(date, timezone, locale, { weekday: 'long', day: 'numeric', month: 'long' })
  const first = dayOf(event.startDate)
  const last = event.allDay && event.endDate != null ? dayOf(event.endDate) : first
  return last === first ? first : `${first} – ${last}`
}

export interface ShareableEventPart extends ShareablePart {
  id: number
}

export interface ShareableEvent {
  id: number
  templateId: number | null
  name: string
  startDate: Date
  allDay?: boolean
  endDate?: Date | null
  /** Its schedules' statuses: what is shared is the programme's parts, so the programme's own decides. */
  schedules: { kind: string; status: string }[]
  eventParts: ShareableEventPart[]
}

interface ShareCongregation {
  baseUrl: string
  displayName: string
  locale: string
  timezone: string
}

/** The programme's schedule is published: nothing is shared from a draft (see buildShareTextsForEvent). */
function shareable(event: ShareableEvent): boolean {
  return event.schedules.find(schedule => schedule.kind === ScheduleKind.Programme)?.status === ScheduleStatus.Published
}

/**
 * Messages for every part of an event that has one, keyed by part id.
 *
 * Lives here rather than in the route so the loader stays free of the logic,
 * and so the "one link lookup for the whole event" guarantee is testable: the
 * resolver is injected and the tests assert it is called exactly once however
 * many parts the event has.
 *
 * Parts with nothing to send are absent from the map rather than mapped to an
 * empty string, so the caller can treat presence as "show the button".
 */
export async function buildShareTextsForEvent(
  event: ShareableEvent,
  congregation: ShareCongregation,
  resolveLink: (event: { id: number; templateId: number | null }) => Promise<string>,
): Promise<Record<number, string>> {
  // Nothing to share from a draft programme. The board only renders published
  // schedules, so the link would put the reader on a programme their assignment
  // is not in, and the assignment itself may still change. The notification
  // path already stays quiet on drafts for the same reason. The programme's own
  // schedule decides, not the event (plan §10, 5b).
  if (!shareable(event)) return {}

  const link = await resolveLink({ id: event.id, templateId: event.templateId })
  const texts: Record<number, string> = {}

  for (const part of event.eventParts) {
    const text = buildAssignmentShareText({
      part,
      event,
      link,
      baseUrl: congregation.baseUrl,
      congregationName: congregation.displayName,
      locale: congregation.locale,
      timezone: congregation.timezone,
    })
    if (text) texts[part.id] = text
  }

  return texts
}

/**
 * The messages of each room of the parts held in several rooms (parallel rooms R4), keyed by `roomKey`: the part's
 * message with the room's people. Drafts share nothing, as buildShareTextsForEvent; the link is looked up once.
 */
export async function buildRoomShareTexts(
  event: ShareableEvent,
  rooms: Record<number, PartRoomView[]>,
  congregation: ShareCongregation,
  resolveLink: (event: { id: number; templateId: number | null }) => Promise<string>,
): Promise<Record<string, string>> {
  const parts = event.eventParts.filter(part => rooms[part.id] != null)
  if (parts.length === 0 || !shareable(event)) return {}
  const link = await resolveLink({ id: event.id, templateId: event.templateId })
  const texts: Record<string, string> = {}
  for (const part of parts) {
    for (const room of rooms[part.id] ?? []) {
      const text = buildAssignmentShareText({
        part: { ...part, assignee: room.assignee, assistant: room.assistant, externalSpeaker: room.externalSpeaker },
        event,
        link,
        baseUrl: congregation.baseUrl,
        congregationName: congregation.displayName,
        locale: congregation.locale,
        timezone: congregation.timezone,
      })
      if (text) texts[roomKey(room)] = text
    }
  }
  return texts
}
